import { App, Notice, TFile, TFolder, setIcon } from 'obsidian';
import { IApp, IFile, IFolder, ISettings } from 'markdown-crm';
import { FileSearchModal, MediaSearchModal, MultiFileSearchModal, SelectFromListModal, MultiSelectFromListModal } from './Modals/index';
import { sanitizeFrontmatter, sanitizeFrontmatterValue } from './Utils/frontmatterSanitizer';

/**
 * ObsidianApp - Adapter implementing IApp interface from markdown-crm library
 * Bridges Obsidian's API to the platform-agnostic IApp interface
 */
export class ObsidianApp implements IApp {
    private settings: ISettings = {};
    private displayRefreshCallback: (() => void) | null = null;

    constructor(private app: App, settings?: ISettings) {
        if (settings) {
            this.settings = settings;
        }
    }

    /**
     * Set callback to be called when display needs to be refreshed
     */
    setDisplayRefreshCallback(callback: () => void) {
        this.displayRefreshCallback = callback;
    }

    /**
     * Trigger display refresh
     */
    needDisplayRefresh(): void {
        if (this.displayRefreshCallback) {
            this.displayRefreshCallback();
        } else {
            console.warn("⚠️ No display refresh callback registered");
        }
    }

    getVaultPath(): string {
        return this.app.vault.getName();
    }

    getCurrentFile(): IFile | null {
        const activeFile = this.app.workspace.getActiveFile();
        if (activeFile instanceof TFile) {
            return this.toIFile(activeFile);
        }
        return null;
    }

    async readFile(file: IFile): Promise<string> {
        const tfile = this.app.vault.getAbstractFileByPath(file.path);
        if (tfile instanceof TFile) {
            return await this.app.vault.read(tfile);
        }
        throw new Error(`File not found: ${file.path}`);
    }

    async writeFile(file: IFile, content: string): Promise<void> {
        const tfile = this.app.vault.getAbstractFileByPath(file.path);
        if (tfile instanceof TFile) {
            await this.app.vault.modify(tfile, content);
            return;
        }
        throw new Error(`File not found: ${file.path}`);
    }

    async createFile(path: string, content: string): Promise<IFile> {
        // Ensure parent folders exist
        const folderPath = path.substring(0, path.lastIndexOf('/'));
        if (folderPath) {
            const folder = this.app.vault.getAbstractFileByPath(folderPath);
            if (!folder) {
                try {
                    await this.app.vault.createFolder(folderPath);
                } catch (error) {
                    // Folder might already exist or be created by concurrent operation
                }
            }
        }
        
        const tfile = await this.app.vault.create(path, content);
        return this.toIFile(tfile);
    }

    async delete(file: IFile): Promise<void> {
        const abstractFile = this.app.vault.getAbstractFileByPath(file.path);
        if (abstractFile instanceof TFile || abstractFile instanceof TFolder) {
            try {
                // force: true est OBLIGATOIRE pour les dossiers — Obsidian
                // refuse vault.delete(TFolder) sans force, même vide
                // (SystemError "rm returned EISDIR"). La lib ne supprime que
                // des dossiers vides ou déjà fusionnés, forcer est sans risque.
                await this.app.vault.delete(abstractFile, true);
            } catch (error) {
                console.error(`Error deleting ${file.path}:`, error);
                throw error;
            }
            return;
        }
        
        throw new Error(`File or folder not found: ${file.path}`);
    }

    async move(fileOrFolder: IFile | IFolder, newPath: string): Promise<void> {
        const abstractFile = this.app.vault.getAbstractFileByPath(fileOrFolder.path);
        if (!abstractFile) {
            throw new Error(`File or folder not found: ${fileOrFolder.path}`);
        }
        
        
        try {
            if (abstractFile instanceof TFolder) {
                // Pour les dossiers, vérifier s'il est non vide
                const children = abstractFile.children;
                
                if (children.length > 0) {
                }
                
                // Obsidian peut gérer le déplacement de dossiers non vides avec rename
                await this.app.vault.rename(abstractFile, newPath);
                
                // Vérifier que le déplacement a fonctionné
                const movedFolder = this.app.vault.getAbstractFileByPath(newPath);
                if (!movedFolder) {
                    throw new Error(`Failed to move folder: destination not found at ${newPath}`);
                }
            } else {
                // Pour les fichiers, utiliser rename normalement
                await this.app.vault.rename(abstractFile, newPath);
            }
        } catch (error) {
            console.error(`Error moving ${fileOrFolder.path} to ${newPath}:`, error);
            throw error;
        }
    }

    async createFolder(path: string): Promise<IFolder> {
        const tfolder = await this.app.vault.createFolder(path);
        return this.toIFolder(tfolder);
    }

    async listFiles(folder?: IFolder): Promise<IFile[]> {
        // Get ALL files from vault (including newly created files)
        const files = this.app.vault.getFiles();

        const classFiles: IFile[] = [];

        for (const file of files) {
            if (folder && !file.path.startsWith(folder.path)) {
                continue;
            }
            // Conversion superficielle : ce scan parcourt tout le vault à
            // chaque rendu de page (~2600 fichiers) — pas de chaîne parents
            // ni de collecte récursive des enfants ici. Les consommateurs
            // (computeListFiles, getFromLink, findChildren) n'utilisent que
            // path/name/basename/extension ; les dossiers profonds restent
            // disponibles via getFile()/getFolder().
            classFiles.push(this.toIFile(file, false));
        }

        return classFiles;
    }

    async listFolders(folder?: IFolder): Promise<IFolder[]> {
        const folders: IFolder[] = [];
        const allFolders = this.app.vault.getAllFolders();
        
        for (const tfolder of allFolders) {
            if (!folder || tfolder.path.startsWith(folder.path)) {
                folders.push(this.toIFolder(tfolder));
            }
        }
        return folders;
    }

    async getFile(path: string): Promise<IFile | IFolder | null> {
        const abstractFile = this.app.vault.getAbstractFileByPath(path);
        if (abstractFile instanceof TFile) {
            return this.toIFile(abstractFile);
        }
        // Contrat IApp : getFile doit renvoyer les DOSSIERS aussi. La lib
        // teste `'children' in résultat` (updateParentFolder : déplacement
        // d'un dossier dédié, destination existante...) ; renvoyer null
        // pour un dossier faisait silencieusement sauter tout le
        // déplacement ("Rafraîchir l'objet" ne bougeait rien).
        if (abstractFile instanceof TFolder) {
            return this.toIFolder(abstractFile);
        }
        
        // Extraire le nom du fichier du path
        const fileName = path.split('/').pop() || path;
        
        // Chercher dans tous les fichiers de la vault
        const allFiles = this.app.vault.getFiles();
        for (const f of allFiles) {
            if (f.name === fileName || f.path === path) {
                return this.toIFile(f);
            }
        }
        
        return null;
    }

    async getFolder(path: string): Promise<IFolder | null> {
        const abstractFile = this.app.vault.getAbstractFileByPath(path);
        if (abstractFile instanceof TFolder) {
            return this.toIFolder(abstractFile);
        }
        
        // Extraire le nom du dossier du path
        const folderName = path.split('/').pop() || path;
        
        // Chercher dans tous les dossiers de la vault
        const allFolders = this.app.vault.getAllFolders();
        for (const folder of allFolders) {
            if (folder.name === folderName || folder.path === path) {
                return this.toIFolder(folder);
            }
        }
        
        return null;
    }

    getAbsolutePath(relativePath: string): string {
        return (this.app.vault.adapter as any).getBasePath() + '/' + relativePath;
    }

    getName(): string {
        return this.app.vault.getName();
    }

    isFolder(file: IFile): boolean {
        const abstractFile = this.app.vault.getAbstractFileByPath(file.path);
        return abstractFile instanceof TFolder;
    }

    isFile(file: IFile): boolean {
        const abstractFile = this.app.vault.getAbstractFileByPath(file.path);
        return abstractFile instanceof TFile;
    }

    // Diagnostic "frontmatter illisible" : un cachedRead par chemin et par
    // session. Sans mémo, chaque rendu d'une page avec enfants (findChildren
    // sonde getMetadata sur tout le vault) relisait chaque fichier sans
    // frontmatter — I/O disque au premier accès et flood de warnings.
    private frontmatterDiagnosticDone = new Set<string>();

    async getMetadata(file: IFile): Promise<any> {
        const cache = this.app.metadataCache.getCache(file.path);
        const frontmatter = cache?.frontmatter;
        if (frontmatter === undefined
            && file.path.endsWith('.md')
            && !this.frontmatterDiagnosticDone.has(file.path)) {
            this.frontmatterDiagnosticDone.add(file.path);
            // The file may carry a frontmatter block that Obsidian failed to
            // parse (invalid YAML, e.g. a \r splitting a quoted value across
            // two lines). Log it so unreadable files are diagnosable instead
            // of silently appearing property-less.
            const tfile = this.app.vault.getAbstractFileByPath(file.path);
            if (tfile instanceof TFile) {
                try {
                    const content = await this.app.vault.cachedRead(tfile);
                    if (content.startsWith('---')) {
                        console.warn(
                            `Frontmatter illisible (YAML invalide) : ${file.path}` +
                            ` — vérifier les retours chariot (\\r) dans les valeurs`
                        );
                    }
                } catch (error) {
                    // Read failures are not this method's concern
                }
            }
        }
        return frontmatter || {};
    }

    async updateMetadata(file: IFile, metadata: any): Promise<void> {
        const tfile = this.app.vault.getAbstractFileByPath(file.path);
        if (!(tfile instanceof TFile)) {
            console.error("❌ File not found:", file.path);
            throw new Error(`File not found: ${file.path}`);
        }

        // Register the cache-change listener BEFORE writing: Obsidian's
        // metadataCache re-parses the file asynchronously after the write, so
        // without waiting, the next getMetadata() would return the PREVIOUS
        // frontmatter (renames and derived properties one edit behind).
        const cacheChanged = this.waitForMetadataCacheChanged(file.path);

        await this.app.fileManager.processFrontMatter(tfile, (frontmatter) => {
            // Merge new metadata with existing instead of replacing all
            // This preserves properties not included in the metadata parameter
            Object.assign(frontmatter, sanitizeFrontmatterValue(metadata));
            // Obsidian's YAML serializer doesn't escape \r: sanitize existing
            // values too, otherwise re-serializing a pre-existing CR-bearing
            // value would produce invalid YAML (quote split across two lines).
            sanitizeFrontmatter(frontmatter);
        });

        await cacheChanged;
    }

    /**
     * Resolve when Obsidian's metadataCache has re-indexed the given file
     * ('changed' event), so subsequent getMetadata() calls return fresh data.
     * Falls back to a safety timeout (1s) if the event never fires (no-op
     * write, cache unavailable), and resolves immediately when there is no
     * metadataCache (test environments).
     */
    private waitForMetadataCacheChanged(filePath: string, timeoutMs: number = 1000): Promise<void> {
        const metadataCache = (this.app as any).metadataCache;
        if (!metadataCache || typeof metadataCache.on !== 'function') {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            let settled = false;
            let timeout: ReturnType<typeof setTimeout> | undefined;
            const finish = () => {
                if (settled) return;
                settled = true;
                if (timeout !== undefined) clearTimeout(timeout);
                try { metadataCache.off('changed', handler); } catch (e) { /* noop */ }
                resolve();
            };
            const handler = (file: any) => {
                const changedPath = typeof file === 'string' ? file : file?.path;
                if (changedPath === filePath) {
                    finish();
                }
            };
            timeout = setTimeout(finish, timeoutMs);
            metadataCache.on('changed', handler);
        });
    }

    // UI methods
    sendNotice(message: string): void {
        new Notice(message);
    }

    createButton(text: string, onClick: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.textContent = text;
        button.className = 'mod-cta';
        button.onclick = onClick;
        return button;
    }

    createInput(type: string, value?: string): HTMLInputElement {
        const input = document.createElement('input');
        input.type = type;
        if (value) input.value = value;
        return input;
    }

    createDiv(className?: string): HTMLDivElement {
        const div = document.createElement('div');
        if (className) div.className = className;
        return div;
    }

    setIcon(element: HTMLElement, iconId: string): void {
        // Use Obsidian's setIcon function
        try {
            setIcon(element, iconId);
        } catch (error) {
            console.error('Error setting icon:', iconId, error);
        }
    }

    // Converter helpers - made public so they can be used by the plugin
    public toIFile(tfile: TFile, includeRelations: boolean = true): IFile {
        const parent = (includeRelations && tfile.parent) 
            ? this.toIFolderShallow(tfile.parent as TFolder) 
            : undefined;
        
        // Get children if this is a folder-file (e.g., MyFile/MyFile.md)
        const children: (IFile | IFolder)[] = [];
        if (includeRelations && tfile.parent) {
            const folderName = (tfile.parent as TFolder).name;
            const fileBasename = tfile.basename;
            
            // Check if file is in a folder with the same name (folder-file pattern)
            if (folderName === fileBasename) {
                // Get all children in the parent folder (recursively including subfolders)
                this.collectChildrenRecursive(tfile.parent as TFolder, tfile.path, children);
            }
        }
        
        return {
            path: tfile.path,
            basename: tfile.basename,
            extension: tfile.extension,
            name: tfile.name,
            parent,
            children: children.length > 0 ? children : undefined
        };
    }

    // Helper to collect children recursively from a folder
    private collectChildrenRecursive(folder: TFolder, excludePath: string, result: (IFile | IFolder)[]): void {
        for (const child of folder.children) {
            if (child.path === excludePath) {
                continue; // Skip the file itself
            }
            
            if (child instanceof TFile) {
                result.push(this.toIFile(child, false));
            } else if (child instanceof TFolder) {
                const folderItem = this.toIFolderShallow(child);
                result.push(folderItem);
                // Recurse into subfolder to get nested files
                this.collectChildrenRecursive(child, excludePath, result);
            }
        }
    }

    // Shallow folder conversion - only basic info + parent, no deep children
    private toIFolderShallow(tfolder: TFolder): IFolder {
        const parent = tfolder.parent ? this.toIFolderShallow(tfolder.parent as TFolder) : undefined;
        
        return {
            path: tfolder.path,
            name: tfolder.name,
            children: [],
            parent
        };
    }

    public toIFolder(tfolder: TFolder, includeChildren: boolean = true): IFolder {
        const parent = tfolder.parent ? this.toIFolderShallow(tfolder.parent as TFolder) : undefined;
        
        const children: (IFile | IFolder)[] = [];
        if (includeChildren) {
            for (const child of tfolder.children) {
                if (child instanceof TFile) {
                    children.push(this.toIFile(child, false));
                } else if (child instanceof TFolder) {
                    children.push(this.toIFolder(child, false));
                }
            }
        }
        
        return {
            path: tfolder.path,
            name: tfolder.name,
            children,
            parent
        };
    }

    // Additional IApp methods
    getUrl(path: string): string {
        // First, check if the file exists at the given path
        let actualPath = path;
        const abstractFile = this.app.vault.getAbstractFileByPath(path);
        
        if (!abstractFile || !(abstractFile instanceof TFile)) {
            // File not found at given path, try to find it by filename
            const fileName = path.split('/').pop() || path;
            const allFiles = this.app.vault.getFiles();
            
            // Look for file by name or exact path match
            const foundFile = allFiles.find(f => f.name === fileName || f.path === path);
            
            if (foundFile) {
                actualPath = foundFile.path;
            } else {
                // If still not found, use original path (might be an external reference)
                console.warn(`File not found: ${path}, using original path for URL`);
                actualPath = path;
            }
        }
        
        // Generate Obsidian URI to open file
        // Format: obsidian://open?vault=VaultName&file=path/to/file.md
        const vaultName = encodeURIComponent(this.app.vault.getName());
        const filePath = encodeURIComponent(actualPath);
        return `obsidian://open?vault=${vaultName}&file=${filePath}`;
    }

    async getTemplateContent(templateName: string): Promise<string> {
        const file = await this.getFile(templateName);
        if (file && 'extension' in file) {
            return await this.readFile(file);
        }
        return '';
    }

    getSetting(key: string): any {
        // Settings are handled by the plugin
        return null;
    }

    async setSetting(key: string, value: any): Promise<void> {
        // Settings are handled by the plugin
    }

    getSettings(): ISettings {
        // Return settings object expected by markdown-crm properties
        return this.settings;
    }

    getFileIcon(extension: string): string {
        return 'document';
    }

    async openFile(file: IFile): Promise<void> {
        const tfile = this.app.vault.getAbstractFileByPath(file.path);
        if (tfile instanceof TFile) {
            const leaf = this.app.workspace.getLeaf();
            await leaf.openFile(tfile);
        }
    }

    async showInFolder(file: IFile): Promise<void> {
        const tfile = this.app.vault.getAbstractFileByPath(file.path);
        if (tfile instanceof TFile) {
            (this.app.workspace as any).revealInFolder?.(tfile);
        }
    }

    async searchFiles(query: string): Promise<IFile[]> {
        const files = await this.listFiles();
        return files.filter(f => 
            f.name.toLowerCase().includes(query.toLowerCase()) ||
            f.path.toLowerCase().includes(query.toLowerCase())
        );
    }

    async open(url: string, newTab?: boolean, options?: { tab?: string }): Promise<void> {
        // Check if it's a file path or external URL
        if (url.startsWith('http://') || url.startsWith('https://')) {
            // External URL - open in browser
            window.open(url, '_blank');
        } else {
            // Internal file path - open in Obsidian
            // Remove fragment (anything after #) from the URL
            const filePath = url.split('#')[0];
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (file instanceof TFile) {
                // newTab (clic molette ou Ctrl/Cmd+clic sur un lien CRM) :
                // getLeaf('tab') ouvre un nouvel onglet, getLeaf(false)
                // réutilise l'onglet actif
                const leaf = this.app.workspace.getLeaf(newTab ? 'tab' : false);
                await leaf.openFile(file);
                // options.tab (ex: clic sur un contact d'un envoi groupé) :
                // activer l'onglet nommé du display de la fiche ouverte.
                if (options?.tab) {
                    this.activateTabInLeaf(leaf, options.tab, file.path);
                }
            } else {
                console.error('File not found:', filePath);
            }
        }
    }

    /**
     * Active l'onglet nommé (bouton .tab-header) du display rendu dans
     * la leaf ouverte. Le display est asynchrone ET peut être re-rendu
     * plusieurs fois juste après l'ouverture (active-leaf-change, puis
     * refresh du vault) : chaque re-render remplace le DOM et repart
     * sur le premier onglet, ce qui annulait le clic unique initial.
     * On ré-affirme donc l'onglet à intervalles réguliers jusqu'à ce
     * qu'il reste actif de façon stable (~1s sans retombée), et on
     * s'arrête si la leaf n'affiche plus le fichier ouvert.
     */
    private activateTabInLeaf(leaf: any, tabName: string, openedPath?: string): void {
        const intervalMs = 100;
        const maxAttempts = 80;      // ~8s max
        const stableNeeded = 10;     // ~1s sans retombée = re-rendus terminés
        let attempts = 0;
        let stable = 0;
        const timer = setInterval(() => {
            attempts++;
            const view = leaf?.view;
            // La leaf a changé de fichier (navigation manuelle) : abandon
            if (openedPath && view?.file?.path && view.file.path !== openedPath) {
                clearInterval(timer);
                return;
            }
            const container = view?.containerEl as HTMLElement | undefined;
            const headers = container?.querySelectorAll('.tab-header');
            let isActive = false;
            if (headers && headers.length) {
                for (let i = 0; i < headers.length; i++) {
                    const header = headers.item(i) as HTMLElement;
                    if ((header.textContent ?? '').trim() === tabName) {
                        if (!header.classList.contains('active')) {
                            header.click();
                        }
                        isActive = true;
                        break;
                    }
                }
            }
            stable = isActive ? stable + 1 : 0;
            if (stable >= stableNeeded || attempts >= maxAttempts) {
                clearInterval(timer);
            }
        }, intervalMs);
    }

    async waitForFileMetaDataUpdate(filePath: string, key: string, callback: () => Promise<void>): Promise<void> {
        return new Promise((resolve) => {
            let resolved = false;
            
            const handler = (file: any) => {
                if (resolved) return;
                
                // Check if this is the file we're waiting for
                const filePathToCheck = typeof file === 'string' ? file : file?.path;
                if (filePathToCheck === filePath) {
                    // Check if the key exists in metadata
                    const tFile = this.app.vault.getAbstractFileByPath(filePath);
                    if (tFile instanceof TFile) {
                        const metadata = this.app.metadataCache.getFileCache(tFile);
                        if (metadata?.frontmatter?.[key]) {
                            resolved = true;
                            this.app.metadataCache.off('changed', handler);
                            callback().then(() => resolve());
                        }
                    }
                }
            };
            
            // Listen for metadata changes
            this.app.metadataCache.on('changed', handler);
            
            // Fallback timeout after 1 seconds
            setTimeout(() => {
                if (!resolved) {
                    console.warn(`⏱️ Timeout waiting for metadata update on ${filePath}`);
                    resolved = true;
                    this.app.metadataCache.off('changed', handler);
                    callback().then(() => resolve());
                }
            }, 1000);
        });
    }

    async waitForMetaDataCacheUpdate(action: () => Promise<void>): Promise<void> {
        await action();
        // Wait a bit for cache to update
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    async selectMedia(vault: any, message: string): Promise<IFile | null> {
        return new Promise((resolve) => {
            const modal = new MediaSearchModal(
                this.app,
                vault,
                (file) => {
                    if (file instanceof TFile) {
                        resolve(this.toIFile(file));
                    } else {
                        resolve(null);
                    }
                },
                message
            );
            modal.open();
        });
    }

    async selectMultipleFile(vault: any, classes: string[], options: any): Promise<(IFile | undefined)[]> {
        return new Promise(async (resolve) => {
            // Même barre de recherche que le suggesteur des fiches :
            // chips, recherche secondaire et tri de la section `search`
            // de la classe — uniformité FileProperty / MultiFileProperty
            const { ClassFileModals } = await import('./Modals/Modals');
            const classFileModals = new ClassFileModals(
                this.app,
                vault,
                this,
                async () => {}
            );
            const { searchConfig, classIcons } = await classFileModals.resolveSearchModalData(classes);

            const modal = new MultiFileSearchModal(
                this.app,
                vault,
                async (files) => {
                    // Handle both TFile instances and Create options
                    const resultPromises = files.map(async (f) => {
                        if (f instanceof TFile) {
                            // Handle existing TFile
                            try {
                                const classe = await vault.getFromFile(this.toIFile(f));
                                if (!classe) {
                                    console.warn(`⚠️ getFromFile returned no class for "${f.path}" - the file will be skipped`);
                                    return undefined;
                                }
                                return classe.getFile(); // Return the File object which has getLink()
                            } catch (error) {
                                console.error(`❌ Error loading class from selected file "${f.path}":`, error);
                                this.sendNotice(`Error loading file: ${(error as Error).message}`);
                                return undefined;
                            }
                        } else if (typeof f === 'string' && f.startsWith('Create: ')) {
                            // Handle Create option - replicate the creation logic from openClassFileSuggester
                            const name = f.substring('Create: '.length);
                            
                            try {
                                // Get the class constructor
                                const classeConstructors = (vault.constructor as any).classes;
                                let ClassConstructor = null;
                                
                                for (const className of classes) {
                                    if (classeConstructors[className]) {
                                        ClassConstructor = classeConstructors[className];
                                        break;
                                    }
                                }
                                
                                if (!ClassConstructor) {
                                    throw new Error(`No constructor found for classes: ${classes.join(', ')}`);
                                }
                                
                                // Manual creation without data (for now)
                                const createdFile = await vault.createFile(ClassConstructor, name);
                                
                                return createdFile;
                            } catch (error) {
                                console.error('Error creating file:', error);
                                this.sendNotice(`Error creating file: ${(error as Error).message}`);
                                return undefined;
                            }
                        }
                        return undefined;
                    });
                    const results = await Promise.all(resultPromises);
                    const validResults = results.filter(r => r !== undefined);
                    resolve(validResults);
                },
                classes,
                {
                    hint: options?.hint || "Select files (Enter to select, Ctrl+Space for multi-select)",
                    optionalFilter: options?.validationFunction,
                    classIcons: classIcons,
                    searchConfig: searchConfig
                }
            );
            // Attendre la liste FILTRÉE et les valeurs de chips avant
            // l'ouverture : getItems() synchrone ignore optionalFilter et
            // le premier rendu cacherait des textes de recherche sans
            // les valeurs (voir preloadSearchValues)
            await modal.preloadItems();
            await modal.preloadSearchValues();
            modal.open();
        });
    }

    async selectFile(vault: any, classes: string[], options: any): Promise<IFile | null> {
        // Import ClassFileModals dynamically to avoid circular dependencies
        const { ClassFileModals } = await import('./Modals/Modals');
        return new Promise((resolve) => {
            const classFileModals = new ClassFileModals(
                this.app,
                vault,
                this,
                async () => {} // Empty callback since we don't need metadata update here
            );
            
            // Use openClassFileSuggester with result callback and options
            classFileModals.openClassFileSuggester(classes, (file) => {
                resolve(file);
            }, options);
        });
    }

    async selectClasse(classes: string[]): Promise<string | null> {
        // Would need a custom modal in Obsidian
        return null;
    }

    async selectFromList<T>(
        items: T[],
        options: { multiple: boolean; title?: string }
    ): Promise<T | T[] | null> {
        // Default display function - try to convert to string
        const defaultDisplayFunc = (item: T): string => {
            if (typeof item === 'string') return item;
            if (typeof item === 'object' && item !== null) {
                // Try common properties
                const obj = item as any;
                return obj.name || obj.title || obj.label || obj.toString();
            }
            return String(item);
        };

        if (options.multiple) {
            // Multiple selection mode
            return new Promise((resolve) => {
                const modal = new MultiSelectFromListModal<T>(
                    this.app,
                    items,
                    (selectedItems) => {
                        // Return the array of selected items, or null if none selected
                        resolve(selectedItems.length > 0 ? selectedItems : null);
                    },
                    defaultDisplayFunc,
                    options?.title || "Select items from the list (Space to toggle, Enter to confirm)"
                );
                modal.open();
            });
        } else {
            // Single selection mode
            return new Promise((resolve) => {
                const modal = new SelectFromListModal<T>(
                    this.app,
                    items,
                    (selectedItem) => {
                        resolve(selectedItem);
                    },
                    defaultDisplayFunc,
                    options?.title || "Select an item from the list"
                );
                modal.open();
            });
        }
    }

    async promptText(options: { title?: string; value?: string }): Promise<string | null> {
        const { PromptModal } = await import('./Modals/PromptModal');
        return new Promise((resolve) => {
            const modal = new PromptModal(
                this.app,
                options?.title || 'Saisir une valeur',
                options?.value || '',
                (result) => resolve(result)
            );
            modal.open();
        });
    }
}
