import { App, TFile } from 'obsidian';
import { ObsidianApp } from '../../src/App';
import { IFile } from 'markdown-crm';

/**
 * Bug : le sérialiseur YAML d'Obsidian (processFrontMatter) n'échappe pas les
 * retours chariot. Une valeur contenant \r (copier-coller d'adresse, sortie
 * IA, texte CRLF dont le \n a été retiré) est écrite telle quelle :
 *
 *   Code postale: "38042<CR><CR>Grenoble Cedex 09"
 *
 * → quote "coupée" sur deux lignes, YAML invalide, Obsidian ne parse plus le
 * frontmatter du tout (metadataCache vide). La valeur doit être normalisée
 * (\r et \r\n → \n, LF est sérialisé proprement en scalaire multi-ligne
 * valide) et les autres caractères de contrôle interdits par YAML retirés.
 */
describe('ObsidianApp.updateMetadata() - sanitisation des caractères de contrôle', () => {
    let mockApp: jest.Mocked<App>;
    let obsidianApp: ObsidianApp;
    let mockFrontmatter: any;
    let mockFile: TFile;

    const iFile = (): IFile => ({
        path: 'test.md',
        basename: 'test',
        extension: 'md',
        name: 'test.md',
    });

    beforeEach(() => {
        mockFrontmatter = {
            classe: 'Personne',
            etat: 'Piste',
        };

        mockFile = Object.create(TFile.prototype);
        Object.assign(mockFile, {
            path: 'test.md',
            basename: 'test',
            extension: 'md',
            name: 'test.md',
        });

        mockApp = {
            vault: {
                getAbstractFileByPath: jest.fn().mockReturnValue(mockFile),
            },
            fileManager: {
                processFrontMatter: jest.fn((file, callback) => {
                    callback(mockFrontmatter);
                    return Promise.resolve();
                }),
            },
            metadataCache: {},
        } as any;

        obsidianApp = new ObsidianApp(mockApp);
    });

    it('normalise les CR isolés en LF (valeur du bug réel : Code postale)', async () => {
        await obsidianApp.updateMetadata(iFile(), {
            'Code postale': '38042\r\rGrenoble Cedex 09',
        });

        expect(mockFrontmatter['Code postale']).toBe('38042\n\nGrenoble Cedex 09');
        expect(mockFrontmatter['Code postale']).not.toContain('\r');
    });

    it('normalise les CRLF en LF', async () => {
        await obsidianApp.updateMetadata(iFile(), {
            Adresse: '49 Rue Félix Esclangon\r\nCS 20183',
        });

        expect(mockFrontmatter.Adresse).toBe('49 Rue Félix Esclangon\nCS 20183');
    });

    it('nettoie les caractères de contrôle interdits par YAML (hors LF et TAB)', async () => {
        await obsidianApp.updateMetadata(iFile(), {
            note: 'a\x00b\x0bc\x0cd\x1fe\x7ff\tg',
        });

        expect(mockFrontmatter.note).toBe('abcdef\tg');
    });

    it('sanitise récursivement les objets et tableaux (Postes, animations)', async () => {
        await obsidianApp.updateMetadata(iFile(), {
            Postes: [
                { Institution: '[[GEG]]', Poste: 'Responsable\rprojet' },
            ],
            animations: [{ lieu: 'Lyon\r\nVilleurbanne', nombre: 12 }],
        });

        expect(mockFrontmatter.Postes[0].Poste).toBe('Responsable\nprojet');
        expect(mockFrontmatter.animations[0].lieu).toBe('Lyon\nVilleurbanne');
        // les valeurs non-string passent intactes
        expect(mockFrontmatter.animations[0].nombre).toBe(12);
    });

    it('nettoie aussi les valeurs CR préexistantes du frontmatter (réécrites par la même opération)', async () => {
        mockFrontmatter.Adresse = '10 rue du Test\r\r38000 Grenoble';

        await obsidianApp.updateMetadata(iFile(), { etat: 'Réalisé' });

        expect(mockFrontmatter.Adresse).toBe('10 rue du Test\n\n38000 Grenoble');
    });

    it('laisse intactes les valeurs saines (nombres, null, textes simples)', async () => {
        await obsidianApp.updateMetadata(iFile(), {
            montant: 1500,
            date: null,
            nom: 'Franck Ruard',
        });

        expect(mockFrontmatter.montant).toBe(1500);
        expect(mockFrontmatter.date).toBeNull();
        expect(mockFrontmatter.nom).toBe('Franck Ruard');
    });
});
