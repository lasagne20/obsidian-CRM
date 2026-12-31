import { MarkdownView, Menu, Notice, Plugin, TAbstractFile, TFile } from 'obsidian';
import * as L from 'leaflet';
import { Vault, ISettings, DashboardRenderer, IntegrationConfigLoader, IntegrationManager } from 'markdown-crm';
import { ObsidianApp } from 'src/App';
import { ObsidianHttpTransport, ModalAwareIntegrationManager } from 'src/Services/Integrations';
import { CRMSettingTab } from 'settings';
import { FileFolderManager } from 'src/FileFolderManager';
import { ClassFileModals } from 'src/Modals/Modals';
import { EmailCaptureModal } from 'src/Modals/EmailCaptureModal';
import { SendMailModal } from 'src/Modals/SendMailModal';
import { MultiSelectFromListModal } from 'src/Modals/MultiSelectFromListModal';
import { collectMailRecipients, MailRecipient } from 'src/Services/Mail/MailRecipients';
import { ThunderbirdBridge } from 'src/Services/Mail/ThunderbirdBridge';
import { OllamaService, AgentService } from 'src/Services/IA';
import { AIChatView, VIEW_TYPE_AI_CHAT } from 'src/Views/AIChatView';
import { t, setLanguage, LanguageSetting } from 'src/i18n';

// The CRM map display (DynamicMap) expects Leaflet as a global `L`
(window as any).L = L;

interface Settings extends ISettings {
  templateFolder: string;
  personalName: string;
  // Named defaults per class: className -> file name. Consumed by
  // properties configured with default: "default<ClassName>" (e.g.
  // "defaultCommercial"). Legacy flat fields are migrated on load.
  defaultByClass: Record<string, string>;
  additionalFiles: string[];
  configPath: string;
  enableFolderNotes: boolean;
  folderNotePosition: 'inside' | 'outside';
  hideInFileExplorer: boolean;
  underlineFolderWithNote: boolean;
  breadcrumbClickOpensNote: boolean;
  // Intelligence artificielle (Ollama)
  ollamaEnabled: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaTemperature: number;
  aiWriteMode: 'confirm' | 'auto';
  classePropertyName: string;
  classePropertyAliases: string[];
  deleteAliasesAfterMigration: boolean;
  tooltipType: "title" | "aria-label" | "both" | undefined;
  // UI language: 'auto' follows the Obsidian locale
  language: LanguageSetting;
}
 
// Public defaults: neutral paths for a fresh install. The class config
// folder matches the library default ("config" at vault root). Existing
// installs keep their configured values from data.json.
const DEFAULT_SETTINGS: Settings = {
  templateFolder: "Templates",
  personalName: "",
  defaultByClass: {},
  tooltipType: "aria-label",
  additionalFiles: [],
  configPath: "config",
  enableFolderNotes: true,
  folderNotePosition: 'inside',
  hideInFileExplorer: true,
  underlineFolderWithNote: true,
  breadcrumbClickOpensNote: true,
  ollamaEnabled: true,
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "qwen3:8b",
  ollamaTemperature: 0.1,
  aiWriteMode: 'confirm',
  classePropertyName: 'classe',
  classePropertyAliases: ['Classe'],
  deleteAliasesAfterMigration: true,
  // ISettings defaults
  phoneFormat: 'FR',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  numberLocale: 'fr-FR',
  currencySymbol: '€',
  language: 'auto',
};

export default class CRM extends Plugin {
  public vault: Vault;
  public obsidianApp: ObsidianApp;
  public settings: Settings = DEFAULT_SETTINGS;
  // Configurable integrations (see src/Services/Integrations)
  public integrationLoader: IntegrationConfigLoader | null = null;
  public integrationManager: IntegrationManager | null = null;
  private currentFilePath: string | null = null;
  private currentDisplayGeneration: number = 0;
  // Vault version: incremented on every metadata change and file
  // create, rename or delete. Compared against the version recorded
  // when a note was rendered, to avoid rebuilding a display that is
  // still valid (coming back to a tab that stayed open).
  private vaultMetadataVersion: number = 0;
  // Vault version at render time, per note path
  private renderedDisplayVersions = new Map<string, number>();
  // Deferred second pass of the refresh (see setDisplayRefreshCallback)
  private displayRefreshSecondPassTimer: number | null = null;
  private folderManager: FileFolderManager | null = null;
  private classFileModals: ClassFileModals | null = null;
  public loadedClassNames: string[] = [];
  // Named defaults used by the class configs (e.g. ["Commercial",
  // "Officer"]), collected by loadUsedDefaultClasses for the settings page
  public usedDefaultClasses: string[] = [];
  public ollamaService: OllamaService | null = null;
  public agentService: AgentService | null = null;
  // Pont Obsidian -> Thunderbird pour l'envoi de mails (Ctrl+M)
  public mailBridge: ThunderbirdBridge | null = null;
  // Blocs crm-display vivants (rendus dans les vues markdown ouvertes)
  private dashboardBlocks: { el: HTMLElement; source: string }[] = [];
  private dashboardRefreshTimer: number | null = null;
  // Enregistrements one-shot : Obsidian n'a pas d'API de désenregistrement
  // (addCommand / registerEvent / registerView), les re-créer à chaque
  // rechargement dupliquait les commandes dans la palette et empilait
  // les handlers d'événements
  private uiRegistered = false;
  private aiChatRegistered = false;
  private folderNotesRegistered = false;
  private vaultEventsRegistered = false;

  async onload() {
    // Load settings first
    await this.loadSettings();

    // ```crm-display``` blocks: YAML dashboards (tables, circles...) in
    // any file, without a current file. Registered early: the processor
    // applies to views rendered afterwards.
    this.registerMarkdownCodeBlockProcessor("crm-display", (source: string, el: HTMLElement) => {
      this.renderCrmDisplayBlock(source, el);
    });

    // Add settings tab once
    this.addSettingTab(new CRMSettingTab(this.app, this));
    
    // Wait for the vault to be fully loaded
    this.app.workspace.onLayoutReady(() => {
      this.initializePlugin();
    });
  }

  async initializePlugin() {
    
    // Show loading notice
    const loadingNotice = new Notice(t('loading.title'), 0);
    
    // Initialize the ObsidianApp adapter with settings
    this.obsidianApp = new ObsidianApp(this.app, this.settings);
    // Persist settings written via IApp.setSetting (integration secrets)
    this.obsidianApp.setSaveSettingsCallback(() => this.saveSettings());
    
    // Register display refresh callback
    this.obsidianApp.setDisplayRefreshCallback(() => {
      this.forceDisplayRefresh();

      // Reindexing storm: an action that renames a file then writes its
      // metadata (merge) triggers rename, write, then (folder-notes) the
      // file move into its folder ~500 ms later. The immediate render can
      // read a stale metadataCache — and that render would then be pinned
      // by the version short-circuit (no further vault event = never
      // rebuilt). A forced second pass ~2 s later rebuilds the display
      // with the stabilized cache.
      if (this.displayRefreshSecondPassTimer) {
        window.clearTimeout(this.displayRefreshSecondPassTimer);
      }
      this.displayRefreshSecondPassTimer = window.setTimeout(() => {
        this.displayRefreshSecondPassTimer = null;
        this.forceDisplayRefresh();
      }, 2000);
    });
    
    // Resolve the class config folder (normalize "./", fallback to "config")
    const configPath = this.resolveConfigPath();

    // Initialize the Vault with the adapter
    this.vault = new Vault(this.obsidianApp, {
      templateFolder: this.settings.templateFolder,
      personalName: this.settings.personalName,
      defaultByClass: this.settings.defaultByClass,
      configPath: configPath
    });

    // Attendre le registre de classes : il se repeuple de façon
    // asynchrone. Sans cet await, les vues rafraîchies juste après
    // lisaient un Vault.classes vide ou périmé (le bouton
    // "Recharger les classes" n'avait donc aucun effet visible).
    await this.vault.initialize();

    // Configurable integrations (invoicing tools, LLMs...) : configs YAML
    // in <configPath>/Integrations, HTTP via requestUrl, settings stored
    // under "integrations.<tool>.<key>". The modal-aware proxy opens the
    // quote modal for invoicing generateQuote flows (button on fiche).
    const integrationsPath = `${configPath}/Integrations`;
    this.integrationLoader = new IntegrationConfigLoader(integrationsPath, this.vault);
    this.integrationManager = new IntegrationManager(this.obsidianApp, this.integrationLoader, new ObsidianHttpTransport());
    (this.vault as any).integrationManager = new ModalAwareIntegrationManager(
        this.integrationManager,
        this.app,
        this.obsidianApp,
        `${configPath}/Templates devis`,
        this.integrationLoader
    );

    // Load class names from YAML config files
    const knownClasses = await this.loadClassNamesFromConfig();
    this.loadedClassNames = knownClasses; // Store for settings display

    // Detect the named defaults used by the configs (settings page)
    this.usedDefaultClasses = await this.loadUsedDefaultClasses();

    // Initialize AI services (Ollama + agent wired to the markdown-crm API)
    if (this.settings.ollamaEnabled) {
      this.ollamaService = new OllamaService({
        url: this.settings.ollamaUrl,
        model: this.settings.ollamaModel,
        temperature: this.settings.ollamaTemperature
      });
      this.agentService = new AgentService(this.vault, knownClasses);
      this.agentService.setWriteMode(this.settings.aiWriteMode);

      // Vue et commandes enregistrées une seule fois : la factory de la
      // vue relit this.agentService à chaque ouverture, l'agent y est
      // donc toujours le plus récent après un rechargement
      if (!this.aiChatRegistered) {
        this.aiChatRegistered = true;
        // AI chat view (right sidebar)
        this.registerView(VIEW_TYPE_AI_CHAT, (leaf) => new AIChatView(leaf, () => ({
          agent: this.agentService,
          ollama: this.ollamaService
        })));
        this.addRibbonIcon('bot', t('commands.openAiChat'), () => this.activateAIChat());
        this.addCommand({
          id: 'open-ai-chat',
          name: t('commands.openAiChat'),
          callback: () => this.activateAIChat()
        });
        this.addCommand({
          id: 'test-ollama-connection',
          name: t('commands.testOllama'),
          callback: async () => {
            await this.ollamaService?.testConnection();
          }
        });
      }
    }

    if (!this.uiRegistered) {
      this.uiRegistered = true;

      for (const className of knownClasses) {
        this.addCommand({
          id: `open-${className.toLowerCase()}`,
          name: t('commands.openOrCreate', { className }),
          callback: async () => {
            await this.classFileModals?.openClassFileSuggester(className, async (file) => {
              if (file) {
                const filePath = file.getPath ? file.getPath() : file.path;
                const tFile = this.app.vault.getAbstractFileByPath(filePath);
                if (tFile instanceof TFile) {
                  await this.app.workspace.getLeaf().openFile(tFile);
                }
              }
            });
          }
        });
      }

      // Email capture: paste an email thread and store it in the `suivie`
      // property of the matching note in the vault
      this.addCommand({
        id: 'capture-emails',
        name: t('commands.captureEmails'),
        callback: () => {
          new EmailCaptureModal(this.app, this.vault, this.settings, this.obsidianApp).open();
        }
      });

      // HTTP bridge for the Thunderbird extension "Obsidian CRM Bridge":
      // the extension probes 127.0.0.1:4590 and opens the compose window
      this.mailBridge = new ThunderbirdBridge();
      this.mailBridge.start();

      // Send an email to the current note's contact: pick a template, edit
      // the body, reply in the existing thread when possible, and log a
      // follow-up entry automatically. From an Action or an Institution, a
      // fuzzy modal lists the related people (current note included) with
      // multi-select.
      this.addCommand({
        id: 'crm-send-mail',
        name: t('commands.sendMail'),
        callback: async () => {
          const activeFile = this.app.workspace.getActiveFile();
          if (!activeFile) {
            new Notice(t('mail.noActiveFile'));
            return;
          }
          const fiche = await (this.vault as any).getFromLink(activeFile.path);
          if (!fiche) {
            new Notice(t('mail.notCrmFile'));
            return;
          }
          const recipients = await collectMailRecipients(this.app, this.vault, fiche);
          const withEmail = recipients.filter((r) => r.email);
          if (!withEmail.length) {
            new Notice(t('mail.noRecipients'));
            return;
          }
          // Single recipient: direct send modal. Several: the plugin's
          // standard MultiSelectFromListModal (Space to check, Enter to
          // confirm)
          const openMailModal = (chosen: MailRecipient[]) => {
            if (!chosen.length) { return; }
            new SendMailModal(this.app, this.vault, chosen, this.mailBridge!).open();
          };
          if (withEmail.length === 1) {
            openMailModal(withEmail);
          } else {
            new MultiSelectFromListModal<MailRecipient>(
              this.app,
              withEmail,
              openMailModal,
              (r) => `${r.name} <${r.email}>`,
              t('mail.chooseRecipients')
            ).open();
          }
        }
      });

      // Email template management (TemplateMail class): search and create
      // with the same unified bar as the other classes
      this.addCommand({
        id: 'crm-manage-mail-templates',
        name: t('commands.manageTemplates'),
        callback: async () => {
          await this.classFileModals?.openClassFileSuggester('TemplateMail', async (file) => {
            if (file) {
              const filePath = file.getPath ? file.getPath() : file.path;
              const tFile = this.app.vault.getAbstractFileByPath(filePath);
              if (tFile instanceof TFile) {
                await this.app.workspace.getLeaf().openFile(tFile);
              }
            }
          });
        }
      });

      // Register right-click menu
      this.registerEvent(
        this.app.workspace.on("file-menu", (menu, file) => {
          this.addContextMenuOption(menu, file);
        })
      );
    }

    // Initialize folder manager with vault (created once, then kept
    // synchronisé avec le vault courant : le re-créer empilerait des
    // MutationObservers sur l'explorateur de fichiers)
    if (!this.folderManager) {
      this.folderManager = new FileFolderManager(
        this.app, 
        {
          enabled: this.settings.enableFolderNotes,
          position: this.settings.folderNotePosition,
          hideInFileExplorer: this.settings.hideInFileExplorer,
          underlineFolderWithNote: this.settings.underlineFolderWithNote,
          breadcrumbClickOpensNote: this.settings.breadcrumbClickOpensNote
        },
        this.vault
      );
    } else {
      this.folderManager.setVault(this.vault);
    }
    this.folderManager.initialize();

    // Initialize class file modals helper
    this.classFileModals = new ClassFileModals(
      this.app,
      this.vault,
      this.obsidianApp,
      async () => {
        // Reset currentFilePath to force display refresh
        this.currentFilePath = null;
        
        // Force replace metadata container to show the display
        await this.replaceMetadataContainer();
      }
    );

    // Register folder notes functionality
    if (this.settings.enableFolderNotes && !this.folderNotesRegistered) {
      this.folderNotesRegistered = true;
      this.folderManager.registerEvents(this);
    }

    // Watch for file changes to update folder styles
    if (!this.vaultEventsRegistered) {
      this.vaultEventsRegistered = true;
      this.registerEvent(
        this.app.vault.on('create', (file) => {
          this.vaultMetadataVersion++;
          this.folderManager?.onFileCreated(file);
        })
      );
      this.registerEvent(
        this.app.vault.on('delete', (file) => {
          this.vaultMetadataVersion++;
          this.renderedDisplayVersions.delete(file.path);
          this.folderManager?.onFileDeleted(file);
        })
      );
      this.registerEvent(
        this.app.vault.on('rename', (file, oldPath) => {
          this.vaultMetadataVersion++;
          this.renderedDisplayVersions.delete(oldPath);
          this.folderManager?.onFileRenamed(file, oldPath);

          // Tell the library about any file move made OUTSIDE of it
          // (drag-and-drop in the explorer, folder-note folder rename by
          // FileFolderManager 500 ms after the note rename, sync...).
          // Without this, the cached class instance references a dead path:
          // every subsequent edit fails ("File not found" swallowed by the
          // widget) and the display appears frozen until Obsidian restarts.
          if (file instanceof TFile) {
            const handleExternalRename = (this.vault as any).handleExternalRename;
            if (typeof handleExternalRename === 'function') {
              handleExternalRename.call(this.vault, oldPath, this.obsidianApp.toIFile(file));
            }

            // Obsidian updates body links and simple frontmatter
            // properties itself, but NOT the wikilinks nested inside
            // ObjectProperty values (clients: [{client: "[[Old]]"}]):
            // the library rewrites them across the vault (full, partial
            // and name-only paths). Fire-and-forget: the debounced
            // display refresh picks the rewritten frontmatter up.
            const updateLinks = (this.vault as any).updateLinksOnRename;
            if (typeof updateLinks === 'function') {
              Promise.resolve(
                updateLinks.call(this.vault, oldPath, file.path)
              ).catch((error) => {
                console.error(`Link update after rename of ${oldPath} failed:`, error);
              });
            }
          }
        })
      );

      // Replace metadata container with custom display
      this.registerEvent(
        this.app.workspace.on("active-leaf-change", async () => {
          await this.replaceMetadataContainer();
        })
      );

      // Refresh the crm-display blocks when the vault content changes
      // (note edit, rename...), debounced to avoid re-rendering on every
      // keystroke. Each change also increments the vault version: note
      // displays (tables...) will be rebuilt on the next activation only
      // if something changed.
      this.registerEvent(
        this.app.metadataCache.on("changed", () => {
          this.vaultMetadataVersion++;
          this.scheduleDashboardRefresh();
        })
      );
    }

    // Initial replacement
    await this.replaceMetadataContainer();

    // Render the crm-display blocks shown during loading: the markdown
    // views open at startup render before the vault exists; their blocks
    // were registered with a waiting message and must be re-rendered now
    // that everything is ready.
    this.scheduleDashboardRefresh();

    // Hide loading notice and show ready notice
    loadingNotice.hide();

  }
  /**
   * Force a refresh of the active view's display: removes the existing
   * rendering (the version short-circuit no longer applies) and rebuilds
   * the current note's display.
   */
  private forceDisplayRefresh(): void {
    // Force removal of existing display before refresh
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (activeView) {
      const view = activeView.contentEl;
      const existingCustomDisplays = view.querySelectorAll('.crm-custom-display');
      if (existingCustomDisplays.length > 0) {
        existingCustomDisplays.forEach(display => display.remove());
      }
    }

    this.currentFilePath = null;
    this.currentDisplayGeneration++; // Invalidate any in-progress display creation
    this.replaceMetadataContainer();
  }

  async replaceMetadataContainer() {
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!activeView) return;

    const file = activeView.file;
    if (!file) return;

    // Check if we're still on the same file - if so, check if display still exists
    // Rendering already present, for THIS file, and vault unchanged since
    // that render: skip the rebuild. A leaf's DOM stays alive across tab
    // switches: coming back to a note with several tables used to relaunch
    // a full getDisplay (whole-vault re-scan, several seconds) for
    // nothing. The data-crm-file tag is essential: switching files in the
    // SAME tab leaves the previous file's display in the DOM — without
    // it, coming back to an already rendered note (matching version)
    // showed another file's display. If the vault changed in between, we
    // rebuild.
    const existingDisplayCheck =
      activeView.contentEl.querySelector('.crm-custom-display') as HTMLElement | null;
    if (existingDisplayCheck
        && existingDisplayCheck.dataset.crmFile === file.path
        && this.renderedDisplayVersions.get(file.path) === this.vaultMetadataVersion) {
      // Obsidian re-renders its properties widget on edits/layout changes,
      // recreating .metadata-container without our class: re-apply hiding
      activeView.contentEl.addClass('crm-properties-hidden');
      return;
    }

    // Set the current file path immediately to prevent race conditions
    this.currentFilePath = file.path;
    
    // Capture the current generation to detect if we've been invalidated
    const myGeneration = ++this.currentDisplayGeneration;

    try {
      // Find the metadata container
      const view = activeView.contentEl;
      const metadataContainer = view.querySelector('.metadata-container');
      
      if (!metadataContainer) {
        return;
      }

      // Remove ALL existing custom displays (not just the first one)
      const existingCustomDisplays = view.querySelectorAll('.crm-custom-display');
      if (existingCustomDisplays.length > 0) {
        existingCustomDisplays.forEach(display => display.remove());
      }

      // Show the original metadata container (in case it was hidden)
      (metadataContainer as HTMLElement).removeClass('crm-metadata-hidden');
      view.removeClass('crm-properties-hidden');

      // Get the classe instance
      const iFile = this.obsidianApp.toIFile(file);
      const classe = await this.vault.getFromFile(iFile);
      
      // Check if we've been invalidated during the async operation
      if (myGeneration !== this.currentDisplayGeneration) {
        return;
      }
      
      if (!classe) {
        this.currentFilePath = null;
        return;
      }

      // Generate custom display
      const customDisplay = await (classe as any).getDisplay();
      
      // Check again if we've been invalidated during display generation
      if (myGeneration !== this.currentDisplayGeneration) {
        return;
      }
      
      if (!customDisplay) {
        this.currentFilePath = null;
        return;
      }

      // Hide the original metadata container (class on the view container:
      // Obsidian recreates the metadata widget and would drop a class set
      // on the container itself)
      view.addClass('crm-properties-hidden');

      // Create wrapper for custom display
      const wrapper = createDiv();
      wrapper.addClass('crm-custom-display');
      wrapper.appendChild(customDisplay);
      // Tag the rendering with its file: the come-back-to-note
      // short-circuit only applies to a display of THIS file
      wrapper.dataset.crmFile = file.path;

      // Insert after the hidden metadata container
      metadataContainer.parentElement?.insertBefore(wrapper, metadataContainer.nextSibling);

      // Remember the current file path
      this.currentFilePath = file.path;
      // Vault version captured for this render: the next visit to this
      // note will skip the rebuild as long as nothing changed in the vault
      this.renderedDisplayVersions.set(file.path, this.vaultMetadataVersion);

    } catch (error) {
      console.error("Error replacing metadata container:", error);
      this.currentFilePath = null;
    }
  }

  /**
   * Render a ```crm-display``` block: YAML in the same format as
   * display.items (type: table/circle/line..., source.class, conditions,
   * groupBy...), without a current file. Errors (invalid YAML...) show
   * inside the block instead of breaking the view.
   */
  private renderCrmDisplayBlock(source: string, el: HTMLElement): void {
    // The block is created and registered EVEN if the vault is not ready:
    // at Obsidian startup, markdown views render before initializePlugin()
    // has created the vault. Without registration, these blocks stayed
    // stuck on "loading..." forever. initializePlugin() re-renders them
    // once ready.
    const block = createDiv();
    block.className = 'crm-dashboard-block';
    el.appendChild(block);

    // Clean up destroyed blocks (view switch, markdown re-render)
    this.dashboardBlocks = this.dashboardBlocks.filter(b => b.el.isConnected);
    this.dashboardBlocks.push({ el: block, source });

    if (!this.vault) {
      const loading = createDiv();
      loading.className = 'crm-dashboard-error';
      loading.textContent = t('dashboard.pluginLoading');
      block.appendChild(loading);
      return;
    }

    this.renderDashboardIntoBlock(block, source);
  }

  /**
   * Render a crm-display block with a loading indicator: rendering can be
   * slow (large tables, relatedClass); it yields the thread at regular
   * intervals (lib), and the indicator disappears once done.
   */
  private renderDashboardIntoBlock(block: HTMLElement, source: string): void {
    const loading = createDiv();
    loading.className = 'crm-dashboard-loading';
    loading.textContent = t('dashboard.blockLoading');
    block.appendChild(loading);

    new DashboardRenderer(this.vault)
      .render(block, source)
      .then(() => loading.remove())
      .catch((error: any) => {
        loading.remove();
        console.error('crm-display: render error', error);
      });
  }

  /**
   * Debounced re-render of the crm-display blocks still present in the
   * DOM after a metadata change in the vault.
   */
  private scheduleDashboardRefresh(): void {
    if (!this.vault) { return; }
    if (this.dashboardRefreshTimer) {
      window.clearTimeout(this.dashboardRefreshTimer);
    }
    this.dashboardRefreshTimer = window.setTimeout(() => {
      this.dashboardRefreshTimer = null;
      const live = this.dashboardBlocks.filter(b => b.el.isConnected);
      this.dashboardBlocks = live;
      for (const block of live) {
        block.el.innerHTML = '';
        this.renderDashboardIntoBlock(block.el, block.source);
      }
    }, 1500);
  }

  // Add icon to right-click menu
  addContextMenuOption(menu: Menu, file: TAbstractFile | null) {
    menu.addItem((item) =>
      item
        .setTitle(t('menu.refreshObject'))
        .setIcon("refresh-ccw")
        .onClick(async () => {
          if (!file || !(file instanceof TFile)) {
            return;
          }


          try {
            // Get the classe instance from the vault
            const iFile = this.obsidianApp.toIFile(file);

            const classe = await this.vault.getFromFile(iFile);

            if (classe) {
              const pathBefore = file.path;
              await classe.update();
              // Honest notice: reporting "success" even when a misplaced
              // file did not move anywhere made silent refreshes
              // incomprehensible (existing destination, missing parent...)
              const pathAfter = (classe as any).getPath?.() || file.path;
              if (pathAfter !== pathBefore) {
                this.obsidianApp.sendNotice(t('menu.refreshedFiled', { path: pathAfter }));
              } else if (await (classe as any).hasUnresolvedParent?.()) {
                this.obsidianApp.sendNotice(t('menu.refreshedNotFiled'));
              } else {
                this.obsidianApp.sendNotice(t('menu.refreshed'));
              }
            } else {
              console.warn("No classe found for file:", file.path);
              this.obsidianApp.sendNotice(t('menu.noClass'));
            }
          } catch (error) {
            console.error('Error while refreshing:', error);
            this.obsidianApp.sendNotice(t('menu.refreshError'));
          }
        })
    );

    // Print: open the file then print its rendering (CRM display
    // included) via a dedicated window and the system print dialog
    menu.addItem((item) =>
      item
        .setTitle(t('menu.print'))
        .setIcon("printer")
        .onClick(async () => {
          if (!file || !(file instanceof TFile)) {
            return;
          }
          await this.printFile(file);
        })
    );
  }

  /**
   * Open the file in the active view, wait for it to render (CRM display
   * included), then print the note's content via a dedicated window:
   * the rendering is copied there with the app's styles (theme + plugin)
   * and the system print dialog opens on it — only the note is printed,
   * not the Obsidian interface. window.open is blocked outside a direct
   * click (the user gesture is lost after the awaits); so we go through
   * an Electron BrowserWindow, with a hidden iframe as fallback.
   */
  async printFile(file: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);

    // Let the markdown view render AND the CRM display insert itself
    // (replaceMetadataContainer is triggered by the leaf change)
    await new Promise(resolve => window.setTimeout(resolve, 800));

    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!activeView) {
      new Notice(t('print.noActiveView'));
      return;
    }

    const html = this.buildPrintHtml(file, activeView);

    if (await this.printWithElectron(html)) {
      return;
    }
    this.printWithIframe(html);
  }

  /**
   * Build the standalone HTML document to print: app styles (Obsidian
   * theme + plugin styles, cross-origin sheets ignored) and the note's
   * rendering. The body's CSS classes and variables (light/dark theme,
   * custom colors) are carried over: they hold the variables used by
   * the CRM display (--text-normal, --background-primary...).
   */
  private buildPrintHtml(file: TFile, activeView: MarkdownView): string {
    let css = '';
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          css += rule.cssText + '\n';
        }
      } catch {
        // unreadable stylesheet (cross-origin): ignored
      }
    }

    const bodyClasses = document.body.className;
    const bodyStyle = (document.body.getAttribute('style') ?? '').replace(/"/g, '&quot;');
    const content = activeView.contentEl.outerHTML;

    return (
      '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      `<title>${file.basename}</title>` +
      `<style>${css}</style>` +
      `</head><body class="${bodyClasses}" style="${bodyStyle}">` +
      content +
      '</body></html>'
    );
  }

  /**
   * Print via an Electron BrowserWindow: the HTML is written to a
   * temporary file in the plugin folder then loaded in a dedicated
   * window on which webContents.print opens the system dialog.
   * Returns false when Electron is not reachable (mobile version,
   * remote API unavailable...) to let the iframe fallback take over.
   */
  private async printWithElectron(html: string): Promise<boolean> {
    const electron = (window as any).electron ?? (window as any).require?.('electron');
    const remote = electron?.remote;
    if (!remote?.BrowserWindow) {
      return false;
    }

    const adapter = this.app.vault.adapter as any;
    const tempPath = `${this.manifest.dir}/crm-print-tmp.html`;
    try {
      await adapter.write(tempPath, html);

      const win = new remote.BrowserWindow({ autoHideMenuBar: true });
      const basePath = typeof adapter.getBasePath === 'function' ? adapter.getBasePath() : '';
      await win.loadURL('file:///' + basePath.replace(/\\/g, '/') + '/' + tempPath);

      // The callback fires when the dialog closes (print OR cancel)
      win.webContents.print({ printBackground: true }, () => {
        win.destroy();
        adapter.remove(tempPath).catch(() => { /* file already deleted */ });
      });
      return true;
    } catch (error) {
      console.error('Electron printing:', error);
      try { await adapter.remove(tempPath); } catch { /* nothing */ }
      return false;
    }
  }

  /**
   * Fallback without Electron: an off-screen iframe receives the
   * document and its contentWindow.print() prints only the iframe's
   * content. The iframe is removed long after: the print dialog stays
   * open as long as needed.
   */
  private printWithIframe(html: string): void {
    const iframe = createEl('iframe');
    iframe.addClass('crm-print-iframe');
    document.body.appendChild(iframe);

    // srcdoc loads the document without document.write
    iframe.srcdoc = html;
    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => iframe.remove(), 120000);
    };
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    // Migrate legacy flat defaults (defaultCommercial / defaultAnimateur)
    // into the generic defaultByClass map; existing values keep working
    this.settings.defaultByClass = this.settings.defaultByClass ?? {};
    for (const [legacyKey, className] of [
      ['defaultCommercial', 'Commercial'],
      ['defaultAnimateur', 'Animateur']
    ] as const) {
      const legacy = (this.settings as any)[legacyKey];
      if (legacy && !this.settings.defaultByClass[className]) {
        this.settings.defaultByClass[className] = legacy;
      }
      delete (this.settings as any)[legacyKey];
    }
    // Apply the configured UI language ('auto' follows the Obsidian locale)
    setLanguage(
      this.settings.language ?? 'auto',
      (window as any).moment?.locale?.() || navigator.language
    );
  }

  async saveSettings() {
    await this.saveData(this.settings);
    
    // Update folder manager settings
    if (this.folderManager) {
      this.folderManager.updateSettings({
        enabled: this.settings.enableFolderNotes,
        position: this.settings.folderNotePosition,
        hideInFileExplorer: this.settings.hideInFileExplorer,
        underlineFolderWithNote: this.settings.underlineFolderWithNote,
        breadcrumbClickOpensNote: this.settings.breadcrumbClickOpensNote
      });
    }

    // Update AI services (view and commands are registered at load:
    // enabling/disabling Ollama requires reloading the plugin)
    if (this.ollamaService) {
      this.ollamaService.updateOptions({
        url: this.settings.ollamaUrl,
        model: this.settings.ollamaModel,
        temperature: this.settings.ollamaTemperature
      });
    }
    if (this.agentService) {
      this.agentService.setWriteMode(this.settings.aiWriteMode);
    }
  }

  /**
   * Open (or reveal) the AI chat view in the right sidebar.
   */
  async activateAIChat() {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_AI_CHAT);
    if (existing.length > 0) {
      workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = workspace.getRightLeaf(false);
    if (leaf) {
      await leaf.setViewState({ type: VIEW_TYPE_AI_CHAT, active: true });
      workspace.revealLeaf(leaf);
    }
  }

  /**
   * Load class names from YAML config files
   */
  /**
   * Resolve the class configuration folder: strip a leading "./" and fall
   * back to "config" (library default) when the configured folder does not
   * exist in this vault. This keeps the display and the class commands in
   * sync: both go through the same resolution.
   */
  resolveConfigPath(): string {
    let path = (this.settings.configPath || '').trim().replace(/^\.\//, '');
    if (path) {
      const folder = this.app.vault.getAbstractFileByPath(path);
      if (folder && 'children' in folder) {
        return path;
      }
    }
    const fallback = this.app.vault.getAbstractFileByPath('config');
    if (fallback && 'children' in fallback) {
      return 'config';
    }
    return path;
  }

  async loadClassNamesFromConfig(): Promise<string[]> {
    try {
      const configPath = this.resolveConfigPath();
      const configFolder = this.app.vault.getAbstractFileByPath(configPath);

      if (!configFolder || !('children' in configFolder)) {
        console.warn(`Config folder not found: ${configPath}`);
        return [];
      }

      const classNames: string[] = [];

      // Scan all .yaml files in the config folder
      for (const file of (configFolder as any).children) {
        if (file.extension === 'yaml') {
          // Extract class name from filename (remove .yaml extension)
          const className = file.basename;
          classNames.push(className);
        }
      }

      return classNames;
    } catch (error) {
      console.error('Error loading class names from config:', error);
      return [];
    }
  }

  /**
   * Detect the named defaults actually used by the class configs: every
   * `defaultValue: "default<ClassName>"` occurrence in the YAML files
   * (including nested object properties). Drives the generic settings
   * cards - classes without a named default show no card.
   */
  async loadUsedDefaultClasses(): Promise<string[]> {
    try {
      const configPath = this.resolveConfigPath();
      const configFolder = this.app.vault.getAbstractFileByPath(configPath);
      if (!configFolder || !('children' in configFolder)) {
        return [];
      }

      const found = new Set<string>();
      const pattern = /defaultValue:\s*["']?default([A-Z][A-Za-z0-9]*)["']?/g;
      for (const file of (configFolder as any).children) {
        if (file.extension === 'yaml') {
          const content: string = await this.app.vault.read(file);
          let match: RegExpExecArray | null;
          while ((match = pattern.exec(content)) !== null) {
            found.add(match[1]);
          }
        }
      }
      return Array.from(found);
    } catch (error) {
      console.error('Error detecting named defaults from config:', error);
      return [];
    }
  }

  onunload() {

    // Cleanup folder manager
    if (this.folderManager) {
      this.folderManager.destroy();
      this.folderManager = null;
    }

    // Cleanup du pont Thunderbird
    if (this.mailBridge) {
      this.mailBridge.stop();
      this.mailBridge = null;
    }
  }
}
