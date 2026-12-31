/**
 * QuoteTemplates : chargement des templates de devis depuis un dossier
 * du vault (fichiers YAML éditables par l'utilisateur).
 *
 * Format d'un template :
 *   name: Atelier scolaire
 *   lines:
 *     - name: Animation scolaire
 *       unitPrice: "500"
 *       quantity: "1"
 *       taxPercent: "20"
 */

import { QuoteTemplate, loadQuoteTemplates, computeTotal } from '../../src/Services/Integrations/QuoteTemplates';

describe('QuoteTemplates', () => {
    const buildApp = (files: any[], contents: Record<string, string>) => ({
        listFiles: jest.fn().mockResolvedValue(files),
        readFile: jest.fn().mockImplementation(async (file: any) => contents[file.path] ?? null)
    });

    const TEMPLATE_YAML = `
name: Atelier scolaire
lines:
  - name: "Animation scolaire (1 journée)"
    unitPrice: "500"
    quantity: "1"
    taxPercent: "20"
  - name: "Déplacement"
    unitPrice: "0.60"
    quantity: "50"
    unit: "km"
    taxPercent: "20"
`;

    it('charge les templates YAML du dossier', async () => {
        const app = buildApp(
            [{ path: 'Outils/Obsidian/Config/Templates devis/Atelier.yaml', basename: 'Atelier', extension: 'yaml' }],
            { 'Outils/Obsidian/Config/Templates devis/Atelier.yaml': TEMPLATE_YAML }
        );

        const templates = await loadQuoteTemplates(app as any, 'Outils/Obsidian/Config/Templates devis');

        expect(templates).toHaveLength(1);
        expect(templates[0].name).toBe('Atelier scolaire');
        expect(templates[0].lines).toHaveLength(2);
        expect(templates[0].lines[0]).toMatchObject({
            name: 'Animation scolaire (1 journée)',
            unitPrice: '500',
            quantity: '1',
            taxPercent: '20'
        });
        expect(templates[0].lines[1].unit).toBe('km');
    });

    it('ignore les fichiers non-yaml et les YAML invalides (sans crash)', async () => {
        const app = buildApp(
            [
                { path: 'folder/notes.txt', basename: 'notes', extension: 'txt' },
                { path: 'folder/Broken.yaml', basename: 'Broken', extension: 'yaml' }
            ],
            { 'folder/Broken.yaml': 'name: [unclosed' }
        );

        const templates = await loadQuoteTemplates(app as any, 'folder');
        expect(templates).toHaveLength(0);
    });

    it('retourne une liste vide si le dossier n existe pas', async () => {
        const app = buildApp([], {});
        const templates = await loadQuoteTemplates(app as any, 'inexistant');
        expect(templates).toEqual([]);
    });

    it('computeTotal : total HT puis TTC par ligne', () => {
        const lines = [
            { name: 'A', unitPrice: '500', quantity: '1', taxPercent: '20' },
            { name: 'B', unitPrice: '0.60', quantity: '50', taxPercent: '20' },
            { name: 'C', unitPrice: '100', quantity: '2', taxPercent: '0' }
        ];

        const totals = computeTotal(lines);

        expect(totals.ht).toBeCloseTo(730);   // 500 + 30 + 200
        expect(totals.tva).toBeCloseTo(106);  // 20% de (500 + 30)
        expect(totals.ttc).toBeCloseTo(836);
    });

    it('charge les descriptions de lignes et la remise globale du template', async () => {
        const yaml = `
name: Atelier Energie - Grand public
discount:
  label: "Co-financement par TE38 de 60%"
  percent: "60"
  type: "PERCENTS"
  taxType: "HT"
lines:
  - name: "Location de la maquette"
    description: "Maquette du réseau électrique, installation comprise"
    unitPrice: "500"
    quantity: "1"
    taxPercent: "20"
`;
        const app = buildApp(
            [{ path: 'folder/Atelier.yaml', basename: 'Atelier', extension: 'yaml' }],
            { 'folder/Atelier.yaml': yaml }
        );

        const templates = await loadQuoteTemplates(app as any, 'folder');

        expect(templates[0].discount).toEqual({
            label: 'Co-financement par TE38 de 60%',
            percent: '60',
            type: 'PERCENTS',
            taxType: 'HT'
        });
        expect(templates[0].lines[0].description).toBe('Maquette du réseau électrique, installation comprise');
    });

    it('computeTotal : remise globale appliquée au HT et à la TVA', () => {
        const lines = [
            { name: 'A', unitPrice: '500', quantity: '1', taxPercent: '20' },
            { name: 'B', unitPrice: '350', quantity: '2', taxPercent: '20' }
        ];

        const totals = computeTotal(lines, 60);

        expect(totals.ht).toBeCloseTo(1200);
        expect(totals.discount).toBeCloseTo(720);
        expect(totals.htAfterDiscount).toBeCloseTo(480);
        expect(totals.tva).toBeCloseTo(96);   // 20% de 480
        expect(totals.ttc).toBeCloseTo(576);
    });
});
