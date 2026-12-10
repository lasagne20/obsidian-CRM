import { App, Modal } from 'obsidian';

/**
 * Modal de saisie texte : Entrée valide, Échap/fermeture annule.
 * Renvoie la valeur saisie (chaîne, éventuellement vide) ou null si annulé.
 */
export class PromptModal extends Modal {
    private inputEl: HTMLInputElement | null = null;
    private resolved = false;

    constructor(
        app: App,
        private title: string,
        private initialValue: string,
        private onSubmit: (result: string | null) => void
    ) {
        super(app);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.createEl('h3', { text: this.title });

        this.inputEl = contentEl.createEl('input', { type: 'text' });
        this.inputEl.value = this.initialValue;
        this.inputEl.style.width = '100%';
        this.inputEl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.submit();
            }
        });

        const buttons = contentEl.createDiv();
        buttons.style.display = 'flex';
        buttons.style.justifyContent = 'flex-end';
        buttons.style.gap = '8px';
        buttons.style.marginTop = '12px';

        const cancelBtn = buttons.createEl('button', { text: 'Annuler' });
        cancelBtn.addEventListener('click', () => this.close());
        const okBtn = buttons.createEl('button', { text: 'OK', cls: 'mod-cta' });
        okBtn.addEventListener('click', () => this.submit());

        this.inputEl.focus();
        this.inputEl.select();
    }

    private submit(): void {
        this.resolved = true;
        const value = this.inputEl?.value ?? '';
        this.close();
        this.onSubmit(value);
    }

    onClose(): void {
        this.contentEl.empty();
        if (!this.resolved) {
            this.onSubmit(null);
        }
    }
}
