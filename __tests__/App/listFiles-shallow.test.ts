import { App, TFile, TFolder } from 'obsidian';
import { ObsidianApp } from '../../src/App';

/**
 * Latence d'affichage : listFiles() convertissait CHAQUE fichier du vault
 * en profondeur (chaîne des dossiers parents + collecte récursive des
 * enfants pour le pattern dossier-dédié) — ~2600 conversions lourdes par
 * rendu de page. Les consommateurs (computeListFiles, getFromLink,
 * findChildren) n'utilisent que path/name/basename/extension.
 */
describe('ObsidianApp.listFiles() - conversion superficielle', () => {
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

    it('renvoie des IFile superficiels (pas de parent ni children profonds)', () => {
        // Dossier dédié "Acme" avec fichier + sous-dossier : le pattern
        // folder-file aurait collecté les enfants récursivement avant le fix
        const acmeMd = makeTFile('Instits/Acme/Acme.md');
        const persFolder = makeTFolder('Instits/Acme/Pers', [makeTFile('Instits/Acme/Pers/Bob.md')]);
        const acmeFolder = makeTFolder('Instits/Acme', [acmeMd, persFolder]);
        const institsFolder = makeTFolder('Instits', [acmeFolder]);
        const rootFolder = makeTFolder('', [institsFolder]);
        institsFolder.parent = rootFolder;
        acmeFolder.parent = institsFolder;
        persFolder.parent = acmeFolder;
        acmeMd.parent = acmeFolder;

        mockApp = {
            vault: {
                getFiles: jest.fn().mockReturnValue([acmeMd, makeTFile('Instits/Acme/Pers/Bob.md')]),
                getAllFolders: jest.fn().mockReturnValue([])
            }
        } as any;
        obsidianApp = new ObsidianApp(mockApp);

        return obsidianApp.listFiles().then((files) => {
            expect(files.length).toBe(2);
            for (const file of files) {
                expect(file.path).toBeDefined();
                expect(file.name).toBeDefined();
                expect(file.basename).toBeDefined();
                expect(file.extension).toBe('md');
                // Superficiel : pas de relations profondes à convertir par
                // fichier (2600× par rendu avant le fix)
                expect(file.parent).toBeUndefined();
                expect(file.children).toBeUndefined();
            }
        });
    });
});
