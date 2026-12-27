/**
 * QuoteTemplates : chargement des templates de devis depuis un dossier
 * du vault. Un template est un fichier YAML éditable :
 *
 *   name: Atelier scolaire
 *   lines:
 *     - name: Animation scolaire (1 journée)
 *       unitPrice: "500"
 *       quantity: "1"
 *       taxPercent: "20"
 */

import * as yaml from 'js-yaml';
import { IFile } from 'markdown-crm';

export interface QuoteTemplateLine {
    name: string;
    unitPrice: string;
    quantity: string;
    unit?: string;
    taxPercent: string;
    /** Sous-description affichée sous la ligne dans le devis */
    description?: string;
}

export interface QuoteTemplate {
    name: string;
    lines: QuoteTemplateLine[];
    source?: string;
    /**
     * Remise globale : passe telle quelle dans les placeholders du devis
     * ({discount.label}, {discount.percent}...). Ex IpaidThat :
     * { label, percent, type: "PERCENTS", taxType: "HT" }
     */
    discount?: Record<string, string>;
}

/**
 * Liste les templates de devis du dossier (fichiers *.yaml).
 * Les fichiers invalides sont ignorés silencieusement (warning console).
 */
export async function loadQuoteTemplates(app: any, folder: string): Promise<QuoteTemplate[]> {
    const files: IFile[] = await app.listFiles();

    const templates: QuoteTemplate[] = [];
    for (const file of files) {
        if (!file.path.startsWith(folder) || file.extension !== 'yaml') {
            continue;
        }

        try {
            const content = await app.readFile(file);
            if (!content) { continue; }

            const parsed = yaml.load(content) as Partial<QuoteTemplate> | null;
            if (!parsed || !parsed.name || !Array.isArray(parsed.lines)) {
                console.warn(`[CRM] Quote template ignoré (name/lines manquants): ${file.path}`);
                continue;
            }

            templates.push({
                name: parsed.name,
                lines: parsed.lines.map((line: any) => ({
                    name: String(line?.name ?? ''),
                    unitPrice: String(line?.unitPrice ?? '0'),
                    quantity: String(line?.quantity ?? '1'),
                    unit: line?.unit !== undefined ? String(line.unit) : undefined,
                    taxPercent: String(line?.taxPercent ?? '0'),
                    description: line?.description !== undefined ? String(line.description) : undefined
                })),
                discount: (parsed as any).discount && typeof (parsed as any).discount === 'object'
                    ? Object.fromEntries(
                        Object.entries((parsed as any).discount).map(([k, v]) => [k, String(v)]))
                    : undefined,
                source: file.path
            });
        } catch (error) {
            console.warn(`[CRM] Quote template illisible: ${file.path}`, error);
        }
    }

    return templates;
}

/**
 * Totaux des lignes : HT, remise globale, TVA, TTC. La remise (en %)
 * s'applique au HT et proportionnellement à la TVA ; les remises par
 * ligne et la TVA composite exactes restent calculées côté outil de
 * facturation.
 */
export function computeTotal(
    lines: QuoteTemplateLine[],
    discountPercent = 0
): { ht: number; discount: number; htAfterDiscount: number; tva: number; ttc: number } {
    let ht = 0;
    let tva = 0;
    for (const line of lines) {
        const lineHt = (parseFloat(line.unitPrice) || 0) * (parseFloat(line.quantity) || 0);
        ht += lineHt;
        tva += lineHt * ((parseFloat(line.taxPercent) || 0) / 100);
    }
    const percent = Math.max(0, Math.min(100, discountPercent || 0));
    const discount = ht * (percent / 100);
    const htAfterDiscount = ht - discount;
    const tvaDiscounted = tva * (1 - percent / 100);
    return { ht, discount, htAfterDiscount, tva: tvaDiscounted, ttc: htAfterDiscount + tvaDiscounted };
}
