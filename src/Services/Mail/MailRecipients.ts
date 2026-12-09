import { App } from 'obsidian';
import { Vault } from 'markdown-crm';

export interface MailRecipient {
    fiche: any;
    name: string;
    email: string;
}

/**
 * Destinataires possibles d'un mail depuis la fiche courante : la fiche
 * elle-même (si elle a un email) + les personnes liées — fiches de
 * classe Personne reliées à la fiche courante par un lien Obsidian
 * dans un sens (contacts des clients/financeurs d'une action) ou
 * dans l'autre (postes d'une institution, suivis pointant vers
 * l'action...). La sélection multiple se fait avec le
 * MultiSelectFromListModal standard du plugin.
 */
export async function collectMailRecipients(app: App, vault: Vault, fiche: any): Promise<MailRecipient[]> {
    const recipients: MailRecipient[] = [];
    const readProperty = async (instance: any, prop: string): Promise<string> => {
        try {
            const value = await instance.getPropertyValue?.(prop);
            return value == null ? '' : String(value).trim();
        } catch {
            return '';
        }
    };

    const name = fiche.getName?.() ?? '';
    const email = await readProperty(fiche, 'email');
    const seen = new Set<string>([fiche.getPath?.() ?? '']);
    if (email) {
        recipients.push({ fiche, name, email });
    }

    for (const person of await findLinkedPersons(app, vault, fiche)) {
        const key = person.getPath?.() ?? '';
        if (seen.has(key)) { continue; }
        seen.add(key);
        recipients.push({
            fiche: person,
            name: person.getName?.() ?? '',
            email: await readProperty(person, 'email')
        });
    }
    return recipients;
}

/**
 * Fiches de classe Personne liées à la fiche courante, dans les DEUX
 * sens des liens Obsidian :
 * - liens sortants : la fiche référence des personnes (contacts
 *   d'une action, participants...)
 * - backlinks : des personnes référencent la fiche (personnes
 *   rattachées à une institution, suivis pointant vers l'action...)
 */
async function findLinkedPersons(app: App, vault: Vault, fiche: any): Promise<any[]> {
    try {
        const path = fiche.getPath?.() ?? '';
        if (!path) { return []; }
        const resolvedLinks = (app as any).metadataCache?.resolvedLinks ?? {};
        const candidates = new Set<string>();

        // Liens sortants de la fiche : resolvedLinks[path] = { cible: n }
        for (const target of Object.keys(resolvedLinks[path] ?? {})) {
            candidates.add(target);
        }
        // Backlinks : fiches dont les liens pointent vers la fiche
        for (const [src, targets] of Object.entries(resolvedLinks)) {
            if (src !== path && targets && (targets as any)[path]) {
                candidates.add(src);
            }
        }

        const persons: any[] = [];
        for (const src of candidates) {
            const linked = await (vault as any).getFromLink?.(src);
            if (!linked) { continue; }
            // getClassName : la factory dynamique y met le nom de la
            // classe du fichier (indépendant des propriétés)
            if (String(linked.getClassName?.() ?? '') === 'Personne') {
                persons.push(linked);
            }
        }
        persons.sort((a, b) =>
            String(a.getName?.() ?? '').localeCompare(String(b.getName?.() ?? ''))
        );
        console.log(
            `MailRecipients: ${persons.length} personne(s) liée(s) à ${path}`
        );
        return persons;
    } catch (err) {
        console.error('MailRecipients: recherche des personnes liées impossible', err);
        return [];
    }
}
