import { App, SuggestModal } from 'obsidian';

/**
 * Modal to select multiple items from a list with fuzzy search
 * Uses Ctrl+Space to select/deselect the highlighted item, Enter to
 * confirm selection. Follows the mechanics proven in
 * MultiFileSearchModal (keydown sur l'input + .is-selected), le
 * hack historique (Espace + réécriture de la valeur de l'input)
 * ne fonctionnait plus dans les versions récentes d'Obsidian.
 */
export class MultiSelectFromListModal<T> extends SuggestModal<T> {
    private items: T[];
    private selectedItems: Set<T>;
    private onChoose: (items: T[]) => void;
    private displayFunc: (item: T) => string;
    private hint: string;
    private counterEl: HTMLElement | null = null;
    private boundOnKeyDown: (evt: KeyboardEvent) => void;

    constructor(
        app: App,
        items: T[],
        onChoose: (items: T[]) => void,
        displayFunc: (item: T) => string,
        hint?: string
    ) {
        super(app);
        this.items = items;
        this.selectedItems = new Set<T>();
        this.onChoose = onChoose;
        this.displayFunc = displayFunc;
        this.hint = hint || "Select items (Ctrl+Space to toggle, Enter to confirm)";
        this.boundOnKeyDown = (evt: KeyboardEvent) => this.onKeyDown(evt);
    }

    onOpen() {
        super.onOpen();

        // Create a div to display the hint
        const hintEl = this.containerEl.createDiv("fuzzy-hint");
        hintEl.textContent = this.hint;

        // Add selection counter
        this.counterEl = this.containerEl.createDiv("crm-selection-counter");
        this.updateCounter();

        // Add these divs before the suggestions list
        const inputContainer = this.containerEl.querySelector(".prompt");
        if (inputContainer) {
            inputContainer.prepend(this.counterEl);
            inputContainer.prepend(hintEl);
        }

        this.inputEl?.addEventListener('keydown', this.boundOnKeyDown);
    }

    onClose() {
        this.inputEl?.removeEventListener('keydown', this.boundOnKeyDown);
        super.onClose();

        // Call onChoose with selected items
        const selectedArray = Array.from(this.selectedItems);
        this.onChoose(selectedArray);
    }

    private onKeyDown(evt: KeyboardEvent): void {
        // Ctrl+Space : cocher/décocher l'élément surligné sans fermer
        if (evt.code === 'Space' && evt.ctrlKey) {
            evt.preventDefault();
            evt.stopPropagation();
            const activeItem = this.getActiveSuggestion();
            if (activeItem !== null) {
                this.toggleSelection(activeItem);
                this.updateCounter();
                this.renderAllSuggestions();
            }
        }
    }

    /** Item correspondant à la suggestion surlignée (.is-selected). */
    private getActiveSuggestion(): T | null {
        const activeEl = this.resultContainerEl?.querySelector('.suggestion-item.is-selected');
        if (!activeEl) { return null; }
        const index = Array.from(this.resultContainerEl?.children ?? []).indexOf(activeEl);
        const suggestions = this.getSuggestions(this.inputEl?.value ?? '');
        return suggestions[index] ?? null;
    }

    getSuggestions(query: string): T[] {
        const lowerQuery = query.toLowerCase();

        if (!query) {
            return this.items;
        }

        return this.items.filter(item => {
            const displayText = this.displayFunc(item).toLowerCase();
            return displayText.includes(lowerQuery);
        });
    }

    renderSuggestion(item: T, el: HTMLElement): void {
        const isSelected = this.selectedItems.has(item);

        // Create container for checkbox and text
        const container = el.createDiv({ cls: 'multi-select-suggestion crm-multi-select-suggestion' });

        // Add checkbox indicator
        const checkbox = container.createDiv({ cls: 'multi-select-checkbox crm-multi-checkbox' });

        if (isSelected) {
            checkbox.addClass('crm-multi-checkbox-checked');
            checkbox.textContent = '✓';
        }

        // Add text
        const textEl = container.createDiv({ cls: 'multi-select-text' });
        textEl.textContent = this.displayFunc(item);

        if (isSelected) {
            textEl.addClass('crm-multi-text-selected');
        }
    }

    onChooseSuggestion(item: T, evt: MouseEvent | KeyboardEvent): void {
        // Enter key confirms selection
        if (evt instanceof KeyboardEvent && evt.key === 'Enter') {
            this.close();
        } else {
            // Click toggles selection
            this.toggleSelection(item);
            this.updateCounter();
            this.renderAllSuggestions();
        }
    }

    /** Re-render des suggestions affichées (cases à cocher à jour). */
    private renderAllSuggestions(): void {
        const suggestionItems = this.getSuggestions(this.inputEl?.value ?? '');
        Array.from(this.resultContainerEl?.children ?? []).forEach((el, idx) => {
            const item = suggestionItems[idx];
            if (item !== undefined) {
                (el as HTMLElement).textContent = '';
                this.renderSuggestion(item, el as HTMLElement);
            }
        });
    }

    private toggleSelection(item: T): void {
        if (this.selectedItems.has(item)) {
            this.selectedItems.delete(item);
        } else {
            this.selectedItems.add(item);
        }
    }

    private updateCounter(): void {
        if (!this.counterEl) { return; }
        const count = this.selectedItems.size;
        this.counterEl.textContent = count === 0
            ? 'No items selected'
            : `${count} item${count > 1 ? 's' : ''} selected`;
    }
}
