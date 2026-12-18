/**
 * Sanitization of the values written to an Obsidian frontmatter.
 *
 * Obsidian's YAML serializer (processFrontMatter) does not escape
 * carriage returns: a value containing \r is written as is, the quote
 * gets "cut" across two lines and the YAML becomes invalid — the
 * metadataCache parses nothing anymore, the file loses all its
 * properties. A lone LF, on the other hand, is serialized as a valid
 * multi-line scalar.
 *
 * So we normalize CRLF and CR to LF, and strip the other control
 * characters forbidden by YAML (except LF and TAB).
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
 * Clean in place all the values of a frontmatter: those of the update
 * AND those already present (a preexisting CR value would be rewritten
 * as is by the same serialization operation).
 */
export function sanitizeFrontmatter(frontmatter: Record<string, any>): Record<string, any> {
    return sanitizeFrontmatterValue(frontmatter);
}
