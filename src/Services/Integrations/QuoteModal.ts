/**
 * QuoteModal : génération de devis via une intégration "invoicing".
 *
 * Flux : template -> lignes éditables (tableau) -> brouillon côté
 * outil -> aperçu HTML réel -> validation (numérotation + PDF +
 * attachement financeurs). Le devis reste en brouillon tant que
 * "Valider" n'est pas cliqué ; "Modifier" supprime le brouillon et
 * rend l'éditeur.
 */

import { App, Modal, Notice } from 'obsidian';
import {
    IntegrationManager,
    FlowParams,
    IApp,
    resolveCustomerData
} from 'markdown-crm';
import { QuoteTemplate, QuoteTemplateLine, computeTotal } from './QuoteTemplates';
import { t } from '../../i18n';

export interface QuoteModalContext {
    manager: IntegrationManager;
    toolName: string;
    params: FlowParams;          // { instance, with: { customer: ... } }
    templates: QuoteTemplate[];
    /** Adaptateur IApp (résolution de la note Institution liée) */
    adapterApp?: IApp;
    /** Outil de recherche SIRET (intégration avec company.search) */
    lookupTool?: string;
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
    /** Données client (SIRET, adresse) : validées avant la création du draft */
    private customerData: Record<string, any> | null = null;
    /** Lignes en attente pendant la validation du client */
    private pendingLines: QuoteTemplateLine[] = [];
    /** Client déjà validé (ou contourné) : pas de second écran à l'aperçu */
    private clientValidated = false;
    /** Remise globale (label, percent + champs libres du template) */
    private discount: Record<string, string> = {};

    constructor(app: App, private context: QuoteModalContext) {
        super(app);
    }

    async onOpen() {
        this.titleEl.setText(t('quoteModal.title'));
        this.modalEl.addClass('crm-quote-modal');

        // Résolution du client : la propriété peut être un chemin imbriqué
        // (ex: financeurs.financeur -> un ou plusieurs financeurs), ou un
        // lien direct déjà résolu (bouton par entrée : {entry.financeur})
        const customerProperty = this.context.params.with?.customer;
        if (customerProperty && typeof customerProperty === 'string' && customerProperty.includes('[[')) {
            this.customerCandidates = [customerProperty];
            this.selectedCustomerLink = customerProperty;
        } else if (customerProperty && this.context.params.instance?.getPropertyValue) {
            this.customerCandidates = await this.resolveCustomerCandidates(customerProperty);
            this.selectedCustomerLink = this.customerCandidates[0] || '';
        }

        // Emails par défaut : contacts de l'entrée du client sélectionné
        // (with.emails du process, ex: financeurs.contacts)
        await this.resolveContactEmails();

        // Validation du client AVANT tout le reste : si le SIRET manque,
        // l'écran de recherche s'ouvre en premier, l'éditeur de lignes
        // n'apparaît qu'après ("Continuer" ou "Confirmer").
        if (this.context.adapterApp && this.selectedCustomerLink) {
            this.customerData = await resolveCustomerData(
                this.context.adapterApp,
                this.selectedCustomerLink
            );
        }
        if (!this.customerData?.siret && this.context.lookupTool && this.selectedCustomerLink) {
            await this.renderClientValidation(() => this.renderEditor());
            return;
        }

        await this.renderEditor();
    }

    /** Lien client à transmettre aux flows (prime sur with.customer) */
    private customerParams(): Record<string, any> {
        return this.selectedCustomerLink
            ? { customerLink: this.selectedCustomerLink }
            : {};
    }

    /**
     * Candidats clients depuis le chemin de propriété du process
     * (ex: financeurs.financeur). Le conteneur est lu en direct puis
     * le champ extrait de chaque entrée : PropertyNavigator renvoie
     * undefined pour un chemin simple quand PLUSIEURS entrées
     * existent (réservé au filter() explicite).
     */
    private async resolveCustomerCandidates(customerProperty: string): Promise<string[]> {
        const instance = this.context.params.instance!;
        const dot = customerProperty.indexOf('.');

        if (dot === -1) {
            const raw = await instance.getPropertyValue(customerProperty);
            if (Array.isArray(raw)) {
                return raw
                    .filter((v: any) => v !== null && v !== undefined && v !== '')
                    .map((v: any) => String(v));
            }
            return raw ? [String(raw)] : [];
        }

        // Un seul niveau d'imbrication : "conteneur.champ"
        const container = customerProperty.slice(0, dot);
        const field = customerProperty.slice(dot + 1);
        const entries = await instance.getPropertyValue(container);
        if (!Array.isArray(entries)) {
            return entries ? [String(entries)] : [];
        }
        const values: string[] = [];
        for (const entry of entries) {
            if (entry && typeof entry === 'object' && entry[field] !== null
                && entry[field] !== undefined && entry[field] !== '') {
                values.push(String(entry[field]));
            }
        }
        return values;
    }

    /**
     * Pré-remplit les adresses email depuis les contacts de l'entrée
     * du client sélectionné. Déclaré dans le process :
     *   with:
     *     customer: financeurs.financeur
     *     emails: financeurs.contacts
     * Les fiches des contacts sont lues (email), dédoublonnées ; le
     * champ reste éditable dans l'écran de validation.
     */
    private async resolveContactEmails(): Promise<void> {
        const emailsPath = this.context.params.with?.emails;
        const customerProperty = this.context.params.with?.customer;
        if (!emailsPath || !customerProperty || !this.selectedCustomerLink ||
            !this.context.adapterApp || !this.context.params.instance?.getPropertyValue) {
            return;
        }

        // "financeurs.contacts" -> conteneur "financeurs", champ "contacts"
        const [containerProp, contactsField] = String(emailsPath).split('.');
        // "financeurs.financeur" -> champ de comparaison "financeur"
        const matchField = String(customerProperty).split('.')[1];
        if (!containerProp || !contactsField || !matchField) { return; }

        const entries = await this.context.params.instance.getPropertyValue(containerProp);
        if (!Array.isArray(entries)) { return; }

        const entry = entries.find((e: any) =>
            e?.[matchField] === this.selectedCustomerLink);
        const contacts = entry?.[contactsField];
        if (!Array.isArray(contacts)) { return; }

        const emails: string[] = [];
        for (const link of contacts) {
            if (!link) { continue; }
            try {
                const data = await resolveCustomerData(
                    this.context.adapterApp, String(link));
                if (data?.email && !emails.includes(data.email)) {
                    emails.push(data.email);
                }
            } catch {
                // Fiche contact illisible : ignorée
            }
        }
        if (emails.length > 0) {
            this.emails = emails.join(', ');
        }
    }

    // ------------------------------------------------------------------
    // Éditeur de lignes
    // ------------------------------------------------------------------

    private async renderEditor() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('crm-quote-content');
        this.draft = null;

        // ---- En-tête : client + template ----
        const head = contentEl.createDiv({ cls: 'crm-quote-head' });

        const headClient = head.createDiv({ cls: 'crm-quote-head-field' });
        headClient.createEl('span', {
            text: t('quoteModal.customer'),
            cls: 'crm-quote-head-label'
        });
        if (this.customerCandidates.length === 0) {
            headClient.createEl('span', {
                text: t('quoteModal.noCustomer'),
                cls: 'crm-quote-warning'
            });
        } else if (this.customerCandidates.length === 1) {
            headClient.createEl('strong', {
                text: cleanLinkName(this.customerCandidates[0]),
                cls: 'crm-quote-head-value'
            });
        } else {
            const select = headClient.createEl('select');
            for (const link of this.customerCandidates) {
                select.createEl('option', {
                    text: cleanLinkName(link),
                    attr: { value: link }
                });
            }
            select.addEventListener('change', async () => {
                this.selectedCustomerLink = select.value;
                // Le client change : ses données (SIRET) doivent être
                // revalidées à l'aperçu, et ses contacts re-pré-remplis
                this.customerData = null;
                this.clientValidated = false;
                this.emails = '';
                await this.resolveContactEmails();
            });
        }

        if (this.context.templates.length > 0) {
            const headTemplate = head.createDiv({ cls: 'crm-quote-head-field crm-quote-head-template' });
            headTemplate.createEl('span', {
                text: t('quoteModal.template'),
                cls: 'crm-quote-head-label'
            });
            const select = headTemplate.createEl('select');
            select.createEl('option', { text: '—', attr: { value: '' } });
            for (const template of this.context.templates) {
                select.createEl('option', {
                    text: template.name,
                    attr: { value: template.source || template.name }
                });
            }
            select.addEventListener('change', () => {
                const template = this.context.templates.find(tpl =>
                    (tpl.source || tpl.name) === select.value);
                this.lines = template ? template.lines.map(line => ({ ...line })) : [];
                this.discount = template?.discount ? { ...template.discount } : {};
                this.renderLinesTable(contentEl);
            });
        }

        contentEl.createEl('h4', { text: t('quoteModal.lines'), cls: 'crm-quote-section-title' });

        this.renderLinesTable(contentEl);
    }

    private linesTable: HTMLElement | null = null;

    private renderLinesTable(contentEl: HTMLElement) {
        if (this.linesTable) {
            this.linesTable.remove();
        }
        // Retire aussi les boutons de la précédente édition
        contentEl.querySelector('.crm-quote-actions')?.remove();

        const table = contentEl.createDiv({ cls: 'crm-quote-table' });
        this.linesTable = table;

        // ---- En-têtes de colonnes ----
        const head = table.createDiv({ cls: 'crm-quote-row crm-quote-row-head' });
        head.createEl('span', { text: t('quoteModal.colDescription') });
        head.createEl('span', { text: t('quoteModal.colQty') });
        head.createEl('span', { text: t('quoteModal.colUnit') });
        head.createEl('span', { text: t('quoteModal.colPrice') });
        head.createEl('span', { text: t('quoteModal.colVat') });
        head.createEl('span', { text: t('quoteModal.colTotal') });
        head.createEl('span', { text: '' });

        // ---- Lignes ----
        for (const [index, line] of this.lines.entries()) {
            const rowEl = table.createDiv({ cls: 'crm-quote-row' });

            const name = rowEl.createEl('input', { type: 'text', cls: 'crm-quote-cell-desc' });
            name.value = line.name;
            name.placeholder = t('quoteModal.lineDescription');
            name.addEventListener('change', () => {
                this.lines[index].name = name.value;
                this.renderTotals();
            });

            const quantity = rowEl.createEl('input', { type: 'number', cls: 'crm-quote-cell-qty' });
            quantity.value = line.quantity;
            quantity.addEventListener('change', () => {
                this.lines[index].quantity = quantity.value;
                this.renderTotals();
            });

            const unit = rowEl.createEl('input', { type: 'text', cls: 'crm-quote-cell-unit' });
            unit.value = line.unit ?? '';
            unit.placeholder = t('quoteModal.colUnitPlaceholder');
            unit.addEventListener('change', () => {
                this.lines[index].unit = unit.value || undefined;
            });

            const price = rowEl.createEl('input', { type: 'number', cls: 'crm-quote-cell-price' });
            price.value = line.unitPrice;
            price.addEventListener('change', () => {
                this.lines[index].unitPrice = price.value;
                this.renderTotals();
            });

            const tax = rowEl.createEl('input', { type: 'number', cls: 'crm-quote-cell-vat' });
            tax.value = line.taxPercent;
            tax.addEventListener('change', () => {
                this.lines[index].taxPercent = tax.value;
                this.renderTotals();
            });

            const lineTotal = rowEl.createEl('span', {
                cls: 'crm-quote-cell-total',
                text: this.lineTotalText(line)
            });
            lineTotal.dataset.index = String(index);

            const remove = rowEl.createEl('button', {
                text: '✕',
                cls: 'crm-quote-remove'
            });
            remove.addEventListener('click', () => {
                this.lines.splice(index, 1);
                this.renderLinesTable(contentEl);
            });

            // Sous-description de la ligne (affichée sous la ligne dans
            // le devis) : rangée pleine largeur, hauteur auto-ajustée
            const descRow = table.createDiv({ cls: 'crm-quote-row crm-quote-row-sub' });
            const desc = descRow.createEl('textarea', {
                cls: 'crm-quote-cell-description'
            });
            desc.value = line.description ?? '';
            desc.placeholder = t('quoteModal.lineDescriptionDetail');
            desc.rows = 1;
            const autoGrow = () => {
                // Clear the inline height first so scrollHeight measures the
                // natural content height, then set the computed height.
                desc.setCssProps({ height: '' });
                desc.setCssProps({ height: `${desc.scrollHeight}px` });
            };
            autoGrow();
            desc.addEventListener('input', autoGrow);
            desc.addEventListener('change', () => {
                this.lines[index].description = desc.value || undefined;
            });
        }

        if (this.lines.length === 0) {
            table.createDiv({
                cls: 'crm-quote-empty',
                text: t('quoteModal.noLines')
            });
        }

        // ---- Totaux ----
        const totalsEl = table.createDiv({ cls: 'crm-quote-totals' });
        totalsEl.addClass('crm-quote-totals-box');
        this.totalsEl = totalsEl;
        this.renderTotals();

        // ---- Boutons ----
        const actions = contentEl.createDiv({ cls: 'crm-quote-actions' });
        actions.addClass('crm-quote-actions-edit');
        const add = actions.createEl('button', {
            text: t('quoteModal.addLine'),
            cls: 'crm-quote-btn-secondary'
        });
        add.addEventListener('click', () => {
            this.lines.push({ name: '', unitPrice: '0', quantity: '1', taxPercent: '0' });
            this.renderLinesTable(contentEl);
        });

        actions.createDiv({ cls: 'crm-quote-actions-spacer' });

        const previewButton = actions.createEl('button', {
            text: t('quoteModal.preview'),
            cls: 'mod-cta'
        });
        previewButton.addEventListener('click', () => this.onPreview());
    }

    private totalsEl: HTMLElement | null = null;

    private lineTotalText(line: QuoteTemplateLine): string {
        const ht = (parseFloat(line.unitPrice) || 0) * (parseFloat(line.quantity) || 0);
        return `${ht.toFixed(2)} €`;
    }

    private renderTotals() {
        const totalsEl = this.totalsEl;
        if (!totalsEl) { return; }
        totalsEl.empty();

        const totals = computeTotal(
            this.lines.filter(l => l.name),
            parseFloat(this.discount.percent) || 0
        );
        const addRow = (label: string, value: string, cls?: string) => {
            const row = totalsEl.createDiv({ cls: 'crm-quote-totals-row' });
            row.createEl('span', { text: label });
            row.createEl('span', { text: value, cls: cls ? `crm-quote-totals-${cls}` : undefined });
        };
        addRow(t('quoteModal.totalsHt'), `${totals.ht.toFixed(2)} €`);

        // Remise globale : libellé + % éditables (pré-remplis du template)
        const discountRow = totalsEl.createDiv({ cls: 'crm-quote-totals-row crm-quote-totals-discount' });
        const labelInput = discountRow.createEl('input', {
            type: 'text',
            cls: 'crm-quote-discount-label'
        });
        labelInput.value = this.discount.label ?? '';
        labelInput.placeholder = t('quoteModal.discountLabel');
        labelInput.addEventListener('change', () => {
            if (labelInput.value) { this.discount.label = labelInput.value; }
            else { delete this.discount.label; }
        });
        const percentInput = discountRow.createEl('input', {
            type: 'number',
            cls: 'crm-quote-discount-percent'
        });
        percentInput.value = this.discount.percent ?? '';
        percentInput.placeholder = t('quoteModal.discountPercent');
        percentInput.addEventListener('change', () => {
            if (percentInput.value) { this.discount.percent = percentInput.value; }
            else { delete this.discount.percent; }
            this.renderTotals();
        });
        discountRow.createEl('span', {
            text: totals.discount > 0 ? `−${totals.discount.toFixed(2)} €` : '—',
            cls: 'crm-quote-totals-value'
        });

        if (totals.discount > 0) {
            addRow(t('quoteModal.totalsHtDiscounted'), `${totals.htAfterDiscount.toFixed(2)} €`);
        }
        addRow(t('quoteModal.totalsTva'), `${totals.tva.toFixed(2)} €`);
        addRow(t('quoteModal.totalsTtc'), `${totals.ttc.toFixed(2)} €`, 'ttc');

        // Rafraîchit les totaux par ligne
        if (this.linesTable) {
            for (const cell of Array.from(this.linesTable.querySelectorAll('.crm-quote-cell-total'))) {
                const index = Number((cell as HTMLElement).dataset.index);
                if (this.lines[index]) {
                    (cell as HTMLElement).setText(this.lineTotalText(this.lines[index]));
                }
            }
        }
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
        this.pendingLines = lines;

        // Données client (SIRET, adresse) depuis la fiche Institution liée
        if (this.context.adapterApp && this.selectedCustomerLink) {
            this.customerData = await resolveCustomerData(
                this.context.adapterApp,
                this.selectedCustomerLink
            );
        }

        // SIRET manquant + outil de recherche disponible + client pas
        // encore validé (changement de client en cours d'édition) :
        // écran de validation avant la création du devis
        if (!this.customerData?.siret && !this.clientValidated
            && this.context.lookupTool && this.selectedCustomerLink) {
            await this.renderClientValidation(() => this.createDraft(this.pendingLines));
            return;
        }

        await this.createDraft(lines);
    }

    // ------------------------------------------------------------------
    // Validation du client (recherche SIRET + écriture dans la fiche)
    // ------------------------------------------------------------------

    private async renderClientValidation(next: () => Promise<void>) {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('crm-quote-content');

        contentEl.createEl('h4', { text: t('quoteModal.clientTitle'), cls: 'crm-quote-section-title' });
        contentEl.createEl('p', {
            text: t('quoteModal.clientIntro'),
            cls: 'crm-quote-client-intro'
        });

        // ---- Recherche par nom : champ éditable + bouton ----
        const searchRow = contentEl.createDiv({ cls: 'crm-quote-client-search' });
        searchRow.createEl('label', {
            text: t('quoteModal.clientName'),
            cls: 'crm-quote-client-search-label'
        });
        const nameInput = searchRow.createEl('input', {
            type: 'text',
            cls: 'crm-quote-client-search-input'
        });
        nameInput.value = cleanLinkName(this.selectedCustomerLink);
        nameInput.placeholder = t('quoteModal.clientNamePlaceholder');
        const searchBtn = searchRow.createEl('button', {
            text: t('quoteModal.searchAgain'),
            cls: 'crm-quote-btn-secondary'
        });

        // Champs éditables (pré-remplis par la sélection d'un candidat)
        const form = contentEl.createDiv({ cls: 'crm-quote-client-form' });

        const makeField = (labelKey: string, key: string, placeholder = '') => {
            const field = form.createDiv({ cls: 'crm-quote-client-field' });
            field.createEl('label', { text: t(labelKey) });
            const input = field.createEl('input', { type: 'text' });
            input.value = String(this.customerData?.[key] ?? '');
            input.placeholder = placeholder;
            input.dataset.key = key;
            return input;
        };

        makeField('quoteModal.siret', 'siret');
        makeField('quoteModal.address', 'address');
        makeField('quoteModal.zip', 'zip');
        makeField('quoteModal.city', 'city');

        const collectForm = () => {
            const data: Record<string, any> = { ...this.customerData };
            for (const input of Array.from(form.querySelectorAll('input[data-key]'))) {
                data[(input as HTMLInputElement).dataset.key!] = (input as HTMLInputElement).value;
            }
            this.customerData = data;
        };

        // ---- Candidats de la recherche : un clic pré-remplit les champs ----
        const candidatesEl = contentEl.createDiv({ cls: 'crm-quote-candidates' });

        const renderCandidates = (candidates: any[]) => {
            candidatesEl.empty();
            if (!candidates || candidates.length === 0) {
                candidatesEl.createEl('p', {
                    text: t('quoteModal.noCandidates'),
                    cls: 'crm-quote-warning'
                });
                return;
            }
            for (const candidate of candidates.slice(0, 8)) {
                const item = candidatesEl.createDiv({ cls: 'crm-quote-candidate' });
                item.createDiv({
                    text: candidate.name,
                    cls: 'crm-quote-candidate-name'
                });
                item.createDiv({
                    text: `SIRET ${candidate.siret ?? '—'} — ${candidate.zip ?? ''} ${candidate.city ?? ''}`.trim(),
                    cls: 'crm-quote-candidate-detail'
                });
                item.addEventListener('click', () => {
                    candidatesEl.querySelectorAll('.crm-quote-candidate').forEach(el =>
                        el.removeClass('is-selected'));
                    item.addClass('is-selected');
                    for (const input of Array.from(form.querySelectorAll('input[data-key]'))) {
                        const key = (input as HTMLInputElement).dataset.key!;
                        if (candidate[key] !== undefined && candidate[key] !== null) {
                            (input as HTMLInputElement).value = String(candidate[key]);
                        }
                    }
                    collectForm();
                });
            }
        };

        // Recherche : bouton immédiat, frappe avec anti-rebond (500 ms)
        let searchTimer: number | null = null;
        const runSearch = async () => {
            const query = nameInput.value.trim();
            if (!query) {
                renderCandidates([]);
                return;
            }
            searchBtn.disabled = true;
            searchBtn.setText(t('quoteModal.clientSearching'));
            try {
                const results = (await this.context.manager.executeFlow(
                    this.context.lookupTool!,
                    'lookupCompany',
                    { query }
                )) ?? [];
                renderCandidates(results);
            } catch (error) {
                console.warn('[CRM] Company lookup failed', error);
                renderCandidates([]);
            } finally {
                searchBtn.disabled = false;
                searchBtn.setText(t('quoteModal.searchAgain'));
            }
        };

        searchBtn.addEventListener('click', runSearch);
        nameInput.addEventListener('input', () => {
            if (searchTimer !== null) {
                window.clearTimeout(searchTimer);
            }
            searchTimer = window.setTimeout(runSearch, 500);
        });

        // Première recherche automatique avec le nom de l'institution
        await runSearch();

        // Actions
        const actions = contentEl.createDiv({ cls: 'crm-quote-actions' });
        const skip = actions.createEl('button', {
            text: t('quoteModal.skipClient'),
            cls: 'crm-quote-btn-secondary'
        });
        skip.addEventListener('click', async () => {
            collectForm();
            this.clientValidated = true;
            await next();
        });

        actions.createDiv({ cls: 'crm-quote-actions-spacer' });

        const confirm = actions.createEl('button', {
            text: t('quoteModal.confirmClient'),
            cls: 'mod-cta'
        });
        confirm.addEventListener('click', async () => {
            collectForm();
            this.clientValidated = true;
            await this.saveCustomerDataToFiche();
            await next();
        });
    }

    /**
     * Écrit le SIRET et l'adresse validés dans la fiche Institution
     * (une seule fois : les prochains devis partiront complets).
     */
    private async saveCustomerDataToFiche(): Promise<void> {
        const data = this.customerData;
        const instance = this.context.params.instance;
        const vault = (instance as any)?.vault;

        if (!data?.siret || !vault?.getFromLink || !this.selectedCustomerLink) {
            return;
        }

        try {
            const classe = await vault.getFromLink(this.selectedCustomerLink);
            if (!classe?.updatePropertyValue) {
                return;
            }
            if (data.siret) {
                await classe.updatePropertyValue('siret', data.siret);
            }
            if (data.address) {
                await classe.updatePropertyValue('adresse', data.address);
            }
            new Notice(t('quoteModal.savedToInstitution'));
        } catch (error) {
            console.warn('[CRM] Customer data write-back failed', error);
        }
    }

    // ------------------------------------------------------------------
    // Création du draft + aperçu
    // ------------------------------------------------------------------

    private async createDraft(lines: QuoteTemplateLine[]) {
        const notice = new Notice(t('quoteModal.creating'), 0);
        try {
            const { manager, toolName, params } = this.context;
            const draft = await manager.executeFlow(toolName, 'generateQuote', {
                ...params,
                ...this.customerParams(),
                ...(this.customerData ? { customerData: this.customerData } : {}),
                ...(Object.keys(this.discount).length > 0 ? { discount: this.discount } : {}),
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
        contentEl.addClass('crm-quote-content');

        contentEl.createEl('h4', { text: t('quoteModal.previewTitle'), cls: 'crm-quote-section-title' });

        const frame = contentEl.createEl('iframe', { cls: 'crm-quote-preview' });
        frame.setAttribute('srcdoc', html);

        contentEl.createEl('h4', { text: t('quoteModal.optionsTitle'), cls: 'crm-quote-section-title' });

        const options = contentEl.createDiv({ cls: 'crm-quote-options' });
        const sendCheckbox = options.createEl('input', { type: 'checkbox' });
        sendCheckbox.checked = this.sendEmail;
        sendCheckbox.addClass('crm-quote-checkbox');
        sendCheckbox.addEventListener('change', () => {
            this.sendEmail = sendCheckbox.checked;
        });
        options.createEl('label', {
            text: t('quoteModal.sendEmail'),
            cls: 'crm-quote-options-label'
        });

        if (this.sendEmail) {
            const emailRow = options.createDiv({ cls: 'crm-quote-email-row' });
            emailRow.createEl('span', { text: t('quoteModal.emails'), cls: 'crm-quote-head-label' });
            const emailInput = emailRow.createEl('input', { type: 'text', cls: 'crm-quote-emails' });
            emailInput.value = this.emails;
            emailInput.addEventListener('change', () => {
                this.emails = emailInput.value;
            });
        }

        const actions = contentEl.createDiv({ cls: 'crm-quote-actions' });
        const edit = actions.createEl('button', {
            text: t('quoteModal.backToEdit'),
            cls: 'crm-quote-btn-secondary'
        });
        edit.addEventListener('click', () => this.onBackToEdit());

        actions.createDiv({ cls: 'crm-quote-actions-spacer' });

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
