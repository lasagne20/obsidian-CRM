import { App, PluginSettingTab, Setting } from "obsidian";
import CRM from "./main";
import { t, setLanguage, LanguageSetting } from "src/i18n";

export class CRMSettingTab extends PluginSettingTab {
  plugin: CRM;

  constructor(app: App, plugin: CRM) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: t("settings.title") });

    // Show the loaded classes
    const classesInfo = containerEl.createDiv({ cls: "setting-item-description" });
    classesInfo.style.marginBottom = "20px";
    classesInfo.style.padding = "10px";
    classesInfo.style.backgroundColor = "var(--background-secondary)";
    classesInfo.style.borderRadius = "5px";

    const loadedClasses = this.plugin.loadedClassNames;
    if (loadedClasses && loadedClasses.length > 0) {
      classesInfo.innerHTML = `<strong>${t("settings.classesLoadedLabel")}</strong> ${loadedClasses.join(", ")}`;
    } else {
      classesInfo.innerHTML = `<strong>&#9888;</strong> ${t("settings.noClassesLoaded")}`;
    }

    // Button for a full vault refresh
    new Setting(containerEl)
      .setName(t("settings.refreshVault.name"))
      .setDesc(t("settings.refreshVault.desc"))
      .addButton((button) => {
        button
          .setButtonText(t("settings.refreshVault.button"))
          .setTooltip(t("settings.refreshVault.tooltip"))
          .onClick(async () => {
            try {
              console.log("Launching refreshAll from settings...");
              button.setButtonText(t("settings.refreshVault.running"));
              button.setDisabled(true);

              await this.plugin.vault.refreshAll();

              button.setButtonText(t("settings.refreshVault.done"));
              setTimeout(() => {
                button.setButtonText(t("settings.refreshVault.button"));
                button.setDisabled(false);
              }, 2000);
            } catch (error) {
              console.error("Error during refreshAll:", error);
              button.setButtonText(t("settings.refreshVault.error"));
              setTimeout(() => {
                button.setButtonText(t("settings.refreshVault.button"));
                button.setDisabled(false);
              }, 2000);
            }
          });
      });

    // Interface language
    new Setting(containerEl)
      .setName(t("settings.language.name"))
      .setDesc(t("settings.language.desc"))
      .addDropdown((dropdown) => {
        dropdown
          .addOption("auto", t("settings.language.auto"))
          .addOption("en", t("settings.language.en"))
          .addOption("fr", t("settings.language.fr"))
          .setValue(this.plugin.settings.language ?? "auto")
          .onChange(async (value) => {
            this.plugin.settings.language = value as LanguageSetting;
            await this.plugin.saveSettings();
            setLanguage(
              value as LanguageSetting,
              (window as any).moment?.locale?.() || navigator.language
            );
            // Re-render this tab with the new language. Command names
            // refresh on the next plugin reload.
            this.display();
          });
      });

    // Custom name
    new Setting(containerEl)
      .setName(t("settings.personalName.name"))
      .setDesc(t("settings.personalName.desc"))
      .addText((text) => {
        text
          .setPlaceholder(t("settings.personalName.placeholder"))
          .setValue(this.plugin.settings.personalName || "")
          .onChange(async (value) => {
            this.plugin.settings.personalName = value;
            // The vault received a copy of the settings at startup: keep it up to date
            if (this.plugin.vault) {
              this.plugin.vault.settings.personalName = value;
            }
            await this.plugin.saveSettings();
          });
      });

    // Helper: dropdown dynamically listing the files of a class
    const addClassDropdown = (
      settingName: string,
      className: string,
      value: string,
      onChange: (value: string) => Promise<void>
    ) => {
      new Setting(containerEl)
        .setName(settingName)
        .setDesc(t("settings.defaultClassFile.desc", { className }))
        .addDropdown((dropdown) => {
          // Current option immediately (in case the vault is not ready)
          dropdown.addOption("", t("settings.noneOption"));
          if (value) {
            dropdown.addOption(value, value);
          }
          dropdown.setValue(value);
          dropdown.onChange(onChange);

          // Then the real list from the vault
          const vault = this.plugin.vault;
          const factory = vault?.getDynamicClassFactory?.();
          if (factory) {
            factory.getAllInstancesForClass(className, vault)
              .then((instances: any[]) => {
                const names = instances
                  .map((instance: any) => instance?.getName?.())
                  .filter((name: any): name is string => Boolean(name));
                dropdown.selectEl.empty();
                dropdown.addOption("", t("settings.noneOption"));
                names.forEach((name) => dropdown.addOption(name, name));
                dropdown.setValue(value);
              })
              .catch(() => {
                // Vault not ready: keep the current option
              });
          }
        });
    };

    // One card per named default actually used by the class configs
    // (defaultValue: "default<X>" found in the YAML files). Classes
    // without a named default show no card.
    for (const className of this.plugin.usedDefaultClasses ?? []) {
      const value = this.plugin.settings.defaultByClass?.[className] ?? "";
      addClassDropdown(
        t("settings.defaultByClass.name", { className }),
        className,
        value,
        async (newValue) => {
          if (!this.plugin.settings.defaultByClass) {
            this.plugin.settings.defaultByClass = {};
          }
          this.plugin.settings.defaultByClass[className] = newValue;
          // The vault received a copy of the settings at startup: keep it up to date
          if (this.plugin.vault?.settings) {
            this.plugin.vault.settings.defaultByClass =
              this.plugin.settings.defaultByClass;
          }
          await this.plugin.saveSettings();
        }
      );
    }

    // Template folder
    new Setting(containerEl)
      .setName(t("settings.templatesFolder.name"))
      .setDesc(t("settings.templatesFolder.desc"))
      .addText((text) => {
        text.setValue(this.plugin.settings.templateFolder).onChange(async (value) => {
          this.plugin.settings.templateFolder = value;
          await this.plugin.saveSettings();
        });
      });

    // Class configuration folder
    new Setting(containerEl)
      .setName(t("settings.configFolder.name"))
      .setDesc(t("settings.configFolder.desc"))
      .addText((text) => {
        text
          .setPlaceholder("config")
          .setValue(this.plugin.settings.configPath)
          .onChange(async (value) => {
            this.plugin.settings.configPath = value;
            await this.plugin.saveSettings();
          });
      })
      .addButton((button) => {
        button
          .setButtonText(t("settings.reloadClasses.button"))
          .setTooltip(t("settings.reloadClasses.tooltip"))
          .onClick(async () => {
            // Re-initialize the vault with the new path
            await this.plugin.initializePlugin();
            button.setButtonText(t("settings.reloadClasses.done"));
            setTimeout(() => {
              button.setButtonText(t("settings.reloadClasses.button"));
            }, 2000);
          });
      });

    // Data file
    new Setting(containerEl)
      .setName(t("settings.dataFile.name"))
      .setDesc(t("settings.dataFile.desc"))
      .addText((text) => {
        text.setValue(this.plugin.settings.dataFile).onChange(async (value) => {
          this.plugin.settings.dataFile = value;
          await this.plugin.saveSettings();
        });
      });

    // Formatting settings section
    containerEl.createEl("h3", { text: t("settings.formattingSection") });

    // Phone format
    new Setting(containerEl)
      .setName(t("settings.phoneFormat.name"))
      .setDesc(t("settings.phoneFormat.desc"))
      .addDropdown((dropdown) => {
        dropdown
          .addOption("FR", t("settings.phoneFormat.fr"))
          .addOption("US", t("settings.phoneFormat.us"))
          .addOption("UK", t("settings.phoneFormat.uk"))
          .addOption("DE", t("settings.phoneFormat.de"))
          .addOption("ES", t("settings.phoneFormat.es"))
          .addOption("IT", t("settings.phoneFormat.it"))
          .addOption("INTL", t("settings.phoneFormat.intl"))
          .setValue(this.plugin.settings.phoneFormat || "FR")
          .onChange(async (value) => {
            this.plugin.settings.phoneFormat = value as any;
            await this.plugin.saveSettings();
          });
      });

    // Date format
    new Setting(containerEl)
      .setName(t("settings.dateFormat.name"))
      .setDesc(t("settings.dateFormat.desc"))
      .addText((text) => {
        text
          .setPlaceholder("DD/MM/YYYY")
          .setValue(this.plugin.settings.dateFormat || "DD/MM/YYYY")
          .onChange(async (value) => {
            this.plugin.settings.dateFormat = value;
            await this.plugin.saveSettings();
          });
      });

    // Time format
    new Setting(containerEl)
      .setName(t("settings.timeFormat.name"))
      .setDesc(t("settings.timeFormat.desc"))
      .addDropdown((dropdown) => {
        dropdown
          .addOption("24h", t("settings.timeFormat.24h"))
          .addOption("12h", t("settings.timeFormat.12h"))
          .setValue(this.plugin.settings.timeFormat || "24h")
          .onChange(async (value) => {
            this.plugin.settings.timeFormat = value as any;
            await this.plugin.saveSettings();
          });
      });

    // Number locale
    new Setting(containerEl)
      .setName(t("settings.numberLocale.name"))
      .setDesc(t("settings.numberLocale.desc"))
      .addText((text) => {
        text
          .setPlaceholder("fr-FR")
          .setValue(this.plugin.settings.numberLocale || "fr-FR")
          .onChange(async (value) => {
            this.plugin.settings.numberLocale = value;
            await this.plugin.saveSettings();
          });
      });

    // Currency symbol
    new Setting(containerEl)
      .setName(t("settings.currency.name"))
      .setDesc(t("settings.currency.desc"))
      .addText((text) => {
        text
          .setPlaceholder("€")
          .setValue(this.plugin.settings.currencySymbol || "€")
          .onChange(async (value) => {
            this.plugin.settings.currencySymbol = value;
            await this.plugin.saveSettings();
          });
      });

    // Class property name
    new Setting(containerEl)
      .setName(t("settings.classeProperty.name"))
      .setDesc(t("settings.classeProperty.desc"))
      .addText((text) => {
        text
          .setPlaceholder("Classe")
          .setValue(this.plugin.settings.classePropertyName || "Classe")
          .onChange(async (value) => {
            this.plugin.settings.classePropertyName = value;
            await this.plugin.saveSettings();
          });
      });

    // Class property aliases
    new Setting(containerEl)
      .setName(t("settings.classeAliases.name"))
      .setDesc(t("settings.classeAliases.desc"))
      .addText((text) => {
        text
          .setPlaceholder("Classe")
          .setValue((this.plugin.settings.classePropertyAliases || ["Classe"]).join(", "))
          .onChange(async (value) => {
            // Convert the string to an array, trimming spaces
            this.plugin.settings.classePropertyAliases = value
              .split(",")
              .map(alias => alias.trim())
              .filter(alias => alias.length > 0);
            await this.plugin.saveSettings();
          });
      });

    // Delete aliases after migration
    new Setting(containerEl)
      .setName(t("settings.deleteAliases.name"))
      .setDesc(t("settings.deleteAliases.desc"))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.deleteAliasesAfterMigration ?? true)
          .onChange(async (value) => {
            this.plugin.settings.deleteAliasesAfterMigration = value;
            await this.plugin.saveSettings();
          });
      });

    // Folder notes section
    containerEl.createEl("h3", { text: t("settings.folderNotesSection") });

    // Enable folder notes
    new Setting(containerEl)
      .setName(t("settings.enableFolderNotes.name"))
      .setDesc(t("settings.enableFolderNotes.desc"))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.enableFolderNotes)
          .onChange(async (value) => {
            this.plugin.settings.enableFolderNotes = value;
            await this.plugin.saveSettings();
          });
      });

    // Note position
    new Setting(containerEl)
      .setName(t("settings.folderNotePosition.name"))
      .setDesc(t("settings.folderNotePosition.desc"))
      .addDropdown((dropdown) => {
        dropdown
          .addOption("inside", t("settings.folderNotePosition.inside"))
          .addOption("outside", t("settings.folderNotePosition.outside"))
          .setValue(this.plugin.settings.folderNotePosition)
          .onChange(async (value) => {
            this.plugin.settings.folderNotePosition = value as 'inside' | 'outside';
            await this.plugin.saveSettings();
          });
      });

    // Hide folder notes in the file tree
    new Setting(containerEl)
      .setName(t("settings.hideInExplorer.name"))
      .setDesc(t("settings.hideInExplorer.desc"))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.hideInFileExplorer)
          .onChange(async (value) => {
            this.plugin.settings.hideInFileExplorer = value;
            await this.plugin.saveSettings();
          });
      });

    // Underline folders with a note
    new Setting(containerEl)
      .setName(t("settings.underlineFolder.name"))
      .setDesc(t("settings.underlineFolder.desc"))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.underlineFolderWithNote)
          .onChange(async (value) => {
            this.plugin.settings.underlineFolderWithNote = value;
            await this.plugin.saveSettings();
          });
      });

    // ============ Artificial intelligence (Ollama) ============
    containerEl.createEl("h3", { text: t("settings.aiSection") });

    // Enable the AI
    new Setting(containerEl)
      .setName(t("settings.aiEnabled.name"))
      .setDesc(t("settings.aiEnabled.desc"))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.ollamaEnabled)
          .onChange(async (value) => {
            this.plugin.settings.ollamaEnabled = value;
            await this.plugin.saveSettings();
          });
      });

    // Ollama URL
    new Setting(containerEl)
      .setName(t("settings.ollamaUrl.name"))
      .setDesc(t("settings.ollamaUrl.desc"))
      .addText((text) => {
        text
          .setPlaceholder("http://localhost:11434")
          .setValue(this.plugin.settings.ollamaUrl || "http://localhost:11434")
          .onChange(async (value) => {
            this.plugin.settings.ollamaUrl = value;
            await this.plugin.saveSettings();
          });
      });

    // Model
    new Setting(containerEl)
      .setName(t("settings.ollamaModel.name"))
      .setDesc(t("settings.ollamaModel.desc"))
      .addText((text) => {
        text
          .setPlaceholder("qwen3:8b")
          .setValue(this.plugin.settings.ollamaModel || "qwen3:8b")
          .onChange(async (value) => {
            this.plugin.settings.ollamaModel = value;
            await this.plugin.saveSettings();
          });
      });

    // Temperature
    new Setting(containerEl)
      .setName(t("settings.temperature.name"))
      .setDesc(t("settings.temperature.desc"))
      .addSlider((slider) => {
        slider
          .setLimits(0, 1, 0.1)
          .setValue(this.plugin.settings.ollamaTemperature ?? 0.1)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.ollamaTemperature = value;
            await this.plugin.saveSettings();
          });
      });

    // Agent write mode
    new Setting(containerEl)
      .setName(t("settings.aiWriteMode.name"))
      .setDesc(t("settings.aiWriteMode.desc"))
      .addDropdown((dropdown) => {
        dropdown
          .addOption("confirm", t("settings.aiWriteMode.confirm"))
          .addOption("auto", t("settings.aiWriteMode.auto"))
          .setValue(this.plugin.settings.aiWriteMode || "confirm")
          .onChange(async (value) => {
            this.plugin.settings.aiWriteMode = value as any;
            await this.plugin.saveSettings();
          });
      });
  }
}
