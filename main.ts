import { MarkdownView, Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from 'obsidian';
import * as L from 'leaflet';
import { Vault, ISettings, DashboardRenderer } from 'markdown-crm';
import { ObsidianApp } from 'src/App';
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

// The CRM map display (DynamicMap) expects Leaflet as a global `L`
(window as any).L = L;

interface Settings extends ISettings {
  templateFolder: string;
  dataFile: string;
  personalName: string;
  defaultCommercial: string;
  defaultAnimateur: string;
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
}
 
const DEFAULT_SETTINGS: Settings = {
  templateFolder: "Outils/Obsidian/Templates",
  dataFile: "Outils/Obsidian/Data/geo.json",
  personalName: "Léo",
  defaultCommercial: "",
  defaultAnimateur: "",
  tooltipType: "aria-label",
  additionalFiles: [],
  configPath: "Outils/Obsidian/Config",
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
};

export default class CRM extends Plugin {
  public vault: Vault;
  public obsidianApp: ObsidianApp;
  public settings: Settings = DEFAULT_SETTINGS;
  private currentFilePath: string | null = null;
  private currentDisplayGeneration: number = 0;
  // Version du vault : incrémentée à chaque changement de métadonnées,
  // création, renommage ou suppression de fichier. Comparée à la version
  // mémorisée au rendu d'une fiche pour ne PAS reconstruire un affichage
  // encore valide (retour sur un onglet resté ouvert).
  private vaultMetadataVersion: number = 0;
  // Version du vault au moment du rendu, par chemin de fiche
  private renderedDisplayVersions = new Map<string, number>();
  // Second passage différé du refresh (cf. setDisplayRefreshCallback)
  private displayRefreshSecondPassTimer: ReturnType<typeof setTimeout> | null = null;
  private folderManager: FileFolderManager | null = null;
  private classFileModals: ClassFileModals | null = null;
  public loadedClassNames: string[] = [];
  public ollamaService: OllamaService | null = null;
  public agentService: AgentService | null = null;
  // Pont Obsidian -> Thunderbird pour l'envoi de mails (Ctrl+M)
  public mailBridge: ThunderbirdBridge | null = null;
  // Blocs crm-display vivants (rendus dans les vues markdown ouvertes)
  private dashboardBlocks: { el: HTMLElement; source: string }[] = [];
  private dashboardRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  async onload() {
    // Load settings first
    await this.loadSettings();

    // Blocs ```crm-display``` : dashboards YAML (tables, circles...) dans
    // n'importe quel fichier, sans fichier courant. Enregistré tôt : le
    // processeur s'applique aux vues rendues après coup.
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
    const loadingNotice = new Notice("🔄 Chargement de markdown-crm en cours...", 0);
    
    // Initialize the ObsidianApp adapter with settings
    this.obsidianApp = new ObsidianApp(this.app, this.settings);
    
    // Register display refresh callback
    this.obsidianApp.setDisplayRefreshCallback(() => {
      this.forceDisplayRefresh();

      // Tempête de réindexation : une action qui renomme un fichier puis
      // écrit ses métadonnées (fusion) déclenche renommage, écriture, puis
      // (folder-notes) déplacement du fichier dans son dossier ~500 ms
      // plus tard. Le rendu immédiat peut lire un metadataCache encore
      // périmé — et ce rendu serait ensuite épinglé par le court-circuit
      // de version (plus aucun événement vault ensuite = jamais
      // reconstruit). Un second passage forcé ~2 s plus tard reconstruit
      // l'affichage avec le cache stabilisé.
      if (this.displayRefreshSecondPassTimer) {
        clearTimeout(this.displayRefreshSecondPassTimer);
      }
      this.displayRefreshSecondPassTimer = setTimeout(() => {
        this.displayRefreshSecondPassTimer = null;
        this.forceDisplayRefresh();
      }, 2000);
    });
    
    // Initialize Vault.classes if not already initialized (library bug fix)
    if (!(Vault as any).classes) {
      (Vault as any).classes = {};
    }
    
    // Initialize the Vault with the adapter
    this.vault = new Vault(this.obsidianApp, {
      templateFolder: this.settings.templateFolder,
      personalName: this.settings.personalName,
      defaultCommercial: this.settings.defaultCommercial,
      defaultAnimateur: this.settings.defaultAnimateur,
      configPath: this.settings.configPath
    });

    // Load class names from YAML config files
    const knownClasses = await this.loadClassNamesFromConfig();
    this.loadedClassNames = knownClasses; // Store for settings display

    // Initialize AI services (Ollama + agent branché sur l'API markdown-crm)
    if (this.settings.ollamaEnabled) {
      this.ollamaService = new OllamaService({
        url: this.settings.ollamaUrl,
        model: this.settings.ollamaModel,
        temperature: this.settings.ollamaTemperature
      });
      this.agentService = new AgentService(this.vault, knownClasses);
      this.agentService.setWriteMode(this.settings.aiWriteMode);

      // Fenêtre de chat IA (sidebar droit)
      this.registerView(VIEW_TYPE_AI_CHAT, (leaf) => new AIChatView(leaf, () => ({
        agent: this.agentService,
        ollama: this.ollamaService
      })));
      this.addRibbonIcon('bot', 'Assistant CRM', () => this.activateAIChat());
      this.addCommand({
        id: 'open-ai-chat',
        name: '🤖 Assistant CRM (chat)',
        callback: () => this.activateAIChat()
      });
      this.addCommand({
        id: 'test-ollama-connection',
        name: '🤖 Tester la connexion Ollama',
        callback: async () => {
          await this.ollamaService?.testConnection();
        }
      });
    }

    for (const className of knownClasses) {
      this.addCommand({
        id: `open-${className.toLowerCase()}`,
        name: `Ouvrir/Créer: ${className}`,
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
    

    // Capture d'emails : coller un fil de mails et l'enregistrer dans la
    // propriété `suivie` du fichier correspondant du vault
    this.addCommand({
      id: 'capture-emails',
      name: 'CRM: Enregistrer des emails',
      callback: () => {
        new EmailCaptureModal(this.app, this.vault, this.settings, this.obsidianApp).open();
      }
    });

    // Pont HTTP pour l'extension Thunderbird « Obsidian CRM Bridge » :
    // l'extension sonde 127.0.0.1:4590 et ouvre la fenêtre de composition
    this.mailBridge = new ThunderbirdBridge();
    this.mailBridge.start();

    // Envoyer un mail au contact de la fiche courante : template au
    // choix, corps éditable, réponse dans le fil existant si possible,
    // entrée de suivi loggée automatiquement. Depuis une Action ou une
    // Institution, un fuzzy modal propose les personnes liées (fiche
    // courante incluse) avec sélection multiple.
    this.addCommand({
      id: 'crm-send-mail',
      name: 'CRM: Envoyer un mail au contact courant',
      hotkeys: [{ modifiers: ['Ctrl'], key: 'm' }],
      callback: async () => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) {
          new Notice('Aucun fichier actif.');
          return;
        }
        const fiche = await (this.vault as any).getFromLink(activeFile.path);
        if (!fiche) {
          new Notice('Le fichier actif n\'est pas une fiche CRM.');
          return;
        }
        const recipients = await collectMailRecipients(this.app, this.vault, fiche);
        const withEmail = recipients.filter((r) => r.email);
        if (!withEmail.length) {
          new Notice('Aucun destinataire avec adresse email trouvé pour cette fiche.');
          return;
        }
        // Un seul destinataire : modal d'envoi direct. Plusieurs :
        // MultiSelectFromListModal standard du plugin (Espace pour
        // cocher, Entrée pour valider)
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
            'Choisir les destinataires (Ctrl+Space pour cocher, Entrée pour valider)'
          ).open();
        }
      }
    });

    // Gestion des templates de mail (classe TemplateMail) : recherche
    // et création avec la même barre unifiée que les autres classes
    this.addCommand({
      id: 'crm-manage-mail-templates',
      name: 'CRM: Gérer les templates de mail',
      hotkeys: [{ modifiers: ['Ctrl'], key: 't' }],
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

    // Initialize folder manager with vault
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
    if (this.settings.enableFolderNotes) {
      this.folderManager.registerEvents(this);
      this.folderManager.registerCommands(this);
    }

    // Watch for file changes to update folder styles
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

        // Signaler à la lib tout déplacement de fichier fait HORS d'elle
        // (glisser-déposer dans l'explorateur, renommage du dossier d'une
        // folder-note par FileFolderManager 500 ms après le renommage de la
        // note, synchronisation...). Sans ça, l'instance de classe en cache
        // référence un chemin mort : chaque édition suivante échoue
        // ("File not found" avalé par le widget) et l'affichage paraît gelé
        // jusqu'au redémarrage d'Obsidian.
        if (file instanceof TFile) {
          const handleExternalRename = (this.vault as any).handleExternalRename;
          if (typeof handleExternalRename === 'function') {
            handleExternalRename.call(this.vault, oldPath, this.obsidianApp.toIFile(file));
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

    // Refresh des blocs crm-display quand le contenu du vault change
    // (édition d'une fiche, renommage...), débouncé pour ne pas re-render
    // à chaque frappe. Chaque changement incrémente aussi la version du
    // vault : les affichages de fiches (tables...) seront reconstruits
    // à la prochaine activation seulement si quelque chose a changé.
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        this.vaultMetadataVersion++;
        this.scheduleDashboardRefresh();
      })
    );


    // Initial replacement
    await this.replaceMetadataContainer();

    // Rendu des blocs crm-display affichés pendant le chargement : les
    // vues markdown ouvertes au démarrage s'affichent avant que le vault
    // existe ; leurs blocs sont enregistrés avec un message d'attente et
    // doivent être re-rendus maintenant qu'on est prêt.
    this.scheduleDashboardRefresh();

    // Hide loading notice and show ready notice
    loadingNotice.hide();

  }
  /**
   * Rafraîchissement forcé de l'affichage de la vue active : retire le
   * rendu existant (le court-circuit de version ne s'applique alors plus)
   * et reconstruit le display de la fiche courante.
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
    // Rendu déjà présent, pour CE fichier, et vault inchangé depuis ce
    // rendu : pas de reconstruction. Le DOM d'une feuille reste vivante
    // quand on change d'onglet : revenir sur une fiche à plusieurs tables
    // relançait un getDisplay complet (re-scan du vault, plusieurs
    // secondes) pour rien. Le tag data-crm-file est indispensable :
    // changer de fichier dans le MÊME onglet laisse l'affichage du
    // fichier précédent dans le DOM — sans lui, revenir sur une fiche
    // déjà rendue (version correspondante) affichait le display d'un
    // autre fichier. Si le vault a changé entre-temps, on reconstruit.
    const existingDisplayCheck =
      activeView.contentEl.querySelector('.crm-custom-display') as HTMLElement | null;
    if (existingDisplayCheck
        && existingDisplayCheck.dataset.crmFile === file.path
        && this.renderedDisplayVersions.get(file.path) === this.vaultMetadataVersion) {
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
      (metadataContainer as HTMLElement).style.display = '';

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

      // Hide the original metadata container
      (metadataContainer as HTMLElement).style.display = 'none';

      // Create wrapper for custom display
      const wrapper = document.createElement('div');
      wrapper.addClass('crm-custom-display');
      wrapper.appendChild(customDisplay);
      // Tag le rendu avec son fichier : le court-circuit de retour sur
      // la fiche ne s'applique qu'à un affichage de CE fichier
      wrapper.dataset.crmFile = file.path;

      // Insert after the hidden metadata container
      metadataContainer.parentElement?.insertBefore(wrapper, metadataContainer.nextSibling);

      // Remember the current file path
      this.currentFilePath = file.path;
      // Version du vault capturée pour ce rendu : le prochain passage
      // sur cette fiche skippera la reconstruction tant que rien
      // n'a changé dans le vault
      this.renderedDisplayVersions.set(file.path, this.vaultMetadataVersion);

    } catch (error) {
      console.error("❌ Error replacing metadata container:", error);
      this.currentFilePath = null;
    }
  }

  /**
   * Rend un bloc ```crm-display``` : YAML au même format que display.items
   * (type: table/circle/line..., source.class, conditions, groupBy...),
   * sans fichier courant. Les erreurs (YAML invalide...) s'affichent dans
   * le bloc au lieu de casser la vue.
   */
  private renderCrmDisplayBlock(source: string, el: HTMLElement): void {
    // Le bloc est créé et enregistré MÊME si le vault n'est pas prêt :
    // à l'ouverture d'Obsidian, les vues markdown rendent avant que
    // initializePlugin() ait créé le vault. Sans enregistrement, ces
    // blocs restaient bloqués sur "en cours de chargement..." pour
    // toujours. initializePlugin() les re-rend une fois prêt.
    const block = document.createElement('div');
    block.className = 'crm-dashboard-block';
    el.appendChild(block);

    // Nettoyage des blocs détruits (changement de vue, re-render markdown)
    this.dashboardBlocks = this.dashboardBlocks.filter(b => b.el.isConnected);
    this.dashboardBlocks.push({ el: block, source });

    if (!this.vault) {
      const loading = document.createElement('div');
      loading.className = 'crm-dashboard-error';
      loading.textContent = 'crm-display : markdown-crm est encore en cours de chargement...';
      block.appendChild(loading);
      return;
    }

    this.renderDashboardIntoBlock(block, source);
  }

  /**
   * Rend un bloc crm-display avec un indicateur de chargement : le rendu
   * peut être long (gros tableaux, relatedClass) ; il cède le thread à
   * intervalles réguliers (lib), l'indicateur disparait une fois terminé.
   */
  private renderDashboardIntoBlock(block: HTMLElement, source: string): void {
    const loading = document.createElement('div');
    loading.className = 'crm-dashboard-loading';
    loading.textContent = 'Chargement du bloc crm-display...';
    block.appendChild(loading);

    new DashboardRenderer(this.vault)
      .render(block, source)
      .then(() => loading.remove())
      .catch((error: any) => {
        loading.remove();
        console.error('crm-display : erreur de rendu', error);
      });
  }

  /**
   * Re-render débouncé des blocs crm-display encore présents dans le DOM
   * après un changement de métadonnées dans le vault.
   */
  private scheduleDashboardRefresh(): void {
    if (!this.vault) { return; }
    if (this.dashboardRefreshTimer) {
      clearTimeout(this.dashboardRefreshTimer);
    }
    this.dashboardRefreshTimer = setTimeout(() => {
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
        .setTitle("Rafraichir l'objet")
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
              // Notice honnête : "succès" même quand le fichier mal placé
              // n'a bougé nulle part rendait les refresh silencieux
              // incompréhensibles (destination existante, parent manquant...)
              const pathAfter = (classe as any).getPath?.() || file.path;
              if (pathAfter !== pathBefore) {
                this.obsidianApp.sendNotice(`Objet rafraîchi et rangé : ${pathAfter}`);
              } else if (await (classe as any).hasUnresolvedParent?.()) {
                this.obsidianApp.sendNotice(
                  "Objet rafraîchi mais non rangé : aucun parent résolu " +
                  "(la propriété parent n'est pas remplie ou ne pointe vers aucun fichier existant)"
                );
              } else {
                this.obsidianApp.sendNotice("Objet rafraîchi avec succès");
              }

              // Log display if available
              const display = await classe.getDisplay();
              if (display) {
              }
            } else {
              console.warn("⚠️ No classe found for file:", file.path);
              this.obsidianApp.sendNotice("Aucune classe trouvée pour ce fichier");
            }
          } catch (error) {
            console.error('❌ Erreur lors du rafraîchissement:', error);
            this.obsidianApp.sendNotice("Erreur lors du rafraîchissement");
          }
        })
    );

    // Imprimer : ouvre le fichier puis imprime son rendu (display CRM
    // inclus) via une fenêtre dédiée et le dialogue système
    menu.addItem((item) =>
      item
        .setTitle("Imprimer")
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
   * Ouvre le fichier dans la vue active, attend son rendu (display CRM
   * inclus), puis imprime le contenu de la fiche via une fenêtre dédiée :
   * le rendu y est copié avec les styles de l'app (thème + plugin) et le
   * dialogue d'impression système se lance dessus — seule la fiche est
   * imprimée, pas l'interface Obsidian. window.open est bloqué hors clic
   * direct (le user gesture est perdu après les awaits) ; on passe donc
   * par une BrowserWindow Electron, avec repli sur un iframe caché.
   */
  async printFile(file: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);

    // Laisser la vue markdown se rendre ET le display CRM s'insérer
    // (replaceMetadataContainer est déclenché par le changement de leaf)
    await new Promise(resolve => setTimeout(resolve, 800));

    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!activeView) {
      new Notice("Impossible d'imprimer : aucune vue markdown active");
      return;
    }

    const html = this.buildPrintHtml(file, activeView);

    if (await this.printWithElectron(html)) {
      return;
    }
    this.printWithIframe(html);
  }

  /**
   * Construit le document HTML autonome imprimé : styles de l'app (thème
   * Obsidian + styles du plugin, feuilles cross-origin ignorées) et rendu
   * de la fiche. Les classes et variables CSS du body (thème clair/sombre,
   * couleurs custom) sont reportées : elles portent les variables
   * utilisées par le display CRM (--text-normal, --background-primary...).
   */
  private buildPrintHtml(file: TFile, activeView: MarkdownView): string {
    let css = '';
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from((sheet as CSSStyleSheet).cssRules)) {
          css += rule.cssText + '\n';
        }
      } catch {
        // feuille de style non lisible (cross-origin) : ignorée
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
   * Impression via une BrowserWindow Electron : le HTML est écrit dans un
   * fichier temporaire du dossier du plugin puis chargé dans une fenêtre
   * dédiée sur laquelle webContents.print ouvre le dialogue système.
   * Retourne false si Electron n'est pas accessible (version mobile,
   * API remote indisponible...) pour laisser le repli iframe prendre le
   * relais.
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

      // Le callback arrive à la fermeture du dialogue (impression OU annulation)
      win.webContents.print({ printBackground: true }, () => {
        win.destroy();
        adapter.remove(tempPath).catch(() => { /* fichier déjà supprimé */ });
      });
      return true;
    } catch (error) {
      console.error('❌ Impression via Electron :', error);
      try { await adapter.remove(tempPath); } catch { /* rien */ }
      return false;
    }
  }

  /**
   * Repli sans Electron : un iframe hors écran reçoit le document et son
   * contentWindow.print() n'imprime que le contenu de l'iframe. L'iframe
   * est retiré longtemps après : le dialogue d'impression reste ouvert
   * autant que nécessaire.
   */
  private printWithIframe(html: string): void {
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:100%;bottom:100%;width:794px;height:1123px;border:0;visibility:hidden;';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    if (!doc) {
      iframe.remove();
      new Notice("Impossible d'imprimer : iframe indisponible");
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();

    // Laisser le CSS s'appliquer et les images se charger avant d'imprimer
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => iframe.remove(), 120000);
    }, 700);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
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

    // Update AI services (vue et commandes enregistrées au chargement :
    // activer/désactiver Ollama nécessite de recharger le plugin)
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
   * Ouvre (ou révèle) la fenêtre de chat IA dans le sidebar droit.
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
  async loadClassNamesFromConfig(): Promise<string[]> {
    try {
      const configPath = this.settings.configPath;
      const configFolder = this.app.vault.getAbstractFileByPath(configPath);
      
      if (!configFolder || !('children' in configFolder)) {
        console.warn(`⚠️ Config folder not found: ${configPath}`);
        return [];
      }
      
      const classNames: string[] = [];
      
      // Scan all .yaml files in config folder
      for (const file of (configFolder as any).children) {
        if (file.extension === 'yaml') {
          // Extract class name from filename (remove .yaml extension)
          const className = file.basename;
          classNames.push(className);
        }
      }
      
      return classNames;
    } catch (error) {
      console.error('❌ Error loading class names from config:', error);
      return [];
    }
  }

  /**
   * Register keyboard shortcuts for creating and searching each class
   */
  registerClassCommands(classes: any) {
    
    if (!classes) {
      console.error("❌ Classes is null or undefined");
      return;
    }
    
    const classNames = Object.keys(classes);
    
    if (classNames.length === 0) {
      console.warn("⚠️ No classes found for command registration");
      return;
    }
    
    
    for (const className of classNames) {
      // Single command to search or create
      const commandId = `open-${className.toLowerCase()}`;
      const commandName = `Ouvrir/Créer: ${className}`;
      
      
      this.addCommand({
        id: commandId,
        name: commandName,
        callback: async () => {
          await this.classFileModals?.openClassFileSuggester(className);
        }
      });
      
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

    // Cleanup AI chat view
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_AI_CHAT);
  }
}
