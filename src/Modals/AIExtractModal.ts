import { App, Modal, Notice, Setting } from 'obsidian';
import { Vault } from 'markdown-crm';
import { ExtractedEntity, ExtractionResult } from '../Services/IA';
import { t } from '../i18n';

/**
 * Modal to validate and complete the entities extracted by the AI
 */
export class AIExtractModal extends Modal {
    private result: ExtractionResult;
    private vault: Vault;
    private onConfirm: (entities: ExtractedEntity[]) => Promise<void>;
    private entities: ExtractedEntity[];
    private editedEntities: Map<number, ExtractedEntity> = new Map();

    constructor(
        app: App,
        vault: Vault,
        result: ExtractionResult,
        onConfirm: (entities: ExtractedEntity[]) => Promise<void>
    ) {
        super(app);
        this.vault = vault;
        this.result = result;
        this.onConfirm = onConfirm;
        this.entities = [...result.entities];

        // Initialize the edited entities
        this.entities.forEach((entity, index) => {
            this.editedEntities.set(index, { ...entity, properties: { ...entity.properties } });
        });
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-extract-modal');

        // Title
        contentEl.createEl('h2', { text: t('aiExtract.title') });

        // Show an error when present
        if (this.result.error) {
            const errorDiv = contentEl.createDiv({ cls: 'ai-extract-error' });
            errorDiv.createEl('p', {
                text: this.result.error,
                cls: 'error-message'
            });

            new Setting(contentEl)
                .addButton(btn => btn
                    .setButtonText(t('common.close'))
                    .onClick(() => this.close())
                );
            return;
        }

        // Show the extracted entities
        if (this.entities.length === 0) {
            contentEl.createEl('p', {
                text: t('aiExtract.noEntities'),
                cls: 'no-entities'
            });

            new Setting(contentEl)
                .addButton(btn => btn
                    .setButtonText(t('common.close'))
                    .onClick(() => this.close())
                );
            return;
        }

        // Header
        const header = contentEl.createDiv({ cls: 'ai-extract-header' });
        header.createEl('p', {
            text: t('aiExtract.header', { count: this.entities.length })
        });

        // Show each entity
        this.entities.forEach((entity, index) => {
            this.renderEntity(contentEl, entity, index);
        });

        // Action buttons
        const actions = contentEl.createDiv({ cls: 'ai-extract-actions' });

        new Setting(actions)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close())
            )
            .addButton(btn => btn
                .setButtonText(t('aiExtract.createEntities'))
                .setCta()
                .onClick(async () => {
                    await this.handleConfirm();
                })
            );
    }

    private renderEntity(containerEl: HTMLElement, entity: ExtractedEntity, index: number) {
        const entityContainer = containerEl.createDiv({ cls: 'ai-entity-container' });

        // Entity header
        const entityHeader = entityContainer.createDiv({ cls: 'ai-entity-header' });
        entityHeader.createEl('h3', {
            text: `${entity.className}`,
            cls: 'ai-entity-title'
        });

        // Confidence score
        const confidence = Math.round(entity.confidence * 100);
        const confidenceEl = entityHeader.createEl('span', {
            text: t('aiExtract.confidence', { confidence }),
            cls: 'ai-entity-confidence'
        });
        confidenceEl.style.backgroundColor = this.getConfidenceColor(entity.confidence);

        // Checkbox to enable/disable this entity
        const checkboxSetting = new Setting(entityContainer)
            .setName(t('aiExtract.createThisEntity'))
            .addToggle(toggle => toggle
                .setValue(true)
                .onChange(enabled => {
                    if (!enabled) {
                        // Mark the entity as disabled
                        this.editedEntities.delete(index);
                    } else {
                        this.editedEntities.set(index, this.entities[index]);
                    }
                })
            );

        // Properties
        const propsContainer = entityContainer.createDiv({ cls: 'ai-entity-properties' });

        const editedEntity = this.editedEntities.get(index);
        if (!editedEntity) return;

        Object.entries(editedEntity.properties).forEach(([key, value]) => {
            new Setting(propsContainer)
                .setName(key)
                .addText(text => {
                    const displayValue = typeof value === 'object'
                        ? JSON.stringify(value)
                        : String(value);

                    text
                        .setValue(displayValue)
                        .onChange(newValue => {
                            // Update the edited property
                            const entity = this.editedEntities.get(index);
                            if (entity) {
                                entity.properties[key] = newValue;
                            }
                        });
                });
        });

        // Button to add a property
        new Setting(propsContainer)
            .setName(t('aiExtract.addProperty'))
            .addButton(btn => btn
                .setButtonText('+')
                .setTooltip(t('aiExtract.addPropertyTooltip'))
                .onClick(() => {
                    this.showAddPropertyModal(index);
                })
            );
    }

    private getConfidenceColor(confidence: number): string {
        if (confidence >= 0.8) return '#4caf50';
        if (confidence >= 0.5) return '#ff9800';
        return '#f44336';
    }

    private showAddPropertyModal(entityIndex: number) {
        // For now, a simple prompt
        // TODO: a dedicated modal with the list of available properties
        const propName = prompt(t('aiExtract.propertyNamePrompt'));
        if (!propName) return;

        const propValue = prompt(t('aiExtract.propertyValuePrompt'));
        if (propValue === null) return;

        const entity = this.editedEntities.get(entityIndex);
        if (entity) {
            entity.properties[propName] = propValue;
            // Re-render
            this.onOpen();
        }
    }

    private async handleConfirm() {
        const validEntities = Array.from(this.editedEntities.values());

        if (validEntities.length === 0) {
            new Notice(t('aiExtract.noEntitySelected'));
            return;
        }

        try {
            await this.onConfirm(validEntities);
            new Notice(t('aiExtract.entitiesCreated', { count: validEntities.length }));
            this.close();
        } catch (error: any) {
            new Notice(t('aiExtract.createError', { message: error.message }));
            console.error('Error creating entities:', error);
        }
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}
