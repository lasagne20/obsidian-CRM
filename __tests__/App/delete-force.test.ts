import { App, TFile, TFolder } from 'obsidian';
import { ObsidianApp } from '../../src/App';

/**
 * Bug réel (refresh SIEL) : Obsidian refuse vault.delete() sur un TFolder
 * sans l'option force — SystemError "rm returned EISDIR (is a directory)",
 * même pour un dossier vide. updateParentFolder supprime le dossier
 * destination vide avant de renommer le dossier dédié : sans force, le
 * refresh plantait à la suppression et le déplacement était avalé.
 */
describe('ObsidianApp.delete() - suppression de dossiers avec force', () => {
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

    function makeTFolder(path: string): TFolder {
        const tfolder = Object.create(TFolder.prototype);
        Object.assign(tfolder, {
            path,
            name: path.split('/').pop(),
            children: []
        });
        return tfolder;
    }

    beforeEach(() => {
        mockApp = {
            vault: {
                getAbstractFileByPath: jest.fn(),
                getFiles: jest.fn().mockReturnValue([]),
                getAllFolders: jest.fn().mockReturnValue([]),
                delete: jest.fn().mockResolvedValue(undefined)
            }
        } as any;
        obsidianApp = new ObsidianApp(mockApp);
    });

    it('supprime un dossier avec force=true (exigé par Obsidian, même vide)', async () => {
        const folder = makeTFolder('France/AURA/42 - Loire/Instits/SIEL territoire energie Loire');
        mockApp.vault.getAbstractFileByPath.mockReturnValue(folder);

        await obsidianApp.delete({ path: folder.path, name: folder.name, children: [] } as any);

        expect(mockApp.vault.delete).toHaveBeenCalledWith(folder, true);
    });

    it('supprime un fichier avec force=true aussi (sans risque : la lib ne supprime que des fichiers visés)', async () => {
        const file = makeTFile('test.md');
        mockApp.vault.getAbstractFileByPath.mockReturnValue(file);

        await obsidianApp.delete({ path: 'test.md', name: 'test.md', extension: 'md' } as any);

        expect(mockApp.vault.delete).toHaveBeenCalledWith(file, true);
    });

    it('jette une erreur si le chemin n existe pas', async () => {
        mockApp.vault.getAbstractFileByPath.mockReturnValue(null);

        await expect(obsidianApp.delete({ path: 'inexistant.md', name: 'inexistant.md', extension: 'md' } as any))
            .rejects.toThrow('File or folder not found: inexistant.md');
    });
});
