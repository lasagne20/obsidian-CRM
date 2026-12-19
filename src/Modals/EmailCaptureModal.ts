import { App, Modal, Notice, Setting, TextAreaComponent, ToggleComponent } from 'obsidian';
import { EmailThreadParser, EmailIngestionService, ParsedEmail, Vault } from 'markdown-crm';
import { ClassFileModals } from './Modals';
import { ObsidianApp } from '../App';
import { t } from '../i18n';

/**
 * Email capture modal:
 *   1. Paste the raw content of a thread (one or several emails, quotes
 *      included)
 *   2. "Analyze": the thread is split, addresses AND names are matched
 *      against the vault files (Personne / Commune / Institution — a
 *      Commercial's address or name is ignored for the target, that is
 *      "us"); manually picking a note always remains possible (auto
 *      matching fails when the name differs or the note has no email);
 *      no match -> creation offered WITH validation
 *   3. Preview (date, sender, description, checkboxes) then "Save":
 *      `suivie` entries merged, sorted, deduplicated and written in ONE
 *      pass
 */
export class EmailCaptureModal extends Modal {
    private emails: ParsedEmail[] = [];
    private targets: any[] = [];
    private selectedTarget: any = null;
    private includedFlags: boolean[] = [];
    private resultSection: HTMLElement | null = null;

    constructor(
        app: App,
        private vault: Vault,
        private settings: any,
        private obsidianApp: ObsidianApp
    ) {
        super(app);
    }

    onOpen(): void {
        this.render();
    }

    private render(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: t('emailCapture.title') });

        new Setting(contentEl)
            .setName(t('emailCapture.threadContent.name'))
            .setDesc(t('emailCapture.threadContent.desc'));

        const textArea = new TextAreaComponent(contentEl);
        textArea.inputEl.addClass('crm-wide-textarea', 'crm-tall-textarea');

        new Setting(contentEl)
            .addButton((button) => {
                button
                    .setButtonText(t('emailCapture.analyze'))
                    .setCta()
                    .onClick(async () => {
                        await this.analyze(textArea.inputEl.value);
                    });
            });

        this.resultSection = contentEl.createDiv();
    }

    private async analyze(raw: string): Promise<void> {
        this.emails = EmailThreadParser.parse(raw);
        this.targets = [];
        this.selectedTarget = null;
        const section = this.resultSection;
        if (!section) { return; }
        section.empty();

        if (this.emails.length === 0) {
            new Notice(t('emailCapture.noEmailDetected'));
            return;
        }

        // Automatic matching: addresses first, then names
        const service = new EmailIngestionService(this.vault as any);
        const addresses = new Set<string>();
        for (const email of this.emails) {
            if (email.fromEmail) { addresses.add(email.fromEmail); }
            for (const to of email.toEmails) { addresses.add(to); }
        }
        const targets = new Map<string, any[]>();
        for (const address of addresses) {
            const isOwn = await service.isOwnAddress(address);
            if (isOwn) {
                // A Commercial's address is us: the target is the other party
                continue;
            }
            const files = await service.findFilesByEmail(address);
            for (const file of files) {
                const key = file.getPath?.() ?? file.getName?.();
                if (!targets.has(key)) { targets.set(key, file); }
            }
        }
        // Name fallback: real threads often quote the author without an
        // address ("On 28/01/2026 at 07:49, école du Village wrote:")
        const names = new Set<string>();
        for (const email of this.emails) {
            if (email.fromName) { names.add(email.fromName); }
        }
        for (const name of names) {
            const isOwn = await service.isOwnName(name);
            if (isOwn) { continue; }
            const files = await service.findFilesByName(name);
            for (const file of files) {
                const key = file.getPath?.() ?? file.getName?.();
                if (!targets.has(key)) { targets.set(key, file); }
            }
        }
        this.targets = [...targets.values()];
        this.includedFlags = this.emails.map(() => true);

        this.renderAnalysis(section);
    }

    private renderAnalysis(section: HTMLElement): void {
        section.empty();

        new Setting(section).setName(
            this.emails.length === 1
                ? t('emailCapture.emailsDetectedOne')
                : t('emailCapture.emailsDetectedMany', { count: this.emails.length })
        );

        if (this.targets.length === 0) {
            this.offerPersonneCreation(section);
        }

        this.renderTargetSelector(section);
        this.renderEmailList(section);
        this.renderSaveButton(section);
    }

    /**
     * No address/name of the thread matches a note: offer creating a
     * Personne from the sender, WITH explicit validation. The manual
     * selector below stays the way out.
     */
    private offerPersonneCreation(section: HTMLElement): void {
        const sender = this.emails.find((e) => e.fromEmail) ?? this.emails[0];
        const name = sender?.fromName || sender?.fromEmail || t('emailCapture.newContact');
        const emailLabel = sender?.fromEmail ?? t('emailCapture.noAddress');

        new Setting(section)
            .setName(t('emailCapture.noMatch.name'))
            .setDesc(t('emailCapture.noMatch.desc', { name, email: emailLabel }))
            .addButton((button) => {
                button
                    .setButtonText(t('emailCapture.createPerson'))
                    .setCta()
                    .onClick(async () => {
                        try {
                            const personneClasse = (this.vault as any).getClasseFromName?.('Personne');
                            const createdFile = await (this.vault as any).createFile(
                                personneClasse ?? null,
                                name,
                                { properties: { email: sender?.fromEmail ?? '' } }
                            );
                            if (!createdFile?.file) {
                                new Notice(t('emailCapture.creationCancelled'));
                                return;
                            }
                            const classe = await (this.vault as any).getFromFile(createdFile.file as any);
                            if (!classe) {
                                new Notice(t('emailCapture.createdNotLoaded'));
                                return;
                            }
                            this.targets = [classe];
                            this.selectedTarget = classe;
                            this.renderAnalysis(section);
                        } catch (error) {
                            new Notice(t('emailCapture.createError', {
                                message: error instanceof Error ? error.message : String(error)
                            }));
                        }
                    });
            });
    }

    /**
     * Target: detected automatically (dropdown when several), and always
     * correctable through the manual selector.
     */
    private renderTargetSelector(container: HTMLElement): void {
        if (this.selectedTarget && !this.targets.includes(this.selectedTarget)) {
            this.targets = [this.selectedTarget, ...this.targets];
        }
        if (!this.selectedTarget && this.targets.length > 0) {
            this.selectedTarget = this.targets[0];
        }

        const setting = new Setting(container).setName(t('emailCapture.targetFile'));
        if (this.selectedTarget) {
            setting.setDesc(`${this.selectedTarget.getName()} (${this.selectedTarget.getClassName?.() ?? ''})`);
        } else {
            setting.setDesc(t('emailCapture.chooseTarget'));
        }

        if (this.targets.length > 1) {
            const dropdown = setting.controlEl.createEl('select');
            this.targets.forEach((target, index) => {
                const option = dropdown.createEl('option');
                option.value = String(index);
                option.textContent = `${target.getName()} (${target.getClassName?.() ?? ''})`;
            });
            dropdown.value = String(this.targets.indexOf(this.selectedTarget));
            dropdown.addEventListener('change', () => {
                this.selectedTarget = this.targets[Number(dropdown.value)];
            });
        }

        setting.addButton((button) => {
            button
                .setButtonText(t('emailCapture.pickNote'))
                .onClick(async () => {
                    await this.pickTargetManually();
                });
        });
    }

    /**
     * Manual note search (all follow-up classes): the universal fallback
     * when automatic matching fails.
     */
    private async pickTargetManually(): Promise<void> {
        const section = this.resultSection;
        if (!section) { return; }
        const modals = new ClassFileModals(
            this.app as any,
            this.vault as any,
            this.obsidianApp,
            async () => {}
        );
        await modals.openClassFileSuggester(
            ['Personne', 'Commune', 'Institution'],
            async (file: any) => {
                if (!file) { return; }
                const classe = await (this.vault as any).getFromFile(file);
                if (!classe) {
                    new Notice(t('emailCapture.selectedNotLoaded'));
                    return;
                }
                this.selectedTarget = classe;
                this.renderAnalysis(section);
            }
        );
    }

    private renderEmailList(section: HTMLElement): void {
        const listContainer = section.createDiv();
        this.emails.forEach((email, index) => {
            const setting = new Setting(listContainer)
                .setName(`${index + 1}. ${email.fromName ?? email.fromEmail ?? t('emailCapture.unknownAuthor')}`)
                .setDesc(`${email.date ?? t('sendMail.noDate')} — ${email.subject ?? t('emailCapture.noSubject')}\n${(email.body || '').slice(0, 140)}${(email.body || '').length > 140 ? '…' : ''}`);
            const toggle = new ToggleComponent(setting.controlEl);
            toggle.setValue(this.includedFlags[index]);
            toggle.onChange((value) => { this.includedFlags[index] = value; });
        });
    }

    private renderSaveButton(section: HTMLElement): void {
        new Setting(section).addButton((button) => {
            button
                .setButtonText(
                    this.selectedTarget
                        ? t('emailCapture.saveInto', { name: this.selectedTarget.getName() })
                        : t('emailCapture.save')
                )
                .setCta()
                .onClick(async () => {
                    await this.save();
                });
        });
    }

    private async save(): Promise<void> {
        if (!this.selectedTarget) {
            new Notice(t('emailCapture.chooseTargetNotice'));
            return;
        }
        const selected = this.emails.filter((_, index) => this.includedFlags[index]);
        if (selected.length === 0) {
            new Notice(t('emailCapture.noEmailSelected'));
            return;
        }
        const service = new EmailIngestionService(this.vault as any);
        const defaultCommercial = this.settings?.defaultByClass?.['Commercial'];
        const interlocuteur = defaultCommercial
            ? `[[${defaultCommercial}]]`
            : undefined;
        try {
            const result = await service.ingest(this.selectedTarget, selected, { interlocuteur });
            new Notice(result.added > 0
                ? (result.skipped > 0
                    ? (result.added === 1
                        ? t('emailCapture.entriesAddedWithSkippedOne', {
                            name: this.selectedTarget.getName(),
                            skipped: result.skipped
                        })
                        : t('emailCapture.entriesAddedWithSkippedMany', {
                            added: result.added,
                            name: this.selectedTarget.getName(),
                            skipped: result.skipped
                        }))
                    : (result.added === 1
                        ? t('emailCapture.entriesAddedOne', { name: this.selectedTarget.getName() })
                        : t('emailCapture.entriesAddedMany', {
                            added: result.added,
                            name: this.selectedTarget.getName()
                        })))
                : (result.skipped === 1
                    ? t('emailCapture.nothingAddedOne', { name: this.selectedTarget.getName() })
                    : t('emailCapture.nothingAddedMany', {
                        skipped: result.skipped,
                        name: this.selectedTarget.getName()
                    })));
            this.close();
        } catch (error) {
            new Notice(t('emailCapture.saveError', {
                message: error instanceof Error ? error.message : String(error)
            }));
        }
    }
}
