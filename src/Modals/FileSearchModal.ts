import { Classe, RangeDateProperty } from 'markdown-crm';
import { App, TFile, FuzzySuggestModal, FuzzyMatch, prepareFuzzySearch, setIcon } from 'obsidian';
import { t } from '../i18n';

/** Property chip displayed on a search result row */
export interface SearchChip {
    name: string;                                        // Property name
    icon?: string;                                       // Lucide icon
    color?: string;                                      // Explicit CSS color (overrides select option color)
    type?: string;                                       // 'date' | 'dateRange' -> French short format
    options?: Array<{ name: string; color?: string }>;   // SelectProperty options (color by value)
    derivedFrom?: string;                                // Derived property path (e.g. "animations.date"), resolved from frontmatter
    display?: 'dot' | 'value';                           // Select chips default to dot; 'value' forces the label
}

/** Search modal customization resolved from the class config `search` section */
export interface SearchModalConfig {
    properties?: SearchChip[];
    sort?: string;
    sortDirection?: 'asc' | 'desc';
    titleTemplate?: string;
}

/**
 * Map config color names to Obsidian theme variables so chips follow the
 * active theme instead of raw CSS colors. Obsidian defines --color-red
 * etc. as FULL COLORS (not RGB triplets): use them directly, with a
 * concrete fallback color. Unknown names fall back to the raw value.
 */
const OBSIDIAN_COLOR_MAP: Record<string, string> = {
    red: 'var(--color-red, rgb(185, 93, 93))',
    orange: 'var(--color-orange, rgb(231, 160, 55))',
    yellow: 'var(--color-yellow, rgb(244, 226, 141))',
    gold: 'var(--color-yellow, rgb(244, 226, 141))',
    green: 'var(--color-green, rgb(110, 160, 120))',
    cyan: 'var(--color-cyan, rgb(90, 190, 200))',
    blue: 'var(--color-blue, rgb(90, 150, 220))',
    purple: 'var(--color-purple, rgb(160, 120, 220))',
    pink: 'var(--color-pink, rgb(220, 120, 180))',
    gray: 'var(--text-muted)',
    grey: 'var(--text-muted)',
    black: 'var(--text-normal)'
};

/**
 * Modal to search and select a file in Obsidian
 */
export class FileSearchModal extends FuzzySuggestModal<TFile | string> {
    private onChoose: (file: TFile | string | null) => void;
    private classes: string[];
    private hint: string;
    public choosed: string | TFile | null = null;
    private optionalFilter?: (file: Classe) => boolean | Promise<boolean>;
    private dataItems: any[];
    private vault: any;
    private classIcons: Record<string, string>;
    private cachedItems: (TFile | string)[] | null = null;
    // List WITHOUT optionalFilter (global fallback from 3 characters on)
    private cachedUnfilteredItems: (TFile | string)[] | null = null;
    private isLoadingItems: boolean = false;

    /**
     * Localized "Create: " prefix used both to build and to recognize
     * the creation entries of the suggestion list.
     */
    private get createPrefix(): string {
        return t('modals.createPrefix');
    }

    // Cache for getItemText to avoid repeated normalization and metadata access
    private itemTextCache: WeakMap<TFile, string> = new WeakMap();
    private stringItemTextCache: Map<string, string> = new Map();
    // Index dataItems by name for O(1) lookup instead of O(n) find
    private dataItemsByName: Map<string, any> = new Map();
    // Search customization (chips, sort, title cleanup)
    private searchConfig?: SearchModalConfig;
    // Contextual creation (populate context: current): value pre-filled
    // in the search field when the modal opens
    private initialQuery?: string;
    // Property values per file for chips and sorting (built by preloadSearchValues)
    private searchValues: Map<TFile, Record<string, any>> = new Map();
    // Regex stripping the rename-template prefix from displayed titles
    private titleStripRegex: RegExp | null = null;

    constructor(
        app: App,
        vault: any,
        onChoose: (file: TFile | string | null) => void,
        classes: string[] = [],
        args: {
            hint?: string;
            optionalFilter?: (file: Classe) => boolean | Promise<boolean>;
            dataItems?: any[];
            classIcons?: Record<string, string>;
            searchConfig?: SearchModalConfig;
            initialQuery?: string;
        } = {}
    ) {
        super(app);
        this.onChoose = onChoose;
        this.classes = classes;
        this.hint = args.hint || "Search for a file or create a new one";
        this.optionalFilter = args.optionalFilter;
        this.dataItems = args.dataItems || [];
        this.vault = vault;
        this.classIcons = args.classIcons || {};
        this.searchConfig = args.searchConfig;
        this.initialQuery = args.initialQuery;
        this.titleStripRegex = this.buildTitleStripRegex(this.searchConfig?.titleTemplate);

        // Build index for fast dataItem lookup
        this.buildDataItemsIndex();
    }

    /**
     * Build the regex stripping the rename-template prefix from titles.
     * The part of titleTemplate BEFORE {current} is the generated prefix
     * (e.g. "{animations[0].date} - Action - "): placeholders become
     * non-greedy wildcards, literal parts are matched exactly.
     */
    private buildTitleStripRegex(titleTemplate?: string): RegExp | null {
        if (!titleTemplate) return null;
        const markerIndex = titleTemplate.indexOf('{current}');
        if (markerIndex <= 0) return null;
        const prefix = titleTemplate.slice(0, markerIndex);
        const literalParts = prefix.split(/\{[^}]*\}/);
        const pattern = '^' + literalParts
            .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*?');
        try {
            return new RegExp(pattern);
        } catch {
            return null;
        }
    }

    /**
     * Title displayed for a file: the basename stripped of the rename-template
     * prefix when it matches, the full basename otherwise.
     */
    private getDisplayTitle(basename: string): string {
        if (this.titleStripRegex) {
            const stripped = basename.replace(this.titleStripRegex, '');
            if (stripped) return stripped;
        }
        return basename;
    }
    
    /**
     * Build an index of dataItems by name for O(1) lookup
     */
    private buildDataItemsIndex(): void {
        this.dataItemsByName.clear();
        for (const dataItem of this.dataItems) {
            const name = dataItem.nom || dataItem.name;
            if (name) {
                this.dataItemsByName.set(name, dataItem);
            }
        }
    }

    onOpen() {
        super.onOpen();

        // Create a div to display the hint
        const hintEl = this.containerEl.createDiv("fuzzy-hint");
        hintEl.textContent = this.hint;

        // Add this div before the suggestions list
        const inputContainer = this.containerEl.querySelector(".prompt");
        if (inputContainer) {
            inputContainer.prepend(hintEl);
        }

        // Contextual creation (populate context: current): pre-fill the
        // search field with the current note's name and trigger the
        // suggestion rendering, so the note sits at the top of the list.
        // Enter confirms it, typing replaces it.
        if (this.initialQuery && this.inputEl) {
            this.inputEl.value = this.initialQuery;
            try {
                (this.inputEl as any).trigger?.('input');
            } catch {
                // Noop
            }
            try {
                this.inputEl.dispatchEvent(new Event('input'));
            } catch {
                // Noop
            }
        }

        // Preload items asynchronously if we have an optional filter
        if (this.optionalFilter) {
            this.preloadItems();
        }

        // Preload property values for chips and sorting
        if (this.searchConfig) {
            this.preloadSearchValues();
        }
    }

    /**
     * Preload the property values used by chips and sorting for every
     * class-filtered file.
     *
     * Fast path: values are read straight from Obsidian's metadata cache
     * (frontmatter), including derived dates (resolved from the source
     * array, e.g. animations.date) - NO Classe instantiation, so no
     * onCreate side effects and an instant open even on large classes.
     *
     * Slow path (only for values the frontmatter cannot provide, like
     * formulas): instantiate the Classe WITHOUT onCreate (createClasse
     * with onCreate = false) and read through the property, then drop
     * the temporary cache entry to preserve the vault's onCreate semantics.
     */
    async preloadSearchValues(): Promise<void> {
        if (!this.searchConfig) return;
        // Already preloaded (showClassFileSuggester awaits before opening)
        if (this.searchValues.size > 0) return;
        const chips = this.searchConfig.properties || [];
        const chipNames = chips.map(chip => chip.name);
        const propNames = [...new Set([...chipNames, ...(this.searchConfig.sort ? [this.searchConfig.sort] : [])])];
        if (propNames.length === 0) return;

        // Chip values for ALL files (GLOBAL list when the picker has a
        // filter): the 3+ character fallback shows notes outside the
        // filter — same chips and same secondary search text as the
        // filtered list
        const sourceItems = this.cachedUnfilteredItems ?? this.cachedItems;
        const files = (sourceItems ?? this.getItems()).filter((item): item is TFile => typeof item !== 'string');
        const values = new Map<TFile, Record<string, any>>();
        const chipsByName = new Map(chips.map(chip => [chip.name, chip]));

        for (const file of files) {
            const record: Record<string, any> = {};

            // Fast path: Obsidian's metadata cache only
            const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
            const missing: string[] = [];
            for (const propName of propNames) {
                let value = frontmatter?.[propName];
                if (value === null || value === undefined || value === '') {
                    const derivedFrom = chipsByName.get(propName)?.derivedFrom;
                    if (derivedFrom) {
                        value = this.resolveDerivedFromFrontmatter(frontmatter, derivedFrom);
                    }
                }
                if (value === null || value === undefined || value === '') {
                    missing.push(propName);
                } else {
                    record[propName] = value;
                }
            }

            // Slow path: computed values only (formulas, complex derived)
            if (missing.length > 0) {
                try {
                    const iFile = {
                        path: file.path,
                        basename: file.basename,
                        extension: file.extension,
                        name: file.name
                    };
                    const vaultFiles: Record<string, any> | undefined = this.vault.files;
                    const wasCached = vaultFiles?.[file.path] !== undefined;
                    const classe = typeof this.vault.createClasse === 'function'
                        ? await this.vault.createClasse(iFile, false)
                        : await this.vault.getFromFile(iFile);
                    if (classe) {
                        for (const propName of missing) {
                            try {
                                const property = classe.getProperty?.(propName);
                                record[propName] = property
                                    ? await property.read(classe)
                                    : await classe.getPropertyValue(propName);
                            } catch {
                                // Value stays undefined; chips skip it, sort puts it last
                            }
                        }
                    }
                    // Drop the temporary cache entry so a later getFromFile
                    // still runs onCreate for this file
                    if (!wasCached && vaultFiles && vaultFiles[file.path] === classe) {
                        delete vaultFiles[file.path];
                    }
                } catch (error) {
                    console.warn(`Error loading search values for ${file.path}:`, error);
                }
            }

            values.set(file, record);
        }

        this.searchValues = values;

        // The first render may have happened BEFORE the preloading
        // (open/preload race): getItemText then cached texts WITHOUT the
        // chip values. Invalidate that cache so the fuzzy search really
        // uses "Name + organization + role", then re-render.
        this.clearItemTextCache();

        // If the modal is already open, refresh the displayed suggestions.
        // Obsidian's HTMLElement.trigger works in the plugin runtime;
        // dispatchEvent is the standard fallback.
        if (this.inputEl) {
            try {
                (this.inputEl as any).trigger?.('input');
            } catch {
                // Noop
            }
            try {
                this.inputEl.dispatchEvent(new Event('input'));
            } catch {
                // Noop
            }
        }
    }
    
    async preloadItems(): Promise<void> {
        if (this.isLoadingItems || this.cachedItems) return;
        
        this.isLoadingItems = true;
        
        try {
            const items = await this.getItemsAsync();
            this.cachedItems = items;
            // Global fallback: list without the filter ($entry conditions,
            // directLink...) preloaded in parallel — from 3 typed
            // characters on, the search extends to all notes of the classes
            this.cachedUnfilteredItems = this.optionalFilter
                ? await this.getItemsAsync(false)
                : null;
            // Clear cache when items change
            this.clearItemTextCache();
            // If the modal is already open, the displayed suggestions
            // come from the UNfiltered synchronous pass: refresh them
            // as soon as the filtered list is ready
            if (this.inputEl) {
                try {
                    (this.inputEl as any).trigger?.('input');
                } catch {
                    // Noop
                }
                try {
                    this.inputEl.dispatchEvent(new Event('input'));
                } catch {
                    // Noop
                }
            }
        } catch (error) {
            console.error("❌ Error preloading items:", error);
        } finally {
            this.isLoadingItems = false;
        }
    }
    
    /**
     * Clear the item text cache
     */
    private clearItemTextCache(): void {
        this.stringItemTextCache.clear();
        // WeakMap doesn't have clear(), but it will be garbage collected automatically
        this.itemTextCache = new WeakMap();
    }
    
    async getItemsAsync(applyOptionalFilter: boolean = true): Promise<(TFile | string)[]> {
        const items: (TFile | string)[] = [];
        
        // Get existing files first
        let files = this.app.vault.getMarkdownFiles();
        
        // Filter by class if specified
        if (this.classes.length > 0) {
            files = files.filter(file => {
                const cache = this.app.metadataCache.getFileCache(file);
                // Check main property and all aliases
                const settings = this.vault.app.getSettings() || {};
                const classePropertyName = settings.classePropertyName || 'Classe';
                const classePropertyAliases = settings.classePropertyAliases || ['Classe'];
                
                let className = cache?.frontmatter?.[classePropertyName];
                if (!className) {
                    for (const alias of classePropertyAliases) {
                        className = cache?.frontmatter?.[alias];
                        if (className) break;
                    }
                }
                return this.classes.includes(className);
            });
        }
        
        // Apply optional filter if present - convert TFile to Classe first
        if (applyOptionalFilter && this.optionalFilter) {
            const filteredFiles: TFile[] = [];

            for (const file of files) {
                try {
                    // Convert TFile to IFile
                    const iFile = {
                        path: file.path,
                        basename: file.basename,
                        extension: file.extension,
                        name: file.name
                    };

                    // Get Classe instance from vault
                    const classe = await this.vault.getFromFile(iFile);
                    // Apply filter (async: the library's conditions
                    // return a Promise — without the await it was always
                    // truthy and let every file through)
                    if (classe && await this.optionalFilter(classe)) {
                        filteredFiles.push(file);
                    }
                } catch (error) {
                    console.warn(`Error filtering file ${file.path}:`, error);
                }
            }

            files = filteredFiles;
        }
        
        // Add existing files to items
        items.push(...files);
        
        // If there are data items, add them with "Create:" prefix
        // For classes with data, ONLY allow creation from data
        if (this.dataItems && this.dataItems.length > 0) {
            // Dedup "Create:" suggestions against ALL vault files, not
            // the filtered list: an existing fiche excluded by the
            // class/optional filter must not resurface as a creation
            // suggestion — creating it produces a same-name duplicate
            // fiche (ambiguous wikilinks, doubles in every picker).
            const existingNames = new Set(
                this.app.vault.getMarkdownFiles().map(f => f.name)
            );
            
            for (const dataItem of this.dataItems) {
                const itemName = dataItem.nom || dataItem.name || dataItem.title || 'Unknown';
                // Only add if file doesn't already exist
                if (!existingNames.has(itemName+".md")) {
                    items.push(`${this.createPrefix}${itemName}`);
                }
            }
        }

        return items;
    }

    getItems(): (TFile | string)[] {
        // 3+ characters typed: GLOBAL search — the conditions filter
        // ($entry, directLink...) is set aside to find a person who is
        // not in the expected organization; below 3 characters, the
        // filtered list applies (normal behavior)
        const typedQuery = (this.inputEl?.value ?? '').trim();
        if (typedQuery.length >= 3 && this.cachedUnfilteredItems) {
            const items = [...this.cachedUnfilteredItems];
            this.addCreateOption(items);
            return items;
        }

        // If we have cached items from async loading, use them
        if (this.cachedItems) {
            const items = [...this.cachedItems];
            // Add dynamic Create option based on input
            this.addCreateOption(items);
            return items;
        }
        
        // Otherwise, do synchronous loading (without optionalFilter)
        const items: (TFile | string)[] = [];
        
        // Get existing files first
        let files = this.app.vault.getMarkdownFiles();
        
        // Filter by class if specified
        if (this.classes.length > 0) {
            files = files.filter(file => {
                const cache = this.app.metadataCache.getFileCache(file);
                // Check main property and all aliases
                const settings = this.vault.app.getSettings() || {};
                const classePropertyName = settings.classePropertyName || 'Classe';
                const classePropertyAliases = settings.classePropertyAliases || ['Classe'];
                
                let className = cache?.frontmatter?.[classePropertyName];
                if (!className) {
                    for (const alias of classePropertyAliases) {
                        className = cache?.frontmatter?.[alias];
                        if (className) break;
                    }
                }
                return this.classes.includes(className);
            });
        }
        
        // Add existing files to items
        items.push(...files);
        
        // If there are data items, add them with "Create:" prefix
        // For classes with data, ONLY allow creation from data
        if (this.dataItems && this.dataItems.length > 0) {
            // Dedup "Create:" suggestions against ALL vault files, not
            // the filtered list: an existing fiche excluded by the
            // class/optional filter must not resurface as a creation
            // suggestion — creating it produces a same-name duplicate
            // fiche (ambiguous wikilinks, doubles in every picker).
            const existingNames = new Set(
                this.app.vault.getMarkdownFiles().map(f => f.name)
            );
            
            for (const dataItem of this.dataItems) {
                const itemName = dataItem.nom || dataItem.name || dataItem.title || 'Unknown';
                // Only add if file doesn't already exist
                if (!existingNames.has(itemName+".md")) {
                    items.push(`${this.createPrefix}${itemName}`);
                }
            }
        }
        
        // Add dynamic Create option based on input
        this.addCreateOption(items);

        return items;
    }
    
    /**
     * Add dynamic "Create: XXX" option based on current input value
     * Only adds if no dataItems or if dataItems don't cover all classes
     */
    private addCreateOption(items: (TFile | string)[]): void {
        // Get current input value (if modal is open)
        const inputValue = this.inputEl?.value?.trim();
        if (!inputValue) {
            return;
        }
        
        // Check if we should show generic create option
        const shouldShowGenericCreate = !this.dataItems || this.dataItems.length === 0 || 
            (this.classes.length > 0 && !this.allClassesCoveredByDataItems());
        
        if (shouldShowGenericCreate) {
            // Don't offer to create when the typed value exactly matches an
            // existing file: the "Create: X" option is pinned above the
            // suggestion list and Enter would create a duplicate instead of
            // selecting the file. This also applies to the contextual
            // pre-filled prompt (populate context: current), whose field
            // already contains an existing file's name.
            if (!this.hasExactFileMatch(items, inputValue)) {
                const createOption = `${this.createPrefix}${inputValue}`;
                // Add at the beginning so it appears first in suggestions
                items.unshift(createOption);
            }
        }
    }

    /**
     * Whether an existing file's name exactly matches the typed value,
     * case- and accent-insensitive. Compares the real file name (basename),
     * not the display title (which may have a rename-template prefix
     * stripped): the contextual pre-fill (populate context: current)
     * types the real name, so both sides always compare like for like.
     */
    private hasExactFileMatch(items: (TFile | string)[], inputValue: string): boolean {
        const needle = this.normalizeText(inputValue).toLowerCase().trim();
        if (!needle) {
            return false;
        }
        return items.some(item => {
            if (typeof item === 'string') {
                return false;
            }
            return this.normalizeText(item.basename).toLowerCase() === needle;
        });
    }
    
    /**
     * Check whether all the specified classes are covered by the dataItems
     */
    private allClassesCoveredByDataItems(): boolean {
        if (!this.classes.length || !this.dataItems || !this.dataItems.length) {
            return false;
        }

        // Get the unique classes present in the dataItems
        const dataItemClasses = new Set(
            this.dataItems
                .map(item => item._className)
                .filter(className => className) // Remove undefined/null
        );

        // Check whether all specified classes are in the dataItems
        return this.classes.every(classe => dataItemClasses.has(classe));
    }

    // Normalize text to remove accents and diacritics for accent-insensitive search
    private normalizeText(text: string): string {
        return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    
    /**
     * Get suggestions for a query using Obsidian's native fuzzy matching
     * This delegates to the parent FuzzySuggestModal which uses getItemText()
     * Normalizes the query to handle accents in search
     */
    getSuggestions(query: string): FuzzyMatch<TFile | string>[] {
        // Normalize query to remove accents for matching
        const normalized = this.normalizeText(query);
        const words = normalized.split(/\s+/).filter(word => word.length > 0);

        let suggestions: FuzzyMatch<TFile | string>[];
        if (words.length > 1) {
            // Multi-word search: every word must match (AND), order
            // free — "vizille fix" finds "Sebastien Fix" of the Vizille
            // school even if "fix" comes before "vizille" in the text
            // (name + chips). Score = sum of the word scores.
            const matchers = words.map(word => prepareFuzzySearch(word));
            const results: FuzzyMatch<TFile | string>[] = [];
            for (const item of this.getItems()) {
                const text = this.getItemText(item);
                let totalScore = 0;
                let allMatched = true;
                for (const matcher of matchers) {
                    const result = matcher(text);
                    if (!result) {
                        allMatched = false;
                        break;
                    }
                    totalScore += result.score;
                }
                if (allMatched) {
                    results.push({ item, match: { score: totalScore, matches: [] } });
                }
            }
            results.sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0));
            suggestions = results;
        } else {
            suggestions = super.getSuggestions(normalized);
        }

        // While typing, RELEVANCE wins: the fuzzy score is the primary
        // order and the configured sort (e.g. date) breaks ties between
        // equally scoring results. With an empty query the configured
        // sort applies alone (most recent on top). "Create:" entries
        // always stay pinned on top.
        if (this.searchConfig?.sort && this.searchValues) {
            const sortProperty = this.searchConfig.sort;
            const descending = this.searchConfig.sortDirection === 'desc';
            const hasQuery = words.length > 0;
            const valueOf = (item: TFile | string): string | null => {
                if (typeof item === 'string') return null;
                return this.searchValues.get(item)?.[sortProperty] ?? null;
            };

            const stringSuggestions = suggestions.filter(s => typeof s.item === 'string');
            const fileSuggestions = suggestions.filter(s => typeof s.item !== 'string');

            fileSuggestions.sort((a, b) => {
                if (hasQuery) {
                    const scoreDiff = (b.match?.score ?? 0) - (a.match?.score ?? 0);
                    if (scoreDiff !== 0) return scoreDiff;
                }
                const va = valueOf(a.item);
                const vb = valueOf(b.item);
                // Missing values always last, in both directions
                if (va === null && vb === null) return 0;
                if (va === null) return 1;
                if (vb === null) return -1;
                const comparison = String(va).localeCompare(String(vb));
                return descending ? -comparison : comparison;
            });

            return [...stringSuggestions, ...fileSuggestions];
        }

        return suggestions;
    }

    renderSuggestion(item: FuzzyMatch<TFile | string>, el: HTMLElement): void {
        const content = el.createDiv({ cls: "suggestion-content" });

        // Class icon on the left, always visible for class items
        let className = '';
        let iconName = '';
        let displayText = '';

        if (typeof item.item === "string") {
            // For "Create: XXX" items
            if (item.item.startsWith(this.createPrefix) && this.dataItems && this.dataItems.length > 0) {
                const itemName = item.item.substring(this.createPrefix.length);
                // Use index for O(1) lookup instead of O(n) find
                const dataItem = this.dataItemsByName.get(itemName);

                if (dataItem) {
                    className = dataItem._className || '';
                    const title = itemName;
                    displayText = `${this.createPrefix}${title}`;

                    if (className) {
                        iconName = this.classIcons[className] || 'folder';
                    }
                } else {
                    displayText = item.item;
                }
            } else {
                displayText = item.item;
                iconName = 'file-plus';
            }
        } else {
            // For TFile items: strip the rename-template prefix from the title
            displayText = this.getDisplayTitle(item.item.basename);

            // Class icon is always visible; for a single class no metadata read is needed
            if (this.classes.length === 1) {
                className = this.classes[0];
                iconName = this.classIcons[className] || 'folder';
            } else {
                const cache = this.app.metadataCache.getFileCache(item.item);
                const settings = this.vault?.app?.getSettings() || {};
                const classePropertyName = settings.classePropertyName || 'Classe';
                const classePropertyAliases = settings.classePropertyAliases || ['Classe'];

                className = cache?.frontmatter?.[classePropertyName];
                if (!className) {
                    for (const alias of classePropertyAliases) {
                        className = cache?.frontmatter?.[alias];
                        if (className) break;
                    }
                }

                if (className) {
                    iconName = this.classIcons[className] || 'folder';
                }
            }
        }

        // Class icon on the left of the line
        if (iconName) {
            const classIconEl = content.createSpan({ cls: "suggestion-class-icon" });
            setIcon(classIconEl, iconName);
        }

        // Add the main text (bold) : ALIGNED LEFT, right after the icon.
        // The title takes the remaining space (flex: 1), pushing the
        // chips and class label to the right.
        const textEl = content.createSpan({ cls: "suggestion-title" });
        textEl.textContent = displayText;

        // Property chips (institution, poste, date, state dot...) AFTER
        // the title : right side, never shifting the name column
        if (typeof item.item !== 'string') {
            this.renderChips(item.item, content);
        }

        // Add class info on the right for multi-class searches
        if (className && this.classes.length > 1) {
            const classContainer = content.createSpan({ cls: "suggestion-class-container" });

            const classNameEl = classContainer.createSpan({ cls: "suggestion-class-name" });
            classNameEl.textContent = className;
        }
    }

    /**
     * Render the configured property columns for a file:
     * - chips with a select options list (state) render as a COLOR DOT only,
     *   the label is available in the tooltip;
     * - other chips (date) render as icon + value, theme-mapped color.
     */
    private renderChips(file: TFile, content: HTMLElement): void {
        const chips = this.searchConfig?.properties;
        if (!chips || chips.length === 0) return;

        // The container is ALWAYS created (even without values): the
        // chips column keeps a fixed width, the title starts aligned on
        // every row, whether 0, 1 or 2 chips are rendered
        const chipsEl = content.createDiv({ cls: "suggestion-chips" });
        const values = this.searchValues.get(file);
        if (!values) return;

        for (const chip of chips) {
            const raw = values[chip.name];
            if (raw === null || raw === undefined || raw === '') {
                // Empty slot with the same width: this chip's column
                // stays aligned across all rows of the modal
                chipsEl.createSpan({ cls: "suggestion-chip suggestion-chip-empty" });
                continue;
            }

            // Color: explicit override, otherwise the select option color.
            // Names are mapped to Obsidian theme variables when known.
            // Set as a custom property: CSS consumes it via var(--chip-color).
            let color = chip.color;
            if (!color && chip.options) {
                const option = chip.options.find(opt => opt.name === String(raw));
                if (option?.color) {
                    color = option.color;
                }
            }
            const resolvedColor = color ? (OBSIDIAN_COLOR_MAP[color.toLowerCase()] ?? color) : undefined;

            // Select chips default to a color dot (label in tooltip);
            // display: 'value' forces the label, display: 'dot' forces the dot
            const isDot = chip.display === 'dot'
                || (chip.display !== 'value' && chip.options && chip.options.length > 0);
            if (isDot) {
                const dotEl = chipsEl.createSpan({ cls: "suggestion-chip-dot" });
                dotEl.title = this.formatChipValue(raw, chip.type);
                if (resolvedColor) {
                    dotEl.style.setProperty('--chip-color', resolvedColor);
                }
                continue;
            }

            const chipEl = chipsEl.createSpan({ cls: "suggestion-chip" });
            if (resolvedColor) {
                chipEl.style.setProperty('--chip-color', resolvedColor);
            }

            if (chip.icon) {
                const iconEl = chipEl.createSpan({ cls: "suggestion-chip-icon" });
                setIcon(iconEl, chip.icon);
            }

            const valueEl = chipEl.createSpan({ cls: "suggestion-chip-value" });
            valueEl.textContent = this.formatChipValue(raw, chip.type);
        }
    }

    /**
     * Format a chip value: dates in short French, ranges compact ("14 → 16 nov. 2026")
     */
    private formatChipValue(raw: any, type?: string): string {
        const text = String(raw);
        if (type === 'date' || type === 'dateRange') {
            if (text.includes(' to ')) {
                const [start, end] = text.split(' to ');
                return this.formatShortDateRange(start, end);
            }
            return this.formatShortDate(text);
        }
        return text;
    }

    private formatShortDate(value: string): string {
        const date = new Date(value);
        if (isNaN(date.getTime())) return value;
        return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    /**
     * Resolve a derivedFrom path (e.g. "animations.date") directly from the
     * frontmatter: collect the sub-property values across the array entries
     * and compute the min/max date range - the same output as
     * RangeDateProperty.read(), without instantiating a Classe.
     */
    private resolveDerivedFromFrontmatter(frontmatter: any, derivedFrom: string): any {
        const pathParts = derivedFrom.split('.');
        if (pathParts.length < 2) return undefined;
        const [arrayProp, subProp] = pathParts;
        const array = frontmatter?.[arrayProp];
        if (!Array.isArray(array)) return undefined;

        const timestamps: number[] = [];
        for (const item of array) {
            const value = item?.[subProp];
            if (value === null || value === undefined || value === '') continue;
            const parsed = RangeDateProperty.parseDateValue(value);
            if (parsed) {
                timestamps.push(parsed[0], parsed[1]);
            }
        }
        if (timestamps.length === 0) return undefined;
        const min = Math.min(...timestamps);
        const max = Math.max(...timestamps);
        if (min === max) {
            return RangeDateProperty.formatTimestamp(min);
        }
        return `${RangeDateProperty.formatTimestamp(min)} to ${RangeDateProperty.formatTimestamp(max)}`;
    }

    /**
     * Compact short range: start day then the full short end date,
     * e.g. "14 → 16 nov. 2026" - fits the chip width without truncation
     */
    private formatShortDateRange(start: string, end: string): string {
        const startDate = new Date(start);
        const endDate = new Date(end);
        if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
            return `${start} → ${end}`;
        }
        const startDay = startDate.toLocaleDateString('fr-FR', { day: 'numeric' });
        const endFull = endDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
        return `${startDay} → ${endFull}`;
    }

    /**
     * Get the display text for an item
     * This method is used by Obsidian for fuzzy matching and display
     * Returns normalized text (without accents) for better matching
     * Uses caching to avoid repeated normalization and metadata access
     */
    getItemText(item: TFile | string): string {
        // Check cache first
        if (typeof item === "string") {
            const cached = this.stringItemTextCache.get(item);
            if (cached !== undefined) return cached;
        } else {
            const cached = this.itemTextCache.get(item);
            if (cached !== undefined) return cached;
        }
        
        let text: string;
        
        if (typeof item === "string") {
            // For "Create: XXX" items, try to find the title from data
            if (item.startsWith(this.createPrefix) && this.dataItems && this.dataItems.length > 0) {
                const itemName = item.substring(this.createPrefix.length);
                // Use index for O(1) lookup instead of O(n) find
                const dataItem = this.dataItemsByName.get(itemName);
                
                if (dataItem) {
                    const className = dataItem._className || '';
                    const title = dataItem.title || itemName;
                    // Text matched by the fuzzy search: the title alone
                    // loses the name's code prefix ("Champagne-en-Valromey"
                    // for "01260 - Champagne-en-Valromey") and makes
                    // searching by postal/department code impossible for
                    // data items. We add the full name and the code fields
                    // to the search text; the rendering (renderSuggestion)
                    // keeps showing only the title.
                    const searchExtras: string[] = [];
                    if (itemName !== title) {
                        searchExtras.push(itemName);
                    }
                    for (const codeField of ['code_postal', 'codePostal', 'code_insee', 'code']) {
                        const codeValue = dataItem[codeField];
                        if (codeValue !== undefined && codeValue !== null && String(codeValue) !== '') {
                            const codeStr = String(codeValue);
                            if (!searchExtras.includes(codeStr)) {
                                searchExtras.push(codeStr);
                            }
                        }
                    }
                    const searchText = searchExtras.length > 0 ? ` ${searchExtras.join(' ')}` : '';
                    // Show class name if multiple classes or if class is specified
                    if (this.classes.length > 1 && className) {
                        text = `${className} • ${this.createPrefix}${title}${searchText}`;
                    } else {
                        text = `${this.createPrefix}${title}${searchText}`;
                    }
                } else {
                    text = item;
                }
            } else {
                text = item;
            }
        } else {
            // For TFile items, show class name if multiple classes
            if (this.classes.length > 1) {
                const cache = this.app.metadataCache.getFileCache(item);
                const settings = this.vault?.app?.getSettings() || {};
                const classePropertyName = settings.classePropertyName || 'Classe';
                const classePropertyAliases = settings.classePropertyAliases || ['Classe'];
                
                let className = cache?.frontmatter?.[classePropertyName];
                if (!className) {
                    for (const alias of classePropertyAliases) {
                        className = cache?.frontmatter?.[alias];
                        if (className) break;
                    }
                }
                
                if (className) {
                    text = `${className} • ${item.basename}`;
                } else {
                    text = item.basename;
                }
            } else {
                text = item.basename;
            }

            // SECONDARY search on the displayed chips (e.g. organization,
            // role): their values (already cleaned and preloaded) are
            // appended AFTER the name in the fuzzy text — typing "vizille"
            // finds the people of the Vizille school, but matches on the
            // name stay better ranked
            if (this.searchConfig?.properties?.length) {
                const values = this.searchValues.get(item);
                if (values) {
                    const extras = this.searchConfig.properties
                        .map(chip => values[chip.name])
                        .filter(value => value !== null && value !== undefined && value !== '');
                    if (extras.length > 0) {
                        text = `${text} ${extras.join(' ')}`;
                    }
                }
            }
        }
        
        // Normalize text for fuzzy matching (remove accents)
        const normalized = this.normalizeText(text);
        
        // Store in cache
        if (typeof item === "string") {
            this.stringItemTextCache.set(item, normalized);
        } else {
            this.itemTextCache.set(item, normalized);
        }
        
        return normalized;
    }

    onChooseItem(item: TFile | string, evt: MouseEvent | KeyboardEvent): void {
        this.choosed = item;
    }

    onClose(): void {
        super.onClose();
        // Wait for the chosen item
        window.setTimeout(() => {
            this.onChoose(this.choosed);
        }, 100);
    }
}
