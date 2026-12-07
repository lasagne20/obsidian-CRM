import { App, TFile, TFolder } from 'obsidian';
import { ObsidianApp } from '../../src/App';

/**
 * Bug réel (SIEL territoire energie Loire) : ObsidianApp.getFile() ne
 * renvoyait JAMAIS un dossier. Quand le chemin désigne un TFolder, la
 * recherche de repli par nom ne trouve que des fichiers et la méthode
 * renvoie null. Or la lib appelle app.getFile(cheminDossier) et teste
 * `'children' in résultat` (updateParentFolder : dossier dédié à
 * déplacer, destination existante, suppression du dossier source
 * vidé...) : avec null, tout le déplacement était silencieusement
 * sauté — "Rafraîchir l'objet" ne bougeait rien, notice "succès".
 *
 * Le contrat IApp (src/interfaces/IApp.ts) est
 * getFile(path): Promise<IFile | IFolder | null>.
 */
describe('ObsidianApp.getFile() - doit renvoyer un dossier pour un chemin de dossier', () => {
    let mockApp: jest.Mocked<App>;
    let obsidianApp: ObsidianApp;

    function makeTFile(path: string): TFile {
        const tfile = Object.create(TFile.prototype);
        Object.assign(tfile, {
            path,
            basename: path.split('/').pop()?.replace('.md', ''),
            extension: 'md',
            name: path.split('/').pop()
        });
        return tfile;
    }

    function makeTFolder(path: string, children: any[] = []): TFolder {
        const tfolder = Object.create(TFolder.prototype);
        Object.assign(tfolder, {
            path,
            name: path.split('/').pop(),
            children
        });
        return tfolder;
    }

    beforeEach(() => {
        mockApp = {
            vault: {
                getAbstractFileByPath: jest.fn(),
                getFiles: jest.fn().mockReturnValue([]),
                getAllFolders: jest.fn().mockReturnValue([])
            }
        } as any;
        obsidianApp = new ObsidianApp(mockApp);
    });

    it('renvoie un dossier avec children pour un chemin de dossier', async () => {
        const sielFolder = makeTFolder('SIEL territoire energie Loire', [makeTFile('SIEL territoire energie Loire/SIEL territoire energie Loire.md')]);
        mockApp.vault.getAbstractFileByPath.mockImplementation((path: string) => {
            if (path === 'SIEL territoire energie Loire') { return sielFolder; }
            return null;
        });

        const result = await obsidianApp.getFile('SIEL territoire energie Loire');

        // Avant le fix : null → updateParentFolder sautait le déplacement
        expect(result).not.toBeNull();
        expect(result).toHaveProperty('children');
        expect((result as any).path).toBe('SIEL territoire energie Loire');
        expect((result as any).children.length).toBe(1);
    });

    it('renvoie toujours un fichier pour un chemin de fichier', async () => {
        const tfile = makeTFile('France/AURA/42 - Loire/42 - Loire.md');
        mockApp.vault.getAbstractFileByPath.mockImplementation((path: string) => {
            if (path === 'France/AURA/42 - Loire/42 - Loire.md') { return tfile; }
            return null;
        });

        const result = await obsidianApp.getFile('France/AURA/42 - Loire/42 - Loire.md');

        expect(result).not.toBeNull();
        expect(result).toHaveProperty('extension', 'md');
        expect(result).toHaveProperty('path', 'France/AURA/42 - Loire/42 - Loire.md');
    });

    it('renvoie null pour un chemin inexistant', async () => {
        mockApp.vault.getAbstractFileByPath.mockReturnValue(null);

        const result = await obsidianApp.getFile('inexistant');

        expect(result).toBeNull();
    });
});
