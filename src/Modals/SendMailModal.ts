import { App, Modal, Notice, Setting, TextAreaComponent, TextComponent, ToggleComponent } from 'obsidian';
import { Vault } from 'markdown-crm';
import { ThunderbirdBridge, MailThread } from '../Services/Mail/ThunderbirdBridge';
import { MailRecipient } from '../Services/Mail/MailRecipients';
import { t } from '../i18n';

declare function require(id: string): any;

/**
 * Thunderbird compose-window focus script (run via
 * powershell -EncodedCommand, hidden console). Launched by Obsidian
 * (the foreground process at click time), it inherits the right to
 * bring any window to the foreground.
 *
 * Identification by the email SUBJECT (needle, base64-encoded UTF-8):
 * the reply compose title contains the original thread's subject, a
 * new message's title contains our subject. The method is independent
 * of PowerShell's startup timing (its cold start can exceed the
 * compose window creation) and covers tab mode (the main window title
 * reflects the compose tab). Without a needle: fallback on the
 * before/after comparison of Thunderbird windows.
 * Exit codes: 0 = focused, 1 = Thunderbird not found, 2 = nothing in
 * time (taskbar flash on the extension side as a backup).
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
 * SendMailModal: send an email (Ctrl+M), to ONE or SEVERAL recipients
 * (selection via MailRecipientPicker).
 *
 * - Single recipient: the Thunderbird history is queried, the modal
 *   offers which thread to reply to (received AND sent), or new thread.
 * - Several recipients: a single group compose, ALWAYS a new thread
 *   (one cannot reply to several threads in a single email).
 *
 * 1. Template choice (editable subject + body, variables substituted
 *    from the first recipient).
 * 2. "Send": the command leaves with the chosen thread id; the
 *    Thunderbird extension opens the reply in ~500 ms. Follow-up
 *    logged automatically (type Email, today's date, description =
 *    subject) for EVERY recipient.
 *
 * Fallback: if the Thunderbird extension does not answer (missing,
 * closed), the email goes via mailto: (new thread) and the modal says
 * so.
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
    /** null = unknown (search in progress or failed), otherwise the list */
    private threads: MailThread[] | null = null;
    /** Thunderbird id of the chosen thread; null = new thread */
    private selectedThreadId: number | null = null;
    /** Invalidates stale history answers */
    private historyRequestSeq = 0;

    constructor(app: App, vault: Vault, recipients: MailRecipient[], bridge: ThunderbirdBridge) {
        super(app);
        this.vault = vault;
        this.recipients = recipients;
        this.bridge = bridge;
    }

    async onOpen() {
        if (!this.recipients.length) { this.close(); return; }
        // Template variables come from the first recipient; in a group
        // send, {prenom}/{nom} stay those of the first contact
        const first = this.recipients[0];
        this.variables = await this.buildVariables(first);
        this.templates = await this.loadTemplates();

        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: t('sendMail.title') });

        if (this.recipients.length === 1) {
            new Setting(contentEl)
                .setName(t('sendMail.recipient'))
                .setDesc(`${first.name} <${first.email}>`);
        } else {
            const names = this.recipients.map((r) => r.name).join(', ');
            new Setting(contentEl)
                .setName(t('sendMail.recipientsCount', { count: this.recipients.length }))
                .setDesc(names);
        }

        // Template choice (or blank)
        const templateSetting = new Setting(contentEl).setName('Template');
        const select = templateSetting.controlEl.createEl('select');
        this.templateSelect = select;
        const emptyOption = select.createEl('option');
        emptyOption.value = '';
        emptyOption.textContent = t('sendMail.blankTemplate');
        for (const tpl of this.templates) {
            const option = select.createEl('option');
            option.value = this.templates.indexOf(tpl).toString();
            option.textContent = tpl.name;
        }
        select.value = this.templates.length ? '0' : '';
        select.onchange = () => this.applySelectedTemplate();

        this.subjectInput = new TextComponent(contentEl);
        this.subjectInput.setPlaceholder(t('sendMail.subjectPlaceholder'));
        const subjectSetting = new Setting(contentEl).setName(t('sendMail.subject'));
        subjectSetting.controlEl.appendChild(this.subjectInput.inputEl);

        this.bodyInput = new TextAreaComponent(contentEl);
        this.bodyInput.setPlaceholder(t('sendMail.bodyPlaceholder'));
        this.bodyInput.inputEl.rows = 10;
        const bodySetting = new Setting(contentEl).setName(t('sendMail.body'));
        bodySetting.controlEl.appendChild(this.bodyInput.inputEl);
        this.bodyInput.inputEl.addClass('crm-wide-textarea');

        const logSetting = new Setting(contentEl)
            .setName(t('sendMail.logFollowUp.name'))
            .setDesc(t('sendMail.logFollowUp.desc'));
        this.logToggle = new ToggleComponent(logSetting.controlEl);
        this.logToggle.setValue(true);

        // Pre-fill with the first template (selected by default)
        if (this.templates.length) {
            this.applySelectedTemplate();
        }

        // Step 1 (two phases): which thread are we replying to? Only for
        // a single recipient — in a group send, a new thread is mandatory
        this.threadsContainer = contentEl.createDiv();
        if (this.recipients.length === 1) {
            this.setThreadsLoading();
            this.loadHistory(first.email);
        } else {
            this.renderGroupSendNotice();
        }

        const footer = new Setting(contentEl);
        footer.addButton((button) => {
            button.setButtonText(t('common.cancel')).onClick(() => this.close());
        });
        footer.addButton((button) => {
            button
                .setButtonText(t('sendMail.send'))
                .setCta()
                .onClick(async () => { await this.send(); });
        });
    }

    private setThreadsLoading(): void {
        this.threadsContainer?.empty();
        this.threadsContainer?.createEl('p', {
            text: t('sendMail.searchingHistory'),
            cls: 'mail-threads-status'
        });
    }

    /** Group send: new thread, no thread choice possible. */
    private renderGroupSendNotice(): void {
        this.threads = [];
        this.selectedThreadId = null;
        this.threadsContainer?.empty();
        this.threadsContainer?.createEl('p', {
            text: t('sendMail.groupNotice'),
            cls: 'mail-threads-status'
        });
    }

    /** History via the bridge; null when the extension does not answer. */
    private async loadHistory(email: string): Promise<void> {
        const seq = ++this.historyRequestSeq;
        const threads = await this.bridge.requestHistory(email);
        if (seq !== this.historyRequestSeq) { return; }
        if (!this.threadsContainer || !this.threadsContainer.isConnected) { return; }
        this.threads = threads;
        this.renderThreads();
    }

    /** "Reply to:" section — offered threads or mailto warning. */
    private renderThreads(): void {
        if (!this.threadsContainer) { return; }
        this.threadsContainer.empty();

        if (this.threads === null) {
            this.threadsContainer.createEl('p', {
                text: t('sendMail.bridgeMissing'),
                cls: 'mail-threads-warning'
            });
            this.selectedThreadId = null;
            return;
        }

        const title = this.threadsContainer.createEl('p', { text: t('sendMail.replyTo') });
        title.classList.add('mail-threads-title');

        if (!this.threads.length) {
            this.threadsContainer.createEl('p', {
                text: t('sendMail.noPreviousMail'),
                cls: 'mail-threads-status'
            });
            this.selectedThreadId = null;
            return;
        }

        this.addThreadOption(this.threadsContainer, null, t('sendMail.newThread'), false);
        for (const thread of this.threads) {
            const date = thread.date ? new Date(thread.date) : null;
            const dateLabel = date
                ? date.toLocaleDateString((this.vault as any).settings?.numberLocale || undefined, { day: 'numeric', month: 'short' })
                : t('sendMail.noDate');
            const arrow = thread.direction === 'out' ? t('sendMail.sentArrow') : t('sendMail.receivedArrow');
            this.addThreadOption(
                this.threadsContainer,
                thread.id,
                `${arrow} — ${dateLabel} — ${thread.subject}`,
                this.threads.indexOf(thread) === 0
            );
        }
    }

    /** One (radio) option of the thread list. */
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
            // Thunderbird bridge missing: mailto fallback (new thread)
            const href = `mailto:${emails.map((e) => encodeURIComponent(e)).join(',')}` +
                `?subject=${encodeURIComponent(subject)}` +
                `&body=${encodeURIComponent(body)}`;
            window.open(href);
            new Notice(t('sendMail.sentViaMailto'));
        } else {
            this.bridge.enqueue({
                to,
                subject,
                body,
                messageId: this.selectedThreadId ?? undefined
            });
            // The compose title contains the subject: the chosen
            // thread's for a reply, ours for a new message
            const needle = this.selectedThreadId != null
                ? (this.threads?.find((t) => t.id === this.selectedThreadId)?.subject ?? subject)
                : subject;
            this.raiseThunderbirdCompose(needle);
            new Notice(
                this.selectedThreadId != null
                    ? t('sendMail.replyQueued')
                    : (emails.length > 1
                        ? t('sendMail.queuedMany', { count: emails.length })
                        : t('sendMail.queuedOne'))
            );
        }

        if (this.logToggle.getValue()) {
            for (const recipient of this.recipients) {
                try {
                    await this.logSuivi(recipient.fiche, subject);
                } catch (err) {
                    console.error('SendMailModal: follow-up logging failed', err);
                    new Notice(t('sendMail.logFailed'));
                }
            }
        }
        this.close();
    }

    /**
     * Bring the new Thunderbird compose window to the foreground,
     * WITHOUT a decoy window.
     *
     * Windows only grants the foreground to the process that holds it
     * (Obsidian, where the click originates) — and to any process THAT
     * process spawns. The PowerShell script spawned here therefore
     * inherits the right to give the foreground to any window: it
     * looks for the Thunderbird window whose title contains the email
     * subject and brings it forward (compose window born on the active
     * desktop — no virtual desktop switch).
     */
    private raiseThunderbirdCompose(needle: string): void {
        try {
            const { exec } = require('child_process');
            // Needle as UTF-8 base64: accents and quotes in the subject
            // go through without any PowerShell escaping trouble
            const needleBase64 = btoa(
                unescape(encodeURIComponent(needle || ''))
            );
            const script = buildFocusComposeScript(needleBase64);
            const encoded = this.encodePowerShellCommand(script);
            exec(
                `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
                { windowsHide: true },
                (err: any) => {
                    // exit 1 = Thunderbird closed, exit 2 = window not
                    // found in time: known situations, not errors
                    if (err && err.code !== 1 && err.code !== 2) {
                        console.error('SendMailModal: Thunderbird focus script failed', err);
                    }
                }
            );
        } catch (err) {
            console.error('SendMailModal: could not launch the focus script', err);
        }
    }

    /** PowerShell -EncodedCommand: base64 of the script as UTF-16LE. */
    private encodePowerShellCommand(script: string): string {
        let bin = '';
        for (let i = 0; i < script.length; i++) {
            const code = script.charCodeAt(i);
            bin += String.fromCharCode(code & 0xff, (code >> 8) & 0xff);
        }
        return btoa(bin);
    }

    /** Email entry (today's date, description = subject) in the recipient's follow-up journal. */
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

    /** Template variables, read from the recipient. */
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

    /** Re-apply the chosen template with the current variables. */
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

    /** TemplateMail notes: subject as a property, body = the md content. */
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
            console.error('SendMailModal: could not load the templates', err);
            return [];
        }
    }

    /** Content of the template's markdown file, without the frontmatter. */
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
            console.error('SendMailModal: could not read the template body', err);
            return '';
        }
    }
}
