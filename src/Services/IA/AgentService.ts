import { Vault } from 'markdown-crm';

/**
 * Definition of a tool exposed to the model (Ollama/OpenAI format)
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
 * How write actions are applied:
 * - 'confirm': every write asks the user for confirmation
 * - 'auto'   : the agent writes directly (trust granted)
 */
export type WriteMode = 'confirm' | 'auto';

/**
 * Tool_call arguments: Ollama returns a JSON string (accumulated while
 * streaming) or an object (non-streaming). The /api/chat API REJECTS
 * with HTTP 400 "Value looks like object, but can't find closing '}'
 * symbol" any history where function.arguments is a string: arguments
 * must always be sent back as an object.
 */
function parseToolArgs(raw: any): any {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch {
        // Truncated/malformed arguments: empty object rather than a 400
        // on the next turn
        console.warn('[AgentCRM] unreadable tool_call arguments (invalid JSON), replaced with {}:', raw);
        return {};
    }
}

/**
 * tool_calls normalized for the history sent back to Ollama:
 * arguments converted to an object, streaming fragments consolidated.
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
 * Sanitize a history in place: assistant messages whose tool_calls have
 * string arguments (previous chat sessions, non-streaming answers) are
 * converted to objects so the next request is not rejected by Ollama.
 */
function sanitizeMessagesInPlace(messages: any[]): void {
    for (const m of messages) {
        if (m?.role === 'assistant' && Array.isArray(m.tool_calls)) {
            m.tool_calls = normalizeToolCalls(m.tool_calls);
        }
    }
}

/**
 * Conversational agent wired to the markdown-crm API.
 *
 * Class consistency guaranteed: every write goes through
 * vault.createFile / classe.updatePropertyValue / classe.update, so the
 * processes (renaming, folder placement, defaultValue...) run normally.
 * The model NEVER touches the files directly.
 */
export class AgentService {
    private vault: Vault;
    private classNames: string[];
    private writeMode: WriteMode = 'confirm';
    /** Require at least one search (tool) before any answer (default: yes) */
    private requireToolFirst = true;

    /** Optional callback: the host confirms a write action (true = execute) */
    public confirmAction?: (action: { tool: string; summary: string; args: any }) => Promise<boolean>;

    /** Optional callback: trace of executed actions (UI display) */
    public onAction?: (log: string) => void;

    /** Optional callback: the answer bubble must be reset
     *  (the agent reruns after a "search first" reminder) */
    public onRestart?: () => void;

    /**
     * Paths of the CRM files touched during the last runAgentLoop
     * (chercher results, maj_propriete/ranger/creer_objet targets).
     * The host (AIChatView) uses them to turn names cited in the final
     * answer into clickable links to the files.
     */
    public lastReferencedPaths: string[] = [];

    /**
     * Optional web search: when provided (enabled in the chat), the
     * chercher_web tool is exposed to the model to complete missing
     * information (address, website, type of establishment...).
     * Injected by the host to avoid a direct dependency on the Obsidian
     * API here.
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
     * Tool definitions in the Ollama format (schema injected into the model)
     */
    getTools(): AgentTool[] {
        const tools: AgentTool[] = [
            {
                name: 'lister_classes',
                description: 'Lists the CRM classes available in the vault.',
                parameters: { type: 'object', properties: {} }
            },
            {
                name: 'schema_classe',
                description: "Returns a class's schema (properties, types, allowed options) to create or modify a valid object.",
                parameters: {
                    type: 'object',
                    properties: {
                        classe: { type: 'string', description: 'Name of the class (e.g. Personne)' }
                    },
                    required: ['classe']
                }
            },
            {
                name: 'chercher',
                description: 'Searches vault files by keyword (file name, metadata properties). Returns path + metadata.',
                parameters: {
                    type: 'object',
                    properties: {
                        requete: { type: 'string', description: 'Keyword to search for' },
                        classe: { type: 'string', description: 'Filter on a CRM class (optional)' },
                        limite: { type: 'number', description: 'Max number of results (default 20)' }
                    },
                    required: ['requete']
                }
            },
            {
                name: 'creer_objet',
                description: 'Creates a new CRM object (file with class frontmatter, onCreate processes: renaming, folder placement). Ask for schema_classe first to get valid properties.',
                parameters: {
                    type: 'object',
                    properties: {
                        classe: { type: 'string', description: 'Name of the class' },
                        nom: { type: 'string', description: 'Name of the file to create' },
                        proprietes: { type: 'object', description: 'Initial properties {name: value}' }
                    },
                    required: ['classe', 'nom']
                }
            },
            {
                name: 'maj_propriete',
                description: "Updates the value of a property of an existing CRM object (triggers the onPropertyChange processes).",
                parameters: {
                    type: 'object',
                    properties: {
                        chemin: { type: 'string', description: 'Path of the file in the vault' },
                        propriete: { type: 'string', description: 'Name of the property' },
                        valeur: { type: 'string', description: 'New value' }
                    },
                    required: ['chemin', 'propriete', 'valeur']
                }
            },
            {
                name: 'ranger',
                description: 'Recalculates the filing of a CRM object: renaming per the processes, placement in its parent\u2019s folder ("Refresh record").',
                parameters: {
                    type: 'object',
                    properties: {
                        chemin: { type: 'string', description: 'Path of the file in the vault' }
                    },
                    required: ['chemin']
                }
            }
        ];
        if (this.webSearch) {
            tools.push({
                name: 'chercher_web',
                description: 'Searches the web (title + URL of the results). Use it to complete missing vault information: address, website, type of establishment, news...',
                parameters: {
                    type: 'object',
                    properties: {
                        requete: { type: 'string', description: 'Web search query' }
                    },
                    required: ['requete']
                }
            });
        }
        return tools;
    }

    /**
     * Execute a tool called by the model. Returns a string (content of
     * the role:tool message sent back to the model).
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
                    return JSON.stringify({ error: 'Web search disabled.' });
                }
                try {
                    return await this.webSearch(args.requete);
                } catch (e: any) {
                    return JSON.stringify({ error: `Web search unavailable: ${e?.message}` });
                }

            default:
                // Unknown tool or empty name (degraded function calling):
                // list the tools and their expected arguments so the model
                // can correct itself on the next turn instead of insisting
                return JSON.stringify({
                    error: `Unknown tool or missing name: "${name}". Available tools: ` +
                        this.getTools()
                            .map((t) => `${t.name}(${(t.parameters.required || Object.keys(t.parameters.properties)).join(', ')})`)
                            .join(' ; ') +
                        '. Use exactly these names and arguments.'
                });
        }
    }

    // ---------- Tool implementations ----------

    private async toolSchemaClasse(className: string): Promise<string> {
        try {
            const factory = (this.vault as any).getDynamicClassFactory?.();
            const config = await factory?.getClassConfig?.(className);
            if (!config) {
                return JSON.stringify({ error: `Unknown class: ${className}. Use lister_classes.` });
            }
            // Simplified schema: name, type, options, linked classes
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
            return JSON.stringify({ error: 'missing query' });
        }
        const limit = Math.min(limite || 20, 50);
        // Robust search: the model phrases its queries in natural
        // keywords ("saint pierre de mesage" with spaces) while the vault
        // writes "Saint-Pierre-de-Mésage" with hyphens and accents. A
        // plain includes() fails: normalize case, accents and separators,
        // then match the whole phrase OR all the significant words (AND).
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

                // Metadata via the adapter (Obsidian cache)
                let metadata: any = {};
                try {
                    metadata = await (this.vault as any).app?.getMetadata?.(file) || {};
                } catch (e) {
                    metaErrors++;
                    if (metaErrors === 1) {
                        console.warn('[AgentCRM] getMetadata failed for', file.path, e);
                    }
                    /* no metadata */
                }

                const classeValue = metadata['classe'] || metadata['Classe'];
                if (classe && String(classeValue || '').toLowerCase() !== String(classe).toLowerCase()) {
                    continue;
                }

                let metaMatch = false;
                for (const [, value] of Object.entries<any>(metadata)) {
                    // Nested values (e.g. postes[].poste = "Maire") are
                    // serialized so they get searched too
                    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
                    if (serialized && matches(AgentService.normalizeSearch(serialized))) {
                        metaMatch = true;
                        break;
                    }
                }

                if (nameMatch || metaMatch) {
                    console.log(`[AgentCRM]   match ${nameMatch ? '(name)' : '(metadata)'}: ${file.path}`);
                    this.lastReferencedPaths.push(file.path);
                    results.push({
                        chemin: file.path,
                        classe: classeValue,
                        // brief values to stay within the model's context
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
                // Guide the model: a too long query / full sentence can
                // yield nothing; invite it to retry with keywords
                return JSON.stringify({
                    resultats: [],
                    total: 0,
                    suggestion: 'No result. Try again with shorter, distinct keywords (e.g. a family name, a city), or several separate searches.'
                });
            }
            console.log(`[AgentCRM] chercher: ${scanned} file(s) scanned${metaErrors ? `, ${metaErrors} metadata error(s)` : ''}, ${results.length} result(s)`);
            return JSON.stringify({ resultats: results, total: results.length });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    /**
     * Normalize a string for search: lowercase, no accents, separators
     * (- _ . etc.) replaced with spaces, single spaces.
     * "Saint-Pierre-de-Mésage" and "saint pierre de mesage" become
     * identical.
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

    /** Stop words ignored in word-based matching (sentence queries) */
    static readonly SEARCH_STOPWORDS: Set<string> = new Set([
        'de', 'la', 'le', 'les', 'du', 'des', 'et', 'a', 'au', 'aux', 'en',
        'un', 'une', 'qui', 'que', 'quoi', 'est', 'sont', 'dans', 'pour',
        'sur', 'avec', 'ou', 'the', 'of', 'is'
    ]);

    private async toolCreerObjet(classe: string, nom: string, proprietes: any): Promise<string> {
        if (!this.classNames.includes(classe)) {
            return JSON.stringify({ error: `Unknown class: ${classe}. Use lister_classes.` });
        }
        if (!nom) {
            return JSON.stringify({ error: 'missing name' });
        }

        // Filing: a note without a valid parent stays at the root instead
        // of being placed in its folder (Institution without a Lieu,
        // Personne without an institution). Refuse BEFORE the
        // confirmation, with an instruction the model can follow (ask the
        // user / create the parent).
        const parentError = await this.validateParentForCreation(classe, proprietes);
        if (parentError) {
            return JSON.stringify({ error: parentError });
        }

        const allowed = await this.confirmWrite('creer_objet', `Create ${classe} "${nom}"`, { classe, nom, proprietes });
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'The user refused the creation.' });
        }

        try {
            const constructor = (this.vault as any).getClasseFromName?.(classe);
            if (!constructor) {
                return JSON.stringify({ error: `Constructor not found for ${classe}` });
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
            return JSON.stringify({ error: 'missing path or property' });
        }

        const allowed = await this.confirmWrite(
            'maj_propriete',
            `${chemin}: ${propriete} = ${String(valeur).slice(0, 80)}`,
            { chemin, propriete, valeur }
        );
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'The user refused the modification.' });
        }

        try {
            const classe = await (this.vault as any).getFromFile?.({ path: chemin });
            if (!classe) {
                return JSON.stringify({ error: `File not found or not a CRM object: ${chemin}` });
            }
            await classe.updatePropertyValue(propriete, valeur);
            const newPath = classe.getPath();
            this.lastReferencedPaths.push(newPath || chemin);
            return JSON.stringify({
                ok: true,
                chemin: newPath || chemin,
                note: newPath !== chemin ? 'The file was renamed/moved by the processes.' : undefined
            });
        } catch (error: any) {
            return JSON.stringify({ error: error.message });
        }
    }

    private async toolRanger(chemin: string): Promise<string> {
        if (!chemin) {
            return JSON.stringify({ error: 'missing path' });
        }
        const allowed = await this.confirmWrite('ranger', `Refresh record ${chemin}`, { chemin });
        if (!allowed) {
            return JSON.stringify({ refused: true, message: 'The user refused the operation.' });
        }
        try {
            const classe = await (this.vault as any).getFromFile?.({ path: chemin });
            if (!classe) {
                return JSON.stringify({ error: `File not found or not a CRM object: ${chemin}` });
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
     * Validate that a creation can be filed: when the class has a
     * configured parent (parents/parent), at least one parent property
     * must be provided AND reference an existing vault file. Returns an
     * error message guiding the model (ask the user / create the
     * parent), or null when the creation can proceed.
     */
    private async validateParentForCreation(classe: string, proprietes: any): Promise<string | null> {
        const factory = (this.vault as any).getDynamicClassFactory?.();
        const config = await factory?.getClassConfig?.(classe);
        if (!config) return null; // config unreachable: let it through

        const parentProps: string[] = [];
        if (Array.isArray(config.parents)) {
            parentProps.push(...config.parents.map((p: any) => p?.property).filter(Boolean));
        } else if (config.parent?.property) {
            parentProps.push(config.parent.property);
        }
        if (!parentProps.length) return null; // class without a parent: nothing to validate

        const isEmpty = (v: any) =>
            v === undefined || v === null || v === '' ||
            (Array.isArray(v) && v.length === 0);
        const provided = parentProps.filter((p) => !isEmpty(proprietes?.[p]));
        if (!provided.length) {
            return `The class ${classe} must be attached to a parent (${parentProps.join(' or ')}) to be filed in its folder — otherwise the note would stay at the vault root. ` +
                `If you do not have this information, ASK the user instead of creating an incomplete note. ` +
                `When the parent is known, pass it in proprietes as a link [[name of the existing file]].`;
        }

        // Every file-type reference (direct or nested in an
        // ObjectProperty, e.g. postes[].institution) must exist in the vault
        const files = await this.vault.listFiles();
        const existing = new Set(
            files.map((f: any) => AgentService.normalizeSearch((f.path.split('/').pop() || '').replace(/\.md$/, '')))
        );
        for (const p of provided) {
            const refs = AgentService.collectFileRefs(proprietes[p], config.properties?.[p]);
            for (const ref of refs) {
                const n = AgentService.normalizeSearch(ref.replace(/\.md$/, ''));
                if (!existing.has(n)) {
                    return `The parent "${ref}" (${p}) does not exist in the vault: the note would be misfiled. ` +
                        `Create this parent first with creer_objet (after schema_classe), ` +
                        `or ASK the user for the correct location (lieu, institution) instead of inventing it.`;
                }
            }
        }
        return null;
    }

    /**
     * Extract the file references from a parent property value:
     * - FileProperty/MultiFileProperty: the value (string or [[link]])
     * - ObjectProperty (e.g. postes): the file-type leaves
     *   (postes[].institution), ignoring the other fields (poste, ...)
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
     * A "conversational" question (greetings, thanks) does not need a
     * vault search: no reminder for those.
     */
    private isChitChat(text: string): boolean {
        const t = text.trim().toLowerCase();
        if (t.split(/\s+/).length < 3) return true;
        return /^(bonjour|salut|hello|hi|hey|merci|coucou|thanks|thank you)\b/.test(t);
    }

    /**
     * Agent loop: send the history to the model, execute the requested
     * tools, return their results, repeat until the final answer (or
     * the iteration limit).
     *
     * Investigation guardrails (a single reminder in total):
     *  a) "search first": an answer with NO tool at all on a factual
     *     question → reminder injected + second pass — otherwise the
     *     model answers "I have no access to the data" without even
     *     searching;
     *  b) "dig deeper": an answer that CLAIMS an absence after fewer
     *     than 2 tool_calls → reminder to iterate (names of the found
     *     notes, requested position, linked notes) — otherwise the
     *     model concludes "not in the vault" without having opened the
     *     relevant notes.
     *
     * @returns the assistant's final text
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
        // Inherited history (previous sessions): string args → object
        sanitizeMessagesInPlace(messages);
        for (let i = 0; i < MAX_ITERATIONS; i++) {
            const response = await ollama.chat(messages, {
                tools: this.getTools(),
                onToken,
                signal
            });

            if (response.tool_calls?.length) {
                toolsUsed = true;
                console.log(`[AgentCRM] iteration ${i + 1}: ${response.tool_calls.length} tool_call(s) requested`);
                // Arguments as OBJECTS in the history: Ollama rejects with
                // HTTP 400 any tool_call whose arguments are a JSON string
                messages.push({
                    role: 'assistant',
                    content: response.content || '',
                    tool_calls: normalizeToolCalls(response.tool_calls)
                });
                for (const toolCall of response.tool_calls) {
                    // Ollama returns arguments as an object (non-streaming)
                    // or as a JSON string (fragmented while streaming):
                    // handle both
                    const rawArgs = toolCall.function?.arguments;
                    const args: any = parseToolArgs(rawArgs);
                    console.log(
                        `[AgentCRM] tool ${toolCall.function.name} | raw args (${typeof rawArgs}):`,
                        rawArgs, '| parsed:', JSON.stringify(args)
                    );
                    const result = await this.executeTool(toolCall.function.name, args);
                    toolCallCount++;
                    console.log(`[AgentCRM] result ${toolCall.function.name} (${result.length} chars):`, result.slice(0, 300));
                    messages.push({ role: 'tool', content: result, tool_name: toolCall.function.name });
                }
                continue;
            }
            console.log(`[AgentCRM] iteration ${i + 1}: final answer (${response.content?.length ?? 0} chars)`);

            // Investigation guardrails (a single reminder in total):
            //  a) answer with NO tool at all: remind to search first;
            //  b) answer that CLAIMS AN ABSENCE ("not in the vault",
            //     "does not specify"...) after fewer than 2 tool_calls:
            //     the model concludes too fast (e.g. finds the TE38
            //     institution but does not open the linked persons' notes
            //     although one holds the requested position) → ask it
            //     to dig deeper.
            const lastUser = [...messages].reverse().find(m => m.role === 'user');
            const factualQuestion = lastUser && !this.isChitChat(lastUser.content);
            const claimsAbsence = AgentService.claimsAbsence(response.content);
            const needsReminder = this.requireToolFirst && !reminded && factualQuestion
                && (!toolsUsed || (toolCallCount < 2 && claimsAbsence));
            if (needsReminder) {
                reminded = true;
                const hint = toolsUsed
                    ? 'Reminder: your answer claims the information is missing from the vault after too few searches. Before concluding: search again with other keywords — the exact name of the found notes (people, institutions), the requested position or role (e.g. "president"), and open the linked notes mentioned in the results. Only if these new searches find nothing, confirm that the information is not in the vault.'
                    : 'Reminder: before answering a question about the vault, you MUST first use the chercher tool with relevant keywords. Then answer only from the results found. If the information is missing from the vault, simply say it is not there.';
                messages.push({ role: 'assistant', content: response.content });
                messages.push({ role: 'user', content: hint });
                this.onRestart?.();
                continue;
            }

            messages.push({ role: 'assistant', content: response.content });
            return response.content;
        }
        return 'I reached the action limit for this request. Reformulate or validate the already proposed actions.';
    }

    /**
     * Does the answer claim that information is missing from the vault?
     * (broad heuristic: "not available", "does not specify", "absent
     * from the vault", "not found", "no information"... — French and
     * English phrasings, as the model answers in the user's language)
     */
    static claimsAbsence(text: string): boolean {
        if (!text) return false;
        const t = text.toLowerCase();
        return /pas d(?:'|e )information|aucune information|(?:est |sont )?(?:pas )?(?:disponible|précisé)|ne (?:précise|contient|figure|trouve) pas|absent(?:e)? du vault|n['’]est pas dans le vault|introuvable|je ne (?:dispose|peux) pas|no information|not (?:available|specified|mentioned|found|in the vault)|cannot (?:find|locate|determine)|unavailable|unspecified|no results?|isn['’]t in the vault/.test(t);
    }
}
