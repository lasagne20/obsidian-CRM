/**
 * QuoteModal : génération de devis via une intégration "invoicing".
 *
 * Flux : template -> lignes éditables -> brouillon côté outil ->
 * aperçu HTML réel -> validation (numérotation + PDF + attachement
 * financeurs). Le devis reste en brouillon tant que "Valider" n'est
 * pas cliqué ; "Modifier" supprime le brouillon et rend l'éditeur.
 */

import { App, Modal, Notice } from 'obsidian';
import { IntegrationManager, FlowParams } from 'markdown-crm';
import { QuoteTemplate, QuoteTemplateLine, computeTotal } from './QuoteTemplates';
import { t } from '../../i18n';

export interface QuoteModalContext {
    manager: IntegrationManager;
    toolName: string;
    params: FlowParams;          // { instance, with: { customer: ... } }
    templates: QuoteTemplate[];
    onDone?: () => void;        // ex: needDisplayRefresh
}

/** Nom affichable d'un wikilink "[[Chemin/Fiche.md|Alias]]" */
function cleanLinkName(link: string): string {
    if (!link) { return ''; }
    const match = String(link).match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    if (match) {
        if (match[2]) { return match[2].trim(); }
        return match[1].trim().split('/').pop()!.replace(/\.md$/, '');
    }
    return String(link);
}

export class QuoteModal extends Modal {
    private lines: QuoteTemplateLine[] = [];
    private draft: { quote: any; customer: any } | null = null;
    private sendEmail = true;
    private emails = '';
    private customerCandidates: string[] = [];
    private selectedCustomerLink = '';

    constructor(app: App, private context: QuoteModalContext) {
        super(app);
    }

    async onOpen() {
        this.titleEl.setText(t('quoteModal.title'));

        // Résolution du client : la propriété peut être un chemin imbriqué
        // (ex: financeurs.financeur -> un ou plusieurs financeurs)
        const customerProperty = this.context.params.with?.customer;
        if (customerProperty && this.context.params.instance?.getPropertyValue) {
            const raw = await this.context.params.instance.getPropertyValue(customerProperty);
            if (Array.isArray(raw)) {
                this.customerCandidates = raw
                    .filter((v: any) => v !== null && v !== undefined && v !== '')
                    .map((v: any) => String(v));
            } else if (raw) {
                this.customerCandidates = [String(raw)];
            }
            this.selectedCustomerLink = this.customerCandidates[0] || '';
        }

        await this.renderEditor();
    }

    /** Lien client à transmettre aux flows (prime sur with.customer) */
    private customerParams(): Record<string, any> {
        return this.selectedCustomerLink
            ? { customerLink: this.selectedCustomerLink }
            : {};
    }

    // ------------------------------------------------------------------
    // Éditeur de lignes
    // ------------------------------------------------------------------

    private async renderEditor() {
        const { contentEl } = this;
        contentEl.empty();
        this.draft = null;

        // Client (propriété de la fiche, ex: financeurs.financeur)
        if (this.customerCandidates.length === 0) {
            contentEl.createEl('p', {
                text: t('quoteModal.noCustomer'),
                cls: 'crm-quote-warning'
            });
        } else if (this.customerCandidates.length === 1) {
            const head = contentEl.createDiv({ cls: 'crm-quote-customer' });
            head.createEl('strong', { text: `${t('quoteModal.customer')} : ` });
            head.append(cleanLinkName(this.customerCandidates[0]));
        } else {
            // Plusieurs financeurs/clients : sélection
            const row = contentEl.createDiv({ cls: 'crm-quote-template-row' });
            row.createEl('label', { text: t('quoteModal.customer') });
            const select = row.createEl('select');
            for (const link of this.customerCandidates) {
                select.createEl('option', {
                    text: cleanLinkName(link),
                    attr: { value: link }
                });
            }
            select.addEventListener('change', () => {
                this.selectedCustomerLink = select.value;
            });
        }

        // Choix du template
        if (this.context.templates.length > 0 && this.lines.length === 0) {
            const row = contentEl.createDiv({ cls: 'crm-quote-template-row' });
            row.createEl('label', { text: t('quoteModal.template') });
            const select = row.createEl('select');
            select.createEl('option', { text: '—', attr: { value: '' } });
            for (const template of this.context.templates) {
                select.createEl('option', { text: template.name, attr: { value: template.source || template.name } });
            }
            select.addEventListener('change', () => {
                const template = this.context.templates.find(tpl =>
                    (tpl.source || tpl.name) === select.value);
                this.lines = template ? template.lines.map(line => ({ ...line })) : [];
                this.renderLinesEditor(contentEl);
            });
        }

        this.renderLinesEditor(contentEl);
    }

    private linesContainer: HTMLElement | null = null;

    private renderLinesEditor(contentEl: HTMLElement) {
        if (!this.linesContainer) {
            this.linesContainer = contentEl.createDiv({ cls: 'crm-quote-lines' });
        }
        const container = this.linesContainer;
        container.empty();

        for (const [index, line] of this.lines.entries()) {
            const rowEl = container.createDiv({ cls: 'crm-quote-line' });

            const name = rowEl.createEl('input', { type: 'text' });
            name.value = line.name;
            name.placeholder = t('quoteModal.lineDescription');
            name.addEventListener('change', () => {
                this.lines[index].name = name.value;
            });

            const quantity = rowEl.createEl('input', { type: 'text', cls: 'crm-quote-qty' });
            quantity.value = line.quantity;
            quantity.addEventListener('change', () => {
                this.lines[index].quantity = quantity.value;
                this.renderTotals();
            });

            const price = rowEl.createEl('input', { type: 'text', cls: 'crm-quote-price' });
            price.value = line.unitPrice;
            price.addEventListener('change', () => {
                this.lines[index].unitPrice = price.value;
                this.renderTotals();
            });

            const tax = rowEl.createEl('input', { type: 'text', cls: 'crm-quote-tax' });
            tax.value = line.taxPercent;
            tax.addEventListener('change', () => {
                this.lines[index].taxPercent = tax.value;
                this.renderTotals();
            });

            const remove = rowEl.createEl('button', { text: '✕', cls: 'crm-quote-remove' });
            remove.addEventListener('click', () => {
                this.lines.splice(index, 1);
                this.renderLinesEditor(contentEl);
            });
        }

        const add = container.createEl('button', {
            text: t('quoteModal.addLine'),
            cls: 'crm-quote-add-line'
        });
        add.addEventListener('click', () => {
            this.lines.push({ name: '', unitPrice: '0', quantity: '1', taxPercent: '0' });
            this.renderLinesEditor(contentEl);
        });

        this.renderTotals();

        // Boutons d'action
        const actions = container.createDiv({ cls: 'crm-quote-actions' });
        const previewButton = actions.createEl('button', {
            text: t('quoteModal.preview'),
            cls: 'mod-cta'
        });
        previewButton.addEventListener('click', () => this.onPreview());
    }

    private renderTotals() {
        const container = this.linesContainer;
        if (!container) { return; }
        const existing = container.querySelector('.crm-quote-totals');
        existing?.remove();

        const totals = computeTotal(this.lines.filter(l => l.name));
        const totalsEl = container.createDiv({ cls: 'crm-quote-totals' });
        totalsEl.createEl('span', {
            text: `${t('quoteModal.total')} : ${totals.ht.toFixed(2)} € HT + ${totals.tva.toFixed(2)} € TVA = ${totals.ttc.toFixed(2)} €`
        });
    }

    // ------------------------------------------------------------------
    // Aperçu (brouillon + HTML de l'outil)
    // ------------------------------------------------------------------

    private async onPreview() {
        const lines = this.lines.filter(l => l.name.trim() !== '');
        if (lines.length === 0) {
            new Notice(t('quoteModal.noLines'));
            return;
        }

        const notice = new Notice(t('quoteModal.creating'), 0);
        try {
            const { manager, toolName, params } = this.context;
            const draft = await manager.executeFlow(toolName, 'generateQuote', {
                ...params,
                ...this.customerParams(),
                lines
            });
            const html = await manager.executeFlow(toolName, 'previewQuote', {
                quote: draft.quote
            });
            this.draft = draft;
            notice.hide();
            this.renderPreview(html);
        } catch (error) {
            notice.hide();
            console.error('[CRM] Quote preview failed', error);
            new Notice(`${t('quoteModal.error')} : ${error instanceof Error ? error.message : error}`);
        }
    }

    private renderPreview(html: string) {
        const { contentEl } = this;
        contentEl.empty();

        const frame = contentEl.createEl('iframe', { cls: 'crm-quote-preview' });
        frame.setAttribute('srcdoc', html);

        const options = contentEl.createDiv({ cls: 'crm-quote-options' });
        const sendCheckbox = options.createEl('input', { type: 'checkbox' });
        sendCheckbox.checked = this.sendEmail;
        sendCheckbox.addEventListener('change', () => {
            this.sendEmail = sendCheckbox.checked;
        });
        options.createEl('label', { text: t('quoteModal.sendEmail') });

        const emailInput = options.createEl('input', { type: 'text', cls: 'crm-quote-emails' });
        emailInput.value = this.emails;
        emailInput.placeholder = t('quoteModal.emails');
        emailInput.addEventListener('change', () => {
            this.emails = emailInput.value;
        });

        const actions = contentEl.createDiv({ cls: 'crm-quote-actions' });
        const edit = actions.createEl('button', { text: t('quoteModal.backToEdit') });
        edit.addEventListener('click', () => this.onBackToEdit());

        const validate = actions.createEl('button', {
            text: t('quoteModal.validate'),
            cls: 'mod-cta'
        });
        validate.addEventListener('click', () => this.onValidate());
    }

    private async onBackToEdit() {
        if (this.draft) {
            try {
                await this.context.manager.executeFlow(this.context.toolName, 'deleteQuote', {
                    quote: this.draft.quote
                });
            } catch (error) {
                console.warn('[CRM] Draft deletion failed', error);
            }
        }
        this.renderEditor();
    }

    // ------------------------------------------------------------------
    // Validation (numérotation + PDF + attachement)
    // ------------------------------------------------------------------

    private async onValidate() {
        if (!this.draft) { return; }

        const notice = new Notice(t('quoteModal.validating'), 0);
        try {
            const { manager, toolName, params } = this.context;
            const result = await manager.executeFlow(toolName, 'validateQuote', {
                ...params,
                ...this.customerParams(),
                quote: this.draft.quote,
                customer: this.draft.customer,
                options: {
                    sendEmail: this.sendEmail,
                    emails: this.emails
                }
            });

            notice.hide();
            const number = result?.quote?.invoice_number;
            new Notice(
                `${t('quoteModal.validated')}${number ? ` — ${number}` : ''}`
            );
            this.close();
            this.context.onDone?.();
        } catch (error) {
            notice.hide();
            console.error('[CRM] Quote validation failed', error);
            new Notice(`${t('quoteModal.error')} : ${error instanceof Error ? error.message : error}`);
        }
    }
}
