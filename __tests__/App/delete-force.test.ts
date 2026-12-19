import { App, TFile, TFolder } from 'obsidian';
import { ObsidianApp } from '../../src/App';

/**
 * ObsidianApp.delete() moves the target to the trash via
 * FileManager.trashFile(): it respects the user's "deleted files"
 * setting (trash / system trash / permanently deleted) and works for
 * files AND folders without a force flag. The library only deletes
 * empty or already-merged folders, so trashing is risk-free.
 */
describe('ObsidianApp.delete() - deletion via FileManager.trashFile', () => {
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
                getAllFolders: jest.fn().mockReturnValue([])
            },
            fileManager: {
                trashFile: jest.fn().mockResolvedValue(undefined)
            }
        } as any;
        obsidianApp = new ObsidianApp(mockApp);
    });

    it('moves a folder to the trash (no force needed)', async () => {
        const folder = makeTFolder('France/AURA/42 - Loire/Instits/SIEL territoire energie Loire');
        mockApp.vault.getAbstractFileByPath.mockReturnValue(folder);

        await obsidianApp.delete({ path: folder.path, name: folder.name, children: [] } as any);

        expect(mockApp.fileManager.trashFile).toHaveBeenCalledWith(folder);
    });

    it('moves a file to the trash as well', async () => {
        const file = makeTFile('test.md');
        mockApp.vault.getAbstractFileByPath.mockReturnValue(file);

        await obsidianApp.delete({ path: 'test.md', name: 'test.md', extension: 'md' } as any);

        expect(mockApp.fileManager.trashFile).toHaveBeenCalledWith(file);
    });

    it('throws when the path does not exist', async () => {
        mockApp.vault.getAbstractFileByPath.mockReturnValue(null);

        await expect(obsidianApp.delete({ path: 'inexistant.md', name: 'inexistant.md', extension: 'md' } as any))
            .rejects.toThrow('File or folder not found: inexistant.md');
    });
});
