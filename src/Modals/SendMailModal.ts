import { App, Modal, Notice, Setting, TextAreaComponent, TextComponent, ToggleComponent } from 'obsidian';
import { Vault } from 'markdown-crm';
import { ThunderbirdBridge, MailThread } from '../Services/Mail/ThunderbirdBridge';
import { MailRecipient } from '../Services/Mail/MailRecipients';

declare function require(id: string): any;

/**
 * Script de focus de la composition Thunderbird (exécuté via
 * powershell -EncodedCommand, console masquée). Lancé par Obsidian
 * (processus au premier plan au moment du clic), il hérite du droit de
 * donner le premier plan à n'importe quelle fenêtre.
 *
 * Identification par l'OBJET du mail (needle, encodé en base64 UTF-8) :
 * le titre de la composition de réponse contient le sujet du fil
 * d'origine, celui d'un nouveau message contient notre objet. La
 * méthode est indépendante du timing de démarrage de PowerShell (son
 * démarrage à froid peut dépasser la création de la composition) et
 * couvre le mode onglet (le titre de la fenêtre principale reflète
 * l'onglet de composition). Sans needle : repli sur la comparaison
 * avant/après des fenêtres Thunderbird.
 * Sorties : 0 = focalisée, 1 = Thunderbird introuvable, 2 = rien à
 * temps (clignotement barre des tâches côté extension en secours).
 */
function buildFocusComposeScript(needleBase64: string): string {
    return [
        '$ErrorActionPreference=\'SilentlyContinue\'',
        'Add-Type -TypeDefinition \'using System;using System.Collections.Generic;using System.Runtime.InteropServices;using System.Text;public class TbWin{delegate bool EP(IntPtr h,IntPtr l);[DllImport("user32.dll")]static extern bool EnumWindows(EP cb,IntPtr lp);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);[DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder sb,int max);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);public static List<object[]> VisibleWindows(uint[] pids){var s=new HashSet<uint>(pids);var r=new List<object[]>();EnumWindows(delegate(IntPtr h,IntPtr l){uint pid;GetWindowThreadProcessId(h,out pid);if(s.Contains(pid)&&IsWindowVisible(h)){var sb=new StringBuilder(512);GetWindowText(h,sb,512);r.Add(new object[]{h.ToInt64(),sb.ToString()});}return true;},IntPtr.Zero);return r;}}\'',
        `$needle=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${needleBase64}'))`,
        '$tb=(Get-Process thunderbird -ErrorAction SilentlyContinue|Select-Object -ExpandProperty Id)',
        'if(-not $tb){exit 1}',
        '$pids=[uint32[]]$tb',
        '$before=[TbWin]::VisibleWindows($pids)',
        '$beforeH=@($before|ForEach-Object{[long]$_[0]})',
        'for($i=0;$i -lt 24;$i++){',
        '  Start-Sleep -Milliseconds 250',
        '  $list=[TbWin]::VisibleWindows($pids)',
        '  foreach($w in $list){',
        '    $t=[string]$w[1]',
        "    if($needle -and $t.Contains($needle)){",
        '      $h=[IntPtr]::new([int64]$w[0])',
        '      if([TbWin]::IsIconic($h)){[TbWin]::ShowWindow($h,9)|Out-Null}',
        '      [TbWin]::SetForegroundWindow($h)|Out-Null',
        '      exit 0',
        '    }',
        '  }',
        '  if(-not $needle){',
        '    $new=@($list|Where-Object{$beforeH -notcontains [long]$_[0]})',
        '    if($new.Count -gt 0){',
        '      $h=[IntPtr]::new([int64]$new[0][0])',
        '      if([TbWin]::IsIconic($h)){[TbWin]::ShowWindow($h,9)|Out-Null}',
        '      [TbWin]::SetForegroundWindow($h)|Out-Null',
        '      exit 0',
        '    }',
        '  }',
        '}',
        'exit 2'
    ].join('\n');
}

interface MailTemplate {
    name: string;
    subject: string;
    body: string;
}

/**
 * SendMailModal : envoi d'un mail (Ctrl+M), pour UN ou PLUSIEURS
 * destinataires (sélection via MailRecipientPicker).
 *
 * - Un destinataire : historique Thunderbird interrogé, le modal
 *   propose à quel fil répondre (reçus ET envoyés), ou nouveau fil.
 * - Plusieurs destinataires : un seul compose groupé, TOUJOURS nouveau
 *   fil (on ne peut pas répondre à plusieurs fils dans un seul mail).
 *
 * 1. Choix du template (objet + corps éditables, variables substituées
 *    depuis le premier destinataire).
 * 2. « Envoyer » : la commande part avec l'id du fil choisi ; l'extension
 *    Thunderbird ouvre la réponse en ~500 ms. Suivi loggé automatiquement
 *    (type Email, date du jour, description = objet) chez CHAQUE
 *    destinataire.
 *
 * Repli : si l'extension Thunderbird ne répond pas (absente, fermée),
 * le mail part via mailto: (nouveau fil) et le modal l'indique.
 */
export class SendMailModal extends Modal {
    private readonly vault: Vault;
    private readonly recipients: MailRecipient[];
    private readonly bridge: ThunderbirdBridge;

    private variables: Record<string, string> = {};
    private templates: MailTemplate[] = [];
    private templateSelect: HTMLSelectElement | null = null;
    private subjectInput!: TextComponent;
    private bodyInput!: TextAreaComponent;
    private logToggle!: ToggleComponent;

    private threadsContainer: HTMLElement | null = null;
    /** null = inconnu (recherche en cours ou échouée), sinon la liste */
    private threads: MailThread[] | null = null;
    /** Id Thunderbird du fil choisi ; null = nouveau fil */
    private selectedThreadId: number | null = null;
    /** Invalide les réponses d'historique obsolètes */
    private historyRequestSeq = 0;

    constructor(app: App, vault: Vault, recipients: MailRecipient[], bridge: ThunderbirdBridge) {
        super(app);
        this.vault = vault;
        this.recipients = recipients;
        this.bridge = bridge;
    }

    async onOpen() {
        if (!this.recipients.length) { this.close(); return; }
        // Les variables du template viennent du premier destinataire ;
        // en envoi groupé, {prenom}/{nom} restent ceux du premier contact
        const first = this.recipients[0];
        this.variables = await this.buildVariables(first);
        this.templates = await this.loadTemplates();

        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: 'Envoyer un mail' });

        if (this.recipients.length === 1) {
            new Setting(contentEl)
                .setName('Destinataire')
                .setDesc(`${first.name} <${first.email}>`);
        } else {
            const names = this.recipients.map((r) => r.name).join(', ');
            new Setting(contentEl)
                .setName(`Destinataires (${this.recipients.length})`)
                .setDesc(names);
        }

        // Choix du template (ou vierge)
        const templateSetting = new Setting(contentEl).setName('Template');
        const select = templateSetting.controlEl.createEl('select');
        this.templateSelect = select;
        const emptyOption = select.createEl('option');
        emptyOption.value = '';
        emptyOption.textContent = '(vierge)';
        for (const tpl of this.templates) {
            const option = select.createEl('option');
            option.value = this.templates.indexOf(tpl).toString();
            option.textContent = tpl.name;
        }
        select.value = this.templates.length ? '0' : '';
        select.onchange = () => this.applySelectedTemplate();

        this.subjectInput = new TextComponent(contentEl);
        this.subjectInput.setPlaceholder('Objet du mail');
        const subjectSetting = new Setting(contentEl).setName('Objet');
        subjectSetting.controlEl.appendChild(this.subjectInput.inputEl);

        this.bodyInput = new TextAreaComponent(contentEl);
        this.bodyInput.setPlaceholder('Corps du mail');
        this.bodyInput.inputEl.rows = 10;
        const bodySetting = new Setting(contentEl).setName('Corps');
        bodySetting.controlEl.appendChild(this.bodyInput.inputEl);
        this.bodyInput.inputEl.addClass('crm-wide-textarea');

        const logSetting = new Setting(contentEl)
            .setName('Logger le suivi')
            .setDesc('Entrée Email ajoutée au journal de suivi de chaque destinataire');
        this.logToggle = new ToggleComponent(logSetting.controlEl);
        this.logToggle.setValue(true);

        // Pré-remplissage avec le premier template (sélectionné par défaut)
        if (this.templates.length) {
            this.applySelectedTemplate();
        }

        // Étape 1 (2 temps) : à quel fil répond-on ? Uniquement pour un
        // destinataire unique — en envoi groupé, nouveau fil obligatoire
        this.threadsContainer = contentEl.createDiv();
        if (this.recipients.length === 1) {
            this.setThreadsLoading();
            this.loadHistory(first.email);
        } else {
            this.renderGroupSendNotice();
        }

        const footer = new Setting(contentEl);
        footer.addButton((button) => {
            button.setButtonText('Annuler').onClick(() => this.close());
        });
        footer.addButton((button) => {
            button
                .setButtonText('Envoyer')
                .setCta()
                .onClick(async () => { await this.send(); });
        });
    }

    private setThreadsLoading(): void {
        this.threadsContainer?.empty();
        this.threadsContainer?.createEl('p', {
            text: 'Recherche de l\'historique Thunderbird...',
            cls: 'mail-threads-status'
        });
    }

    /** Envoi groupé : nouveau fil, pas de choix de fil possible. */
    private renderGroupSendNotice(): void {
        this.threads = [];
        this.selectedThreadId = null;
        this.threadsContainer?.empty();
        this.threadsContainer?.createEl('p', {
            text: 'Envoi groupé — un nouveau fil sera créé pour ce mail (les destinataires seront tous dans le champ À).',
            cls: 'mail-threads-status'
        });
    }

    /** Historique via le pont ; null si l'extension ne répond pas. */
    private async loadHistory(email: string): Promise<void> {
        const seq = ++this.historyRequestSeq;
        const threads = await this.bridge.requestHistory(email);
        if (seq !== this.historyRequestSeq) { return; }
        if (!this.threadsContainer || !this.threadsContainer.isConnected) { return; }
        this.threads = threads;
        this.renderThreads();
    }

    /** Section « Répondre à : » — fils proposés ou avertissement mailto. */
    private renderThreads(): void {
        if (!this.threadsContainer) { return; }
        this.threadsContainer.empty();

        if (this.threads === null) {
            this.threadsContainer.createEl('p', {
                text: 'Extension Thunderbird introuvable — le mail partira en nouveau fil via mailto.',
                cls: 'mail-threads-warning'
            });
            this.selectedThreadId = null;
            return;
        }

        const title = this.threadsContainer.createEl('p', { text: 'Répondre à :' });
        title.classList.add('mail-threads-title');

        if (!this.threads.length) {
            this.threadsContainer.createEl('p', {
                text: 'Aucun mail précédent avec ce contact — nouveau fil.',
                cls: 'mail-threads-status'
            });
            this.selectedThreadId = null;
            return;
        }

        this.addThreadOption(this.threadsContainer, null, 'Nouveau fil', false);
        for (const thread of this.threads) {
            const date = thread.date ? new Date(thread.date) : null;
            const dateLabel = date
                ? date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
                : 'sans date';
            const arrow = thread.direction === 'out' ? '→ envoyé' : '← reçu';
            this.addThreadOption(
                this.threadsContainer,
                thread.id,
                `${arrow} — ${dateLabel} — ${thread.subject}`,
                this.threads.indexOf(thread) === 0
            );
        }
    }

    /** Une option (radio) de la liste des fils. */
    private addThreadOption(
        container: HTMLElement,
        threadId: number | null,
        label: string,
        checked: boolean
    ): void {
        const labelEl = container.createEl('label', { cls: 'mail-thread-option' });
        const radio = labelEl.createEl('input');
        radio.type = 'radio';
        radio.name = 'mail-thread-choice';
        radio.checked = checked;
        radio.onchange = () => {
            if (radio.checked) { this.selectedThreadId = threadId; }
        };
        labelEl.createSpan({ text: label });
        if (checked) { this.selectedThreadId = threadId; }
    }

    private async send(): Promise<void> {
        const subject = this.subjectInput.getValue().trim();
        const body = this.bodyInput.getValue();
        const emails = this.recipients.map((r) => r.email).filter(Boolean);
        if (!emails.length) { return; }
        const to: string | string[] = emails.length === 1 ? emails[0] : emails;

        if (this.threads === null) {
            // Pont Thunderbird absent : repli mailto (nouveau fil)
            const href = `mailto:${emails.map((e) => encodeURIComponent(e)).join(',')}` +
                `?subject=${encodeURIComponent(subject)}` +
                `&body=${encodeURIComponent(body)}`;
            window.open(href);
            new Notice('Mail ouvert via mailto (nouveau fil — extension Thunderbird absente).');
        } else {
            this.bridge.enqueue({
                to,
                subject,
                body,
                messageId: this.selectedThreadId ?? undefined
            });
            // Le titre de la composition contient l'objet : celui du fil
            // choisi pour une réponse, le nôtre pour un nouveau message
            const needle = this.selectedThreadId != null
                ? (this.threads?.find((t) => t.id === this.selectedThreadId)?.subject ?? subject)
                : subject;
            this.raiseThunderbirdCompose(needle);
            new Notice(
                this.selectedThreadId != null
                    ? 'Réponse transmise à Thunderbird — ouverture du fil choisi...'
                    : `Mail transmis à Thunderbird (${emails.length} destinataire${emails.length > 1 ? 's' : ''})...`
            );
        }

        if (this.logToggle.getValue()) {
            for (const recipient of this.recipients) {
                try {
                    await this.logSuivi(recipient.fiche, subject);
                } catch (err) {
                    console.error('SendMailModal: échec du log de suivi', err);
                    new Notice('Mail transmis, mais un suivi n\'a pas pu être loggé.');
                }
            }
        }
        this.close();
    }

    /**
     * Met la nouvelle composition Thunderbird au premier plan, SANS leurre.
     *
     * Windows n'accorde le premier plan qu'au processus qui le détient
     * (Obsidian, d'où part le clic) — et à tout processus que CE
     * processus lance. Le script PowerShell lancé ici hérite donc du
     * droit de donner le premier plan à n'importe quelle fenêtre : il
     * cherche la fenêtre Thunderbird dont le titre contient l'objet du
     * mail et la fait passer devant (composition née sur le bureau
     * actif — aucun basculement de bureau virtuel).
     */
    private raiseThunderbirdCompose(needle: string): void {
        try {
            const { exec } = require('child_process');
            // Needle en base64 UTF-8 : accents et guillemets de l'objet
            // passent sans aucun souci d'échappement PowerShell
            const needleBase64 = btoa(
                unescape(encodeURIComponent(needle || ''))
            );
            const script = buildFocusComposeScript(needleBase64);
            const encoded = this.encodePowerShellCommand(script);
            exec(
                `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
                { windowsHide: true },
                (err: any) => {
                    // exit 1 = Thunderbird ferme, exit 2 = fenetre pas
                    // trouvee a temps : situations connues, pas des erreurs
                    if (err && err.code !== 1 && err.code !== 2) {
                        console.error('SendMailModal: script de focus Thunderbird en echec', err);
                    }
                }
            );
        } catch (err) {
            console.error('SendMailModal: lancement du script de focus impossible', err);
        }
    }

    /** PowerShell -EncodedCommand : base64 du script en UTF-16LE. */
    private encodePowerShellCommand(script: string): string {
        let bin = '';
        for (let i = 0; i < script.length; i++) {
            const code = script.charCodeAt(i);
            bin += String.fromCharCode(code & 0xff, (code >> 8) & 0xff);
        }
        return btoa(bin);
    }

    /** Entrée Email (date du jour, description = objet) dans le journal suivie du destinataire. */
    private async logSuivi(fiche: any, subject: string): Promise<boolean> {
        const def = fiche.getProperty?.('suivie');
        if (!def?.addProperty) { return false; }
        let values = await fiche.getPropertyValue?.('suivie');
        if (typeof values === 'string') {
            try { values = JSON.parse(values); } catch { values = []; }
        }
        if (!Array.isArray(values)) { values = []; }
        const today = new Date().toISOString().split('T')[0];
        await def.addProperty(
            values,
            async (v: any) => { await fiche.updatePropertyValue?.('suivie', v); },
            undefined as any,
            { date: today, type: 'Email', description: subject }
        );
        return true;
    }

    /** Variables des templates, lues depuis le destinataire. */
    private async buildVariables(recipient: MailRecipient): Promise<Record<string, string>> {
        const vars: Record<string, string> = {
            nom: recipient.name,
            prenom: recipient.name.split(/\s+/)[0] ?? '',
            email: recipient.email,
            current: recipient.name
        };
        for (const prop of ['institution', 'poste']) {
            const value = await this.readInstanceProperty(recipient.fiche, prop);
            if (value) { vars[prop] = value; }
        }
        return vars;
    }

    private async readInstanceProperty(instance: any, prop: string): Promise<string> {
        try {
            const value = await instance.getPropertyValue?.(prop);
            return value == null ? '' : String(value).trim();
        } catch {
            return '';
        }
    }

    /** Ré-applique le template choisi avec les variables courantes. */
    private applySelectedTemplate(): void {
        if (!this.templateSelect) { return; }
        const tpl = this.templateSelect.value ? this.templates[Number(this.templateSelect.value)] : null;
        this.subjectInput.setValue(tpl ? this.substitute(tpl.subject) : '');
        this.bodyInput.setValue(tpl ? this.substitute(tpl.body) : '');
    }

    private substitute(text: string): string {
        return String(text ?? '').replace(/\{(\w+)\}/g, (m, key) => {
            const value = this.variables[key];
            return value != null ? value : m;
        });
    }

    /** Fiches TemplateMail : objet en propriété, corps = contenu du md. */
    private async loadTemplates(): Promise<MailTemplate[]> {
        try {
            const factory = (this.vault as any).getDynamicClassFactory?.();
            if (!factory) { return []; }
            const instances = await factory.getAllInstancesForClass('TemplateMail', this.vault);
            const templates: MailTemplate[] = [];
            for (const instance of instances ?? []) {
                const name = instance.getName?.() ?? '';
                const subject = await this.readInstanceProperty(instance, 'objet');
                const body = await this.readTemplateBody(instance);
                templates.push({ name, subject, body });
            }
            return templates;
        } catch (err) {
            console.error('SendMailModal: impossible de charger les templates', err);
            return [];
        }
    }

    /** Contenu du fichier markdown du template, sans le frontmatter. */
    private async readTemplateBody(instance: any): Promise<string> {
        try {
            const path = instance.getPath?.() ?? '';
            const tfile = (this.app as any).vault.getAbstractFileByPath(path);
            if (!tfile) { return ''; }
            const raw = await (this.app as any).vault.cachedRead(tfile);
            return raw
                .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
                .trim();
        } catch (err) {
            console.error('SendMailModal: lecture du corps du template impossible', err);
            return '';
        }
    }
}
