/**
 * Sanitisation des valeurs écrites dans un frontmatter Obsidian.
 *
 * Le sérialiseur YAML d'Obsidian (processFrontMatter) n'échappe pas les
 * retours chariot : une valeur contenant \r est écrite telle quelle, la
 * quote est "coupée" sur deux lignes et le YAML devient invalide — le
 * metadataCache ne parse plus rien, le fichier perd toutes ses
 * propriétés. Un LF seul est en revanche sérialisé en scalaire multi-ligne
 * valide.
 *
 * On normalise donc CRLF et CR en LF, et on retire les autres caractères
 * de contrôle interdits par YAML (hors LF et TAB).
 */
const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

function sanitizeString(value: string): string {
    return value.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '');
}

export function sanitizeFrontmatterValue(value: any): any {
    if (typeof value === 'string') {
        return sanitizeString(value);
    }
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            value[i] = sanitizeFrontmatterValue(value[i]);
        }
        return value;
    }
    if (value && typeof value === 'object') {
        for (const key of Object.keys(value)) {
            value[key] = sanitizeFrontmatterValue(value[key]);
        }
        return value;
    }
    return value;
}

/**
 * Nettoie en place toutes les valeurs d'un frontmatter : celles de la
 * mise à jour ET celles déjà présentes (une valeur CR préexistante serait
 * réécrite telle quelle par la même opération de sérialisation).
 */
export function sanitizeFrontmatter(frontmatter: Record<string, any>): Record<string, any> {
    return sanitizeFrontmatterValue(frontmatter);
}
