/**
 * ModalAwareIntegrationManager : décorateur autour de l'IntegrationManager
 * de la lib. Intercepte le flow "generateQuote" d'une intégration
 * invoicing pour ouvrir le QuoteModal (templates, lignes éditables,
 * aperçu HTML, validation) au lieu de l'exécuter en aveugle.
 *
 * Les autres flows (validateQuote, chat, sync...) passent tels quels :
 * le modal pilote l'IntegrationManager réel.
 */

import { App } from 'obsidian';
import { IntegrationManager, FlowParams, IApp } from 'markdown-crm';
import { QuoteModal } from './QuoteModal';
import { QuoteTemplate, loadQuoteTemplates } from './QuoteTemplates';

export class ModalAwareIntegrationManager {
    private templatesCache: QuoteTemplate[] | null = null;

    constructor(
        private real: IntegrationManager,
        private app: App,               // Obsidian App (constructeur du Modal)
        private adapterApp: IApp,       // adaptateur IApp (listFiles/readFile du vault)
        private templatesFolder: string
    ) {}

    async executeFlow(toolName: string, flow: string, params: FlowParams): Promise<any> {
        const config = await this.real.getConfig(toolName);

        if (config.type === 'invoicing' && flow === 'generateQuote') {
            await this.openQuoteModal(toolName, params);
            return { modal: true };
        }

        return this.real.executeFlow(toolName, flow, params);
    }

    private async openQuoteModal(toolName: string, params: FlowParams): Promise<void> {
        if (!this.templatesCache) {
            this.templatesCache = await loadQuoteTemplates(this.adapterApp, this.templatesFolder);
        }

        const modal = new QuoteModal(this.app, {
            manager: this.real,
            toolName,
            params,
            templates: this.templatesCache
        });
        modal.open();
    }
}
