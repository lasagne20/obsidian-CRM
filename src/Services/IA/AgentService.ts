import { Vault } from 'markdown-crm';

/**
 * Définition d'un tool exposé au modèle (format Ollama/OpenAI)
 */
export interface AgentTool {
    name: string;
    description: string;
    parameters: {
        type: 'object';
        properties: { [key: string]: any };
        required?: string[];
    };
}

/**
 * Mode d'application des actions d'écriture :
 * - 'confirm' : chaque écriture demande une confirmation à l'utilisateur
 * - 'auto'    : l'agent écrit directement (confiance accordée)
 */
export type WriteMode = 'confirm' | 'auto';

/**
 * Arguments d'un tool_call : Ollama renvoie une chaîne JSON (accumulée en
 * streaming) ou un objet (non-streaming). L'API /api/chat REJETTE avec HTTP
 * 400 "Value looks like object, but can't find closing '}' symbol" tout
 * historique où function.arguments est une chaîne : les arguments doivent
 * toujours être renvoyés comme objet.
 */
function parseToolArgs(raw: any): any {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch {
        // Arguments tronqués/malformés : objet vide plutôt que 400 au tour suivant
        console.warn('[AgentCRM] arguments de tool_call illisibles (JSON invalide), remplacés par {} :', raw);
        return {};
    }
}

/**
 * tool_calls normalisés pour l'historique renvoyé à Ollama :
 * arguments convertis en objet, fragments de streaming consolidés.
 */
function normalizeToolCalls(toolCalls: any[]): any[] {
    return (toolCalls || []).map((tc: any) => ({
        id: tc.id,
        type: tc.type || 'function',
        function: {
            name: tc.function?.name || '',
            arguments: parseToolArgs(tc.function?.arguments)
        }
    }));
}

/**
 * Assainit un historique en place : les messages assistant dont les
 * tool_calls ont des arguments en chaîne (sessions précédentes du chat,
 * réponses non-streaming) sont convertis en objet pour que la requête
 * suivante ne soit pas rejetée par Ollama.
 */
function sanitizeMessagesInPlace(messages: any[]): void {
    for (const m of messages) {
        if (m?.role === 'assistant' && Array.isArray(m.tool_calls)) {
            m.tool_calls = normalizeToolCalls(m.tool_calls);
        }
    }
}

/**
 * Agent conversationnel branché sur l'API markdown-crm.
 *
 * Cohérence des classes garantie : toutes les écritures passent par
 * vault.createFile / classe.updatePropertyValue / classe.update, donc les
 * processes (renommage, placement de dossier, defaultValue...) s'exécutent
 * normalement. Le modèle ne touche JAMAIS les fichiers en direct.
 */
export class AgentService {
    private vault: Vault;
    private classNames: string[];
    private writeMode: WriteMode = 'confirm';
    /** Exiger au moins une recherche (tool) avant toute réponse (défaut : oui) */
    private requireToolFirst = true;

    /** Callback optionnel : l'hôte confirme une action d'écriture (true = exécuter) */
    public confirmAction?: (action: { tool: string; summary: string; args: any }) => Promise<boolean>;

    /** Callback optionnel : trace des actions exécutées (affichage UI) */
    public onAction?: (log: string) => void;

    /** Callback optionnel : la bulle de réponse doit être réinitialisée
     *  (l'agent refait un passage après un rappel "cherche d'abord") */
    public onRestart?: () => void;

    /**
     * Chemins des fichiers CRM touchés pendant le dernier runAgentLoop
     * (résultats de chercher, cibles de maj_propriete/ranger/creer_objet).
     * L'hôte (AIChatView) s'en sert pour transformer les noms cités dans la
     * réponse finale en liens cliquables vers les fichiers.
     */
    public lastReferencedPaths: string[] = [];

    /**
     * Recherche web optionnelle : si fournie (activée dans le chat), le tool
     * chercher_web est exposé au modèle pour compléter les infos manquantes
     * (adresse, site, type d'établissement...). Injectée par l'hôte pour
     * éviter toute dépendance directe à l'API Obsidian ici.
     */
    public webSearch?: (requete: string) => Promise<string>;

    constructor(vault: Vault, classNames: string[]) {
        this.vault = vault;
        this.classNames = classNames;
    }

    setClassNames(classNames: string[]): void {
        this.classNames = classNames;
    }

    setWriteMode(mode: WriteMode): void {
        this.writeMode = mode;
    }

    /**
     * Définitions des tools au format Ollama (schéma injecté au modèle)
     */
    getTools(): AgentTool[] {
        const tools: AgentTool[] = [
            {
                name: 'lister_classes',
                description: 'Liste les classes CRM disponibles dans le vault.',
                parameters: { type: 'object', properties: {} }
            },
            {
                name: 'schema_classe',
                description: 'Retourne le schéma d\'une classe (propriétés, types, options autorisées) pour créer ou modifier un objet valide.',
                parameters: {
                    type: 'object',
                    properties: {
                        classe: { type: 'string', description: 'Nom de la classe (ex: Personne)' }
                    },
                    required: ['classe']
                }
            },
            {
                name: 'chercher',
                description: 'Recherche des fichiers du vault par mot-clé (nom de fichier, propriétés de métadonnées). Retourne chemin + métadonnées.',
                parameters: {
                    type: 'object',
                    properties: {
                        requete: { type: 'string', description: 'Mot-clé recherché' },
                        classe: { type: 'string', description: 'Filtrer sur une classe CRM (optionnel)' },
                        limite: { type: 'number', description: 'Nombre max de résultats (défaut 20)' }
                    },
                    required: ['requete']
                }
            },
            {
                name: 'creer_objet',
                description: 'Crée un nouvel objet CRM (fichier avec frontmatter de classe, processes onCreate : renommage, placement de dossier). Demande le schema_classe avant pour des propriétés valides.',
                parameters: {
                    type: 'object',
                    properties: {
                        classe: { type: 'string', description: 'Nom de la classe' },
                        nom: { type: 'string', description: 'Nom du fichier à créer' },
                        proprietes: { type: 'object', description: 'Propriétés initiales {nom: valeur}' }
                    },
                    required: ['classe', 'nom']
                }
            },
            {
                name: 'maj_propriete',
                description: 'Met à jour la valeur d\'une propriété d\'un objet CRM existant (déclenche les processes onPropertyChange).',
                parameters: {
                    type: 'object',
                    properties: {
                        chemin: { type: 'string', description: 'Chemin du fichier dans le vault' },
                        propriete: { type: 'string', description: 'Nom de la propriété' },
                        valeur: { type: 'string', description: 'Nouvelle valeur' }
                    },
                    required: ['chemin', 'propriete', 'valeur']
                }
            },
            {
                name: 'ranger',
                description: 'Recalcule le rangement d\'un objet CRM : renommage selon les processes, placement dans le dossier de son parent ("Rafraîchir l\'objet").',
                parameters: {
                    type: 'object',
                    properties: {
                        chemin: { type: 'string', description: 'Chemin du fichier dans le vault' }
                    },
                    required: ['chemin']
                }
            }
        ];
        if (this.webSearch) {
            tools.push({
                name: 'chercher_web',
                description: 'Recherche sur le web (titre + URL des résultats). À utiliser pour compléter des informations manquantes du vault : adresse, site web, type d\'établissement, actualités...',
                parameters: {
                    type: 'object',
                    properties: {
                        requete: { type: 'string', description: 'Requête de recherche web' }
                    },
                    required: ['requete']
                }
            });
        }
        return tools;
    }

    /**
     * Exécute un tool appelé par le modèle. Retourne une chaîne (contenu du
     * message role:tool renvoyé au modèle).
     */
    async executeTool(name: string, args: any): Promise<string> {
        this.onAction?.(`${name}(${JSON.stringify(args).slice(0, 120)})`);
        switch (name) {
            case 'lister_classes':
                return JSON.stringify({ classes: this.classNames });

            case 'schema_classe':
                return await this.toolSchemaClasse(args.classe);

            case 'chercher':
                return await this.toolChercher(args.requete, args.classe, args.limite);

            case 'creer_objet':
                return await this.toolCreerObjet(args.classe, args.nom, args.proprietes || {});

            case 'maj_propriete':
                return await this.toolMajPropriete(args.chemin, args.propriete, args.valeur);

            case 'ranger':
                return await this.toolRanger(args.chemin);

            case 'chercher_web':
                if (!this.webSearch) {
                    return JSON.stringify({ error: 'Recherche web désactivée.' });
                }
                try {
                    return await this.webSearch(args.requete);
                } catch (e: any) {
                    return JSON.stringify({ error: `Recherche web indisponible : ${e?.message}` });
                }

            default:
                // Tool inconnu ou nom vide (function calling dégradé) : lister
                // les tools et leurs arguments attendus pour que le modèle
                // puisse se corriger au tour suivant au lieu de s'entêter
                return JSON.stringify({
                    error: `Tool inconnu ou nom manquant: "${name}". Tools disponibles : ` +
                        this.getTools()
                            .map((t) => `${t.name}(${(t.parameters.required || Object.keys(t.parameters.properties)).join(', ')})`)
                            .join(' ; ') +
                        '. Utilise exactement ces noms et arguments.'
                });
        }
    }

    // ---------- Implémentations des tools ----------

    private async toolSchemaClasse(className: string): Promise<string> {
        try {
            const factory = (this.vault as any).getDynamicClassFactory?.();
            const config = await factory?.getClassConfig?.(className);
            if (!config) {
                return JSON.stringify({ error: `Classe inconnue: ${className}. Utilise lister_classes.` });
            }
            // Schéma simplifié : nom, type, options, classes liées
            const schema: any = { className, properties: {} };
            for (const [key, propConfig] of Object.entries<any>(config.properties || {})) {
                const prop: any = { type: propConfig.type };
                if (propConfig.options?.length) {
                    prop.options = propConfig.options.map((o: any) => (typeof o === 'string' ? o : o.name));
                }
                if (propConfig.classes?.length) prop.classes = propConfig.classes;
                if (propConfig.defaultValue !== undefined) prop.defaultValue = propConfig.defaultValue;
                if (propConfig.properties) {
                    prop.properties = Object.fromEntries(
                        Object.entries<any>(propConfig.properties).map(([k, p]: any) => [k, { type: p.type }])
                    );
                }
                schema.properties[key] = prop;
            }
            if (config.parents?.length) {
                schema.parents = config.parents.map((p: any) => p.property);
            }
            return JSON.stringify(schema);
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    private async toolChercher(requete: string, classe?: string, limite?: number): Promise<string> {
        if (!requete || typeof requete !== 'string') {
            return JSON.stringify({ error: 'requete manquante' });
        }
        const limit = Math.min(limite || 20, 50);
        // Recherche robuste : le modèle formule ses requêtes en mots-clés
        // naturels ("saint pierre de mésage" avec espaces) alors que le vault
        // écrit "Saint-Pierre-de-Mésage" avec tirets et accents. Un simple
        // includes() échoue : normaliser casse, accents et séparateurs, puis
        // matcher la phrase OU tous les mots significatifs (AND).
        const phrase = AgentService.normalizeSearch(requete);
        const words = phrase.split(' ').filter((w) => w.length >= 2 && !AgentService.SEARCH_STOPWORDS.has(w));
        const matches = (haystack: string): boolean => {
            if (!haystack) return false;
            if (phrase && haystack.includes(phrase)) return true;
            return words.length > 0 && words.every((w) => haystack.includes(w));
        };
        const results: any[] = [];
        let scanned = 0;
        let metaErrors = 0;
        try {
            const files = await this.vault.listFiles();
            console.log(`[AgentCRM] chercher "${requete}" (phrase="${phrase}", mots=[${words.join(' ')}]${classe ? `, classe=${classe}` : ''}) sur ${files.length} fichier(s)`);
            for (const file of files) {
                if (!file.path.endsWith('.md')) continue;
                scanned++;

                const nameMatch = matches(AgentService.normalizeSearch(file.path));

                // Métadonnées via l'adapter (cache Obsidian)
                let metadata: any = {};
                try {
                    metadata = await (this.vault as any).app?.getMetadata?.(file) || {};
                } catch (e) {
                    metaErrors++;
                    if (metaErrors === 1) {
                        console.warn('[AgentCRM] getMetadata a échoué pour', file.path, e);
                    }
                    /* pas de métadonnées */
                }

                const classeValue = metadata['classe'] || metadata['Classe'];
                if (classe && String(classeValue || '').toLowerCase() !== String(classe).toLowerCase()) {
                    continue;
                }

                let metaMatch = false;
                for (const [, value] of Object.entries<any>(metadata)) {
                    // Les valeurs imbriquées (ex: postes[].poste = "Maire")
                    // sont sérialisées pour être cherchées aussi
                    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
                    if (serialized && matches(AgentService.normalizeSearch(serialized))) {
                        metaMatch = true;
                        break;
                    }
                }

                if (nameMatch || metaMatch) {
                    console.log(`[AgentCRM]   correspondance ${nameMatch ? '(nom)' : '(métadonnées)'} : ${file.path}`);
                    this.lastReferencedPaths.push(file.path);
                    results.push({
                        chemin: file.path,
                        classe: classeValue,
                        // valeurs brèves pour rester dans le contexte du modèle
                        proprietes: Object.fromEntries(
                            Object.entries<any>(metadata)
                                .filter(([k]) => k !== 'classe' && k !== 'Classe')
                                .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 100) : v])
                        )
                    });
                    if (results.length >= limit) break;
                }
            }
            if (results.length === 0) {
                // Guider le modèle : une requête trop longue/phrase complète
                // peut ne rien donner ; l'inviter à réessayer par mots-clés
                return JSON.stringify({
                    resultats: [],
                    total: 0,
                    suggestion: 'Aucun résultat. Réessaie avec des mots-clés plus courts et distincts (ex: un nom de famille, une ville), ou plusieurs recherches séparées.'
                });
            }
            console.log(`[AgentCRM] chercher : ${scanned} fichier(s) analysé(s)${metaErrors ? `, ${metaErrors} erreur(s) de métadonnées` : ''}, ${results.length} résultat(s)`);
            return JSON.stringify({ resultats: results, total: results.length });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    /**
     * Normalise une chaîne pour la recherche : minuscules, sans accents,
     * séparateurs (- _ . etc.) remplacés par des espaces, espaces uniques.
     * "Saint-Pierre-de-Mésage" et "saint pierre de mesage" deviennent
     * identiques.
     */
    static normalizeSearch(s: string): string {
        return (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[-_.,;:'"()\[\]]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /** Mots vides ignorés dans le matching par mots (requêtes en phrase) */
    static readonly SEARCH_STOPWORDS: Set<string> = new Set([
        'de', 'la', 'le', 'les', 'du', 'des', 'et', 'a', 'au', 'aux', 'en',
        'un', 'une', 'qui', 'que', 'quoi', 'est', 'sont', 'dans', 'pour',
        'sur', 'avec', 'ou', 'the', 'of', 'is'
    ]);

    private async toolCreerObjet(classe: string, nom: string, proprietes: any): Promise<string> {
        if (!this.classNames.includes(classe)) {
            return JSON.stringify({ error: `Classe inconnue: ${classe}. Utilise lister_classes.` });
        }
        if (!nom) {
            return JSON.stringify({ error: 'nom manquant' });
        }

        // Rangement : une fiche sans parent valide reste à la racine au lieu
        // d'être placée dans son dossier (Institution sans Lieu, Personne sans
        // institution). Refuser AVANT la confirmation, avec une consigne que
        // le modèle peut suivre (demander à l'utilisateur / créer le parent).
        const parentError = await this.validateParentForCreation(classe, proprietes);
        if (parentError) {
            return JSON.stringify({ error: parentError });
        }

        const allowed = await this.confirmWrite('creer_objet', `Créer ${classe} « ${nom} »`, { classe, nom, proprietes });
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'L\'utilisateur a refusé la création.' });
        }

        try {
            const constructor = (this.vault as any).getClasseFromName?.(classe);
            if (!constructor) {
                return JSON.stringify({ error: `Constructeur introuvable pour ${classe}` });
            }
            const created = await (this.vault as any).createFile(constructor, nom, { properties: proprietes });
            const path = created?.getPath ? created.getPath() : created?.path;
            if (path) { this.lastReferencedPaths.push(path); }
            return JSON.stringify({ ok: true, chemin: path });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    private async toolMajPropriete(chemin: string, propriete: string, valeur: any): Promise<string> {
        if (!chemin || !propriete) {
            return JSON.stringify({ error: 'chemin ou propriete manquant' });
        }

        const allowed = await this.confirmWrite(
            'maj_propriete',
            `${chemin} : ${propriete} = ${String(valeur).slice(0, 80)}`,
            { chemin, propriete, valeur }
        );
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'L\'utilisateur a refusé la modification.' });
        }

        try {
            const classe = await (this.vault as any).getFromFile?.({ path: chemin });
            if (!classe) {
                return JSON.stringify({ error: `Fichier introuvable ou pas un objet CRM: ${chemin}` });
            }
            await classe.updatePropertyValue(propriete, valeur);
            const newPath = classe.getPath();
            this.lastReferencedPaths.push(newPath || chemin);
            return JSON.stringify({
                ok: true,
                chemin: newPath || chemin,
                note: newPath !== chemin ? 'Le fichier a été renommé/déplacé par les processes.' : undefined
            });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    private async toolRanger(chemin: string): Promise<string> {
        if (!chemin) {
            return JSON.stringify({ error: 'chemin manquant' });
        }
        const allowed = await this.confirmWrite('ranger', `Rafraîchir l'objet ${chemin}`, { chemin });
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'L\'utilisateur a refusé l\'opération.' });
        }
        try {
            const classe = await (this.vault as any).getFromFile?.({ path: chemin });
            if (!classe) {
                return JSON.stringify({ error: `Fichier introuvable ou pas un objet CRM: ${chemin}` });
            }
            await classe.update();
            const newPath = classe.getPath();
            this.lastReferencedPaths.push(newPath || chemin);
            return JSON.stringify({ ok: true, chemin: newPath || chemin });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    private async confirmWrite(tool: string, summary: string, args: any): Promise<boolean> {
        if (this.writeMode === 'auto') return true;
        if (!this.confirmAction) return false;
        return this.confirmAction({ tool, summary, args });
    }

    /**
     * Valide qu'une création a de quoi être rangée : si la classe a un parent
     * configuré (parents/parent), au moins une propriété parente doit être
     * fournie ET référencer un fichier existant du vault. Retourne un message
     * d'erreur guidant le modèle (demander à l'utilisateur / créer le parent),
     * ou null si la création peut suivre.
     */
    private async validateParentForCreation(classe: string, proprietes: any): Promise<string | null> {
        const factory = (this.vault as any).getDynamicClassFactory?.();
        const config = await factory?.getClassConfig?.(classe);
        if (!config) return null; // config inaccessible : laisser passer

        const parentProps: string[] = [];
        if (Array.isArray(config.parents)) {
            parentProps.push(...config.parents.map((p: any) => p?.property).filter(Boolean));
        } else if (config.parent?.property) {
            parentProps.push(config.parent.property);
        }
        if (!parentProps.length) return null; // classe sans parent : rien à valider

        const isEmpty = (v: any) =>
            v === undefined || v === null || v === '' ||
            (Array.isArray(v) && v.length === 0);
        const provided = parentProps.filter((p) => !isEmpty(proprietes?.[p]));
        if (!provided.length) {
            return `La classe ${classe} doit être rattachée à un parent (${parentProps.join(' ou ')}) pour être rangée dans son dossier — sinon la fiche resterait à la racine du vault. ` +
                `Si tu n'as pas cette information, DEMANDE-la à l'utilisateur au lieu de créer une fiche incomplète. ` +
                `Si le parent est connu, passe-le dans proprietes sous forme de lien [[nom du fichier existant]].`;
        }

        // Chaque référence de type fichier (directe ou imbriquée dans une
        // ObjectProperty, ex: postes[].institution) doit exister dans le vault
        const files = await this.vault.listFiles();
        const existing = new Set(
            files.map((f: any) => AgentService.normalizeSearch((f.path.split('/').pop() || '').replace(/\.md$/, '')))
        );
        for (const p of provided) {
            const refs = AgentService.collectFileRefs(proprietes[p], config.properties?.[p]);
            for (const ref of refs) {
                const n = AgentService.normalizeSearch(ref.replace(/\.md$/, ''));
                if (!existing.has(n)) {
                    return `Le parent « ${ref} » (${p}) n'existe pas dans le vault : la fiche serait mal rangée. ` +
                        `Crée d'abord ce parent avec creer_objet (après schema_classe), ` +
                        `ou DEMANDE à l'utilisateur la bonne localisation (lieu, institution) au lieu d'inventer.`;
                }
            }
        }
        return null;
    }

    /**
     * Extrait les références de fichiers d'une valeur de propriété parente :
     * - FileProperty/MultiFileProperty : la valeur (chaîne ou [[lien]])
     * - ObjectProperty (ex: postes) : les feuilles de type fichier
     *   (postes[].institution), en ignorant les autres champs (poste, ...)
     */
    static collectFileRefs(value: any, propConfig: any, out: string[] = []): string[] {
        if (value == null || !propConfig) return out;
        const isFileType = (t?: string) => t === 'FileProperty' || t === 'MultiFileProperty';

        if (isFileType(propConfig.type)) {
            const vals = Array.isArray(value) ? value : [value];
            for (const v of vals) {
                if (typeof v === 'string') {
                    const m = v.match(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/);
                    out.push((m ? m[1] : v).trim());
                }
            }
        } else if (propConfig.properties) {
            const nested = Object.entries<any>(propConfig.properties)
                .filter(([k, pc]) => isFileType(pc.type))
                .map(([k]) => k);
            const walk = (v: any) => {
                if (Array.isArray(v)) { v.forEach(walk); return; }
                if (v && typeof v === 'object') {
                    for (const k of nested) {
                        AgentService.collectFileRefs(v[k], propConfig.properties[k], out);
                    }
                }
            };
            walk(value);
        }
        return out;
    }

    /**
     * Une question "de conversation" (salutations, remerciements) n'a pas
     * besoin de recherche dans le vault : pas de rappel pour celles-là.
     */
    private isChitChat(text: string): boolean {
        const t = text.trim().toLowerCase();
        if (t.split(/\s+/).length < 3) return true;
        return /^(bonjour|salut|hello|merci|coucou)\b/.test(t);
    }

    /**
     * Boucle agent : envoie l'historique au modèle, exécute les tools
     * demandés, renvoie leurs résultats, recommence jusqu'à la réponse
     * finale (ou limite d'itérations).
     *
     * Garde-fous d'investigation (une seule relance au total) :
     *  a) "recherche d'abord" : réponse sans AUCUN tool sur une question
     *     factuelle → rappel injecté + second passage — sinon le modèle
     *     répond "je n'ai pas accès aux données" sans même chercher ;
     *  b) "creuse plus" : réponse qui AFFIRME une absence après moins de
     *     2 tool_calls → rappel d'itérer (noms des fiches trouvées, poste
     *     demandé, fiches liées) — sinon le modèle conclut "pas dans le
     *     vault" sans avoir ouvert les fiches pertinentes.
     *
     * @returns le texte final de l'assistant
     */
    async runAgentLoop(
        ollama: { chat: (messages: any[], options?: any) => Promise<any> },
        messages: any[],
        onToken?: (t: string) => void,
        signal?: AbortSignal
    ): Promise<string> {
        const MAX_ITERATIONS = 8;
        this.lastReferencedPaths = [];
        let toolsUsed = false;
        let toolCallCount = 0;
        let reminded = false;
        // Historique hérité (sessions précédentes) : arguments chaîne → objet
        sanitizeMessagesInPlace(messages);
        for (let i = 0; i < MAX_ITERATIONS; i++) {
            const response = await ollama.chat(messages, {
                tools: this.getTools(),
                onToken,
                signal
            });

            if (response.tool_calls?.length) {
                toolsUsed = true;
                console.log(`[AgentCRM] itération ${i + 1} : ${response.tool_calls.length} tool_call(s) demandé(s)`);
                // Arguments en OBJET dans l'historique : Ollama rejette en
                // HTTP 400 les tool_calls dont arguments est une chaîne JSON
                messages.push({
                    role: 'assistant',
                    content: response.content || '',
                    tool_calls: normalizeToolCalls(response.tool_calls)
                });
                for (const toolCall of response.tool_calls) {
                    // Ollama renvoie arguments en objet (non-streaming) ou en
                    // chaîne JSON (fragmenté en streaming) : gérer les deux
                    const rawArgs = toolCall.function?.arguments;
                    const args: any = parseToolArgs(rawArgs);
                    console.log(
                        `[AgentCRM] tool ${toolCall.function.name} | args bruts (${typeof rawArgs}) :`,
                        rawArgs, '| parsés :', JSON.stringify(args)
                    );
                    const result = await this.executeTool(toolCall.function.name, args);
                    toolCallCount++;
                    console.log(`[AgentCRM] résultat ${toolCall.function.name} (${result.length} car.) :`, result.slice(0, 300));
                    messages.push({ role: 'tool', content: result, tool_name: toolCall.function.name });
                }
                continue;
            }
            console.log(`[AgentCRM] itération ${i + 1} : réponse finale (${response.content?.length ?? 0} car.)`);

            // Garde-fous "investigation" (une seule relance au total) :
            //  a) réponse sans AUCUN tool : rappeler de chercher d'abord ;
            //  b) réponse qui AFFIRME UNE ABSENCE ("pas dans le vault",
            //     "ne précise pas"...) après moins de 2 tool_calls : le
            //     modèle conclut trop vite (ex: trouve l'institution TE38
            //     mais n'ouvre pas les fiches des personnes liées alors que
            //     l'une porte le poste demandé) → lui demander de creuser.
            const lastUser = [...messages].reverse().find(m => m.role === 'user');
            const factualQuestion = lastUser && !this.isChitChat(lastUser.content);
            const claimsAbsence = AgentService.claimsAbsence(response.content);
            const needsReminder = this.requireToolFirst && !reminded && factualQuestion
                && (!toolsUsed || (toolCallCount < 2 && claimsAbsence));
            if (needsReminder) {
                reminded = true;
                const hint = toolsUsed
                    ? 'Rappel : ta réponse affirme que l\'information est absente du vault après trop peu de recherches. Avant de conclure : refais des recherches avec d\'autres mots-clés — le nom exact des fiches trouvées (personnes, institutions), le poste ou rôle demandé (ex: "président"), et consulte les fiches liées mentionnées dans les résultats. Seulement si ces nouvelles recherches ne trouvent rien, confirme que l\'information ne se trouve pas dans le vault.'
                    : 'Rappel : avant de répondre à une question sur le vault, tu DOIS d\'abord utiliser l\'outil chercher avec les mots-clés pertinents. Réponds ensuite uniquement à partir des résultats trouvés. Si l\'information est absente du vault, dis simplement qu\'elle ne s\'y trouve pas.';
                messages.push({ role: 'assistant', content: response.content });
                messages.push({ role: 'user', content: hint });
                this.onRestart?.();
                continue;
            }

            messages.push({ role: 'assistant', content: response.content });
            return response.content;
        }
        return "J'ai atteint la limite d'actions pour cette requête. Reformule ou valide les actions déjà proposées.";
    }

    /**
     * La réponse affirme-t-elle qu'une information est absente du vault ?
     * (heuristique large : "pas disponible", "ne précise pas", "absent du
     * vault", "introuvable", "aucune information"...)
     */
    static claimsAbsence(text: string): boolean {
        if (!text) return false;
        const t = text.toLowerCase();
        return /pas d(?:'|e )information|aucune information|(?:est |sont )?(?:pas )?(?:disponible|précisé)|ne (?:précise|contient|figure|trouve) pas|absent(?:e)? du vault|n['’]est pas dans le vault|introuvable|je ne (?:dispose|peux) pas/.test(t);
    }
}
