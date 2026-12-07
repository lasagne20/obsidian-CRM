import { App, TFile } from 'obsidian';
import { ObsidianApp } from '../../src/App';

/**
 * Régression latence : getMetadata() faisait un cachedRead de diagnostic
 * ("frontmatter illisible") à CHAQUE appel quand frontmatter === undefined,
 * sans mémo. Une page avec enfants appelle findChildren qui sonde getMetadata
 * sur chaque fichier du vault : chaque fichier sans frontmatter déclenchait
 * une lecture asynchrone (I/O disque au premier accès de la session) à
 * chaque rendu. Le diagnostic ne doit être fait qu'UNE fois par chemin.
 */
describe('ObsidianApp.getMetadata() - diagnostic frontmatter mémoïsé', () => {
    let mockApp: jest.Mocked<App>;
    let obsidianApp: ObsidianApp;
    const cachedReadCalls: string[] = [];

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

    beforeEach(() => {
        cachedReadCalls.length = 0;
        mockApp = {
            vault: {
                getAbstractFileByPath: jest.fn((path: string) => makeTFile(path)),
                getFiles: jest.fn().mockReturnValue([]),
                cachedRead: jest.fn(async (tfile: any) => {
                    cachedReadCalls.push(tfile.path);
                    return 'Contenu sans frontmatter.';
                })
            },
            metadataCache: {
                getCache: jest.fn().mockReturnValue(undefined) // frontmatter undefined
            }
        } as any;
        obsidianApp = new ObsidianApp(mockApp);
    });

    it('ne fait le cachedRead de diagnostic qu une fois par chemin (pas à chaque rendu)', async () => {
        const file = { path: 'Note sans frontmatter.md', name: 'Note sans frontmatter.md', extension: 'md' } as any;

        // Première lecture : diagnostic (une fois)
        await obsidianApp.getMetadata(file);
        // findChildren + computeListFiles + rendus suivants : même fichier sondé
        await obsidianApp.getMetadata(file);
        await obsidianApp.getMetadata(file);

        expect(cachedReadCalls.length).toBe(1);
    });

    it('retourne {} pour un fichier sans frontmatter', async () => {
        const file = { path: 'Note.md', name: 'Note.md', extension: 'md' } as any;
        const result = await obsidianApp.getMetadata(file);
        expect(result).toEqual({});
    });

    it('ne fait pas de diagnostic pour les fichiers non .md (config yaml etc.)', async () => {
        const file = { path: 'Config/Lieu.yaml', name: 'Lieu.yaml', extension: 'yaml' } as any;

        await obsidianApp.getMetadata(file);
        await obsidianApp.getMetadata(file);

        expect(cachedReadCalls.length).toBe(0);
    });
});
