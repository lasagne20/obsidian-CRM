import { ItemView, MarkdownRenderer, Modal, requestUrl, WorkspaceLeaf } from 'obsidian';
import type { AgentService, OllamaService } from 'src/Services/IA';

export const VIEW_TYPE_AI_CHAT = 'crm-ai-chat-view';

/**
 * Petit modal de confirmation pour les actions d'écriture de l'agent.
 * Réutilise le pattern AIExtractModal : l'agent propose, l'utilisateur valide.
 */
export class AgentConfirmModal extends Modal {
    constructor(app: any, private summary: string, private onResult: (ok: boolean) => void) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl('h3', { text: 'Action proposée par l\'agent' });
        contentEl.createEl('p', { text: this.summary });
        contentEl.addClass('crm-agent-confirm');

        const buttonRow = contentEl.createDiv();
        buttonRow.style.display = 'flex';
        buttonRow.style.gap = '8px';
        buttonRow.style.justifyContent = 'flex-end';

        const refuse = buttonRow.createEl('button', { text: 'Refuser' });
        refuse.onclick = () => { this.close(); this.onResult(false); };

        const accept = buttonRow.createEl('button', { text: 'Appliquer' });
        accept.addClass('mod-cta');
        accept.onclick = () => { this.close(); this.onResult(true); };
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * Fenêtre de chat IA dans le sidebar droit.
 * Mode agent : le modèle peut appeler les tools du AgentService (recherche
 * en lecture directe ; création/modification derrière une confirmation).
 */
export class AIChatView extends ItemView {
    private agent: AgentService | null = null;
    private ollama: OllamaService | null = null;
    private history: any[] = [];
    private messagesEl!: HTMLElement;
    private inputEl!: HTMLTextAreaElement;
    private sendBtn!: HTMLButtonElement;
    private webBtn!: HTMLButtonElement;
    private busy = false;
    private webEnabled = false;
    private abortController: AbortController | null = null;

    constructor(leaf: WorkspaceLeaf, private getServices: () => { agent: AgentService | null; ollama: OllamaService | null }) {
        super(leaf);
    }

    getViewType() { return VIEW_TYPE_AI_CHAT; }
    getDisplayText() { return 'Assistant CRM'; }
    getIcon() { return 'bot'; }

    /**
     * Historique partagé entre rechargements de la vue.
     */
    static persistentHistory: any[] = [];

    async onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('crm-ai-chat');

        // -- Barre d'outils : recherche web (option), réinitialisation du chat
        const header = contentEl.createDiv({ cls: 'crm-ai-chat-header' });
        this.webBtn = header.createEl('button', { cls: 'crm-ai-chat-header-btn' });
        this.updateWebBtn();
        this.webBtn.onclick = () => this.toggleWeb();
        const resetBtn = header.createEl('button', {
            text: 'Réinitialiser',
            cls: 'crm-ai-chat-header-btn crm-ai-chat-reset'
        });
        resetBtn.onclick = () => this.resetChat();

        // -- Zone messages
        this.messagesEl = contentEl.createDiv({ cls: 'crm-ai-chat-messages' });

        // -- Barre d'entrée
        const inputRow = contentEl.createDiv({ cls: 'crm-ai-chat-input-row' });
        this.inputEl = inputRow.createEl('textarea', { cls: 'crm-ai-chat-input' });
        this.inputEl.placeholder = 'Demandez au CRM… (ex: "range les notes non classées")';
        this.inputEl.rows = 3;

        this.sendBtn = inputRow.createEl('button', { text: 'Envoyer', cls: 'crm-ai-chat-send mod-cta' });
        this.sendBtn.onclick = () => {
            if (this.busy) {
                this.abortController?.abort();
                return;
            }
            this.handleSend();
        };

        this.inputEl.addEventListener('keydown', (evt) => {
            if (evt.key === 'Enter' && !evt.shiftKey) {
                evt.preventDefault();
                this.handleSend();
            }
        });

        // Restaure l'historique persistant
        this.history = AIChatView.persistentHistory;
        if (this.history.length === 0) {
            this.addMessage('assistant', 'Bonjour ! Je suis l\'assistant CRM. Je peux chercher dans le vault, créer des objets, mettre à jour des propriétés ou reclasser des fichiers — chaque modification vous sera proposée pour validation.');
        } else {
            for (const msg of this.history) {
                if (msg.role === 'user') {
                    this.addMessage('user', msg.content);
                } else if (msg.role === 'assistant') {
                    // Rendu markdown + liens cliquables (chemins persistés
                    // avec la réponse au moment de l'envoi)
                    const bubble = this.addMessage('assistant', '');
                    await this.renderAssistantRich(bubble, msg.content, msg.referenced);
                }
            }
        }
    }

    async onClose() {
        AIChatView.persistentHistory = this.history;
        this.contentEl.empty();
    }

    private async handleSend() {
        if (this.busy) return;
        const text = this.inputEl.value.trim();
        if (!text) return;

        const { agent, ollama } = this.getServices();
        if (!agent || !ollama) {
            this.addMessage('assistant', 'Les services IA ne sont pas initialisés. Activez Ollama dans les réglages du plugin et vérifiez que le serveur tourne.');
            return;
        }

        this.busy = true;
        this.inputEl.value = '';
        this.sendBtn.textContent = 'Arrêter';
        this.sendBtn.addClass('crm-ai-chat-stop');
        this.addMessage('user', text);
        this.history.push({ role: 'user', content: text });

        // Bulle de réponse en streaming
        const bubble = this.addMessage('assistant', '');
        const statusEl = this.addStatus();
        const abortController = new AbortController();
        this.abortController = abortController;

        try {
            // Confirmation utilisateur pour les écritures (mode 'confirm')
            agent.confirmAction = async (action) => {
                return new Promise<boolean>((resolve) => {
                    new AgentConfirmModal(this.app, action.summary, resolve).open();
                });
            };
            agent.onAction = (log) => { statusEl.textContent = log; };
            // L'agent refait un passage après un rappel "cherche d'abord" :
            // on repart d'une bulle vide pour ne pas afficher la 1re réponse
            agent.onRestart = () => { bubble.textContent = ''; };

            const systemPrompt =
                'Tu es l\'assistant CRM d\'un vault Obsidian piloté par le plugin markdown-crm. ' +
                'TES SEULES SOURCES D\'INFORMATION SONT LES TOOLS : pour toute question sur une personne, un lieu, une institution, une note ou un historique du vault, ' +
                'tu DOIS appeler l\'outil chercher AVANT de répondre — ne réponds JAMAIS de tête et ne prétends jamais ne pas avoir accès aux données. ' +
                'STRATÉGIE D\'INVESTIGATION : décompose la question en plusieurs recherches. Pour un rôle ou un poste (ex: "qui est le président de TE38 ?"), cherche à la fois le nom de l\'institution ET les fiches des personnes liées : les postes sont stockés dans les fiches Personne (postes[].poste), pas dans la fiche de l\'institution. ' +
                'Si un résultat mentionne d\'autres fiches (noms de personnes, institutions, liens [[...]]), fais d\'autres recherches sur ces noms pour en extraire les détails AVANT de conclure. ' +
                'Si après plusieurs recherches les résultats ne contiennent pas la réponse, dis clairement que l\'information n\'est pas dans le vault — sans JAMAIS renvoyer vers un site web externe ou suggérer de contacter quelqu\'un. ' +
                'CRÉATION D\'OBJETS : consulte schema_classe d\'abord ; l\'outil creer_objet exige que le parent (lieu, institution) existe dans le vault et soit fourni dans proprietes, sinon la création est refusée — vérifie les parents avec chercher et crée-les d\'abord si besoin. ' +
                'S\'il manque une information (nom, localisation, type d\'établissement), DEMANDE-la à l\'utilisateur plutôt que de l\'inventer ou de créer une fiche incomplète. ' +
                (this.webEnabled
                    ? 'La recherche web est ACTIVÉE : tu peux utiliser chercher_web pour compléter des informations manquantes (adresse, site web, type d\'établissement...), puis repropose la création avec les infos trouvées. '
                    : '') +
                'Intègre les noms des objets du vault naturellement dans ta phrase (nom de fichier exact, sans extension ni chemin) : ils deviennent automatiquement cliquables. Ne mentionne JAMAIS de chemin de fichier, de nom de fichier .md ou de "fiche accessible ici" dans tes réponses — juste le nom. ' +
                'Toute création ou modification DOIT passer par les tools fournis (creer_objet, maj_propriete, ranger) : ' +
                'ne demande jamais à l\'utilisateur d\'éditer les fichiers à la main. ' +
                'Réponds en français, de façon concise.';

            const messages = [
                { role: 'system', content: systemPrompt },
                ...this.history
            ];

            const finalText = await agent.runAgentLoop(ollama, messages, (token: string) => {
                bubble.textContent += token;
                this.scrollToBottom();
            }, abortController.signal);

            // runAgentLoop pousse la réponse finale dans messages ; on
            // synchronise l'historique de la vue (sans le prompt système)
            this.history = messages.slice(1);
            // Chemins CRM touchés pendant la boucle : wikilinks cliquables
            // dans la réponse, persistés avec le message pour la restauration
            const referenced = [...agent.lastReferencedPaths];
            const lastMsg = this.history[this.history.length - 1];
            if (lastMsg && lastMsg.role === 'assistant') {
                lastMsg.referenced = referenced;
            }
            AIChatView.persistentHistory = this.history;

            // Remplace le streaming brut par le rendu markdown + liens
            await this.renderAssistantRich(bubble, finalText || bubble.textContent || '', referenced);
        } catch (error: any) {
            if (abortController.signal.aborted) {
                bubble.textContent = 'Interruption.';
                // Conserver la question dans l'historique, pas la réponse vide
            } else {
                bubble.textContent = `Erreur : ${error.message}`;
            }
        } finally {
            statusEl.remove();
            this.busy = false;
            this.abortController = null;
            this.sendBtn.textContent = 'Envoyer';
            this.sendBtn.removeClass('crm-ai-chat-stop');
            this.scrollToBottom();
        }
    }

    /** Recherche web : toggle on/off, injecte l'implémentation dans l'agent */
    private toggleWeb(): void {
        this.webEnabled = !this.webEnabled;
        const { agent } = this.getServices();
        if (agent) {
            agent.webSearch = this.webEnabled ? (q) => this.duckDuckGoSearch(q) : undefined;
        }
        this.updateWebBtn();
    }

    private updateWebBtn(): void {
        this.webBtn.textContent = this.webEnabled ? 'Web : ON' : 'Web : off';
        this.webBtn.toggleClass('crm-ai-chat-web-on', this.webEnabled);
    }

    /** Vide l'historique de la conversation (persistant inclus) */
    private resetChat(): void {
        if (this.busy) {
            this.abortController?.abort();
        }
        this.history = [];
        AIChatView.persistentHistory = [];
        this.messagesEl.empty();
        this.addMessage('assistant', 'Bonjour ! Je suis l\'assistant CRM. Je peux chercher dans le vault, créer des objets, mettre à jour des propriétés ou reclasser des fichiers — chaque modification vous sera proposée pour validation.');
    }

    /**
     * Recherche web via DuckDuckGo (HTML, sans clé API). requestUrl d'Obsidian
     * contourne les restrictions CORS de l'renderer.
     */
    private async duckDuckGoSearch(requete: string): Promise<string> {
        if (!requete) {
            return JSON.stringify({ error: 'requete manquante' });
        }
        try {
            const res = await requestUrl({
                url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(requete)}`,
                method: 'GET'
            });
            const html = res.text;
            const results: any[] = [];
            const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
            let m: RegExpExecArray | null;
            while ((m = linkRe.exec(html)) !== null && results.length < 5) {
                let href = m[1];
                const uddg = href.match(/[?&]uddg=([^&]+)/);
                if (uddg) { href = decodeURIComponent(uddg[1]); }
                if (!href.startsWith('http')) continue;
                const title = m[2]
                    .replace(/<[^>]*>/g, '')
                    .replace(/&amp;/g, '&')
                    .replace(/&#x27;/g, "'")
                    .replace(/&quot;/g, '"')
                    .replace(/&#39;/g, "'")
                    .trim();
                results.push({ titre: title, url: href });
            }
            if (!results.length) {
                return JSON.stringify({ resultats: [], total: 0, suggestion: 'Aucun résultat web. Reformule la requête.' });
            }
            console.log(`[AgentCRM] chercher_web "${requete}" : ${results.length} résultat(s)`);
            return JSON.stringify({ resultats: results, total: results.length });
        } catch (e: any) {
            console.warn('[AgentCRM] chercher_web a échoué :', e?.message);
            return JSON.stringify({ error: `Recherche web indisponible : ${e?.message}` });
        }
    }

    private addMessage(role: 'user' | 'assistant', content: string): HTMLElement {
        const msg = this.messagesEl.createDiv({ cls: `crm-ai-chat-msg crm-ai-chat-${role}` });
        msg.textContent = content;
        this.scrollToBottom();
        return msg;
    }

    /**
     * Rendu enrichi d'une réponse de l'assistant : markdown (gras, listes,
     * liens) via MarkdownRenderer, avec les noms de fichiers CRM référencés
     * convertis en wikilinks [[chemin|nom]] — cliquables, ils ouvrent la
     * fiche dans Obsidian.
     */
    private async renderAssistantRich(el: HTMLElement, text: string, paths?: string[]): Promise<void> {
        let md = text || '';
        if (paths?.length) {
            for (const p of paths) {
                const base = (p.split('/').pop() || '').replace(/\.md$/, '');
                // Déjà wrappé en wikilink (le modèle en émet parfois) : passer
                if (!base || md.includes(`[[${p}`)) continue;
                md = md.split(base).join(`[[${p}|${base}]]`);
            }
        }
        el.empty();
        el.addClass('markdown-rendered');
        this.attachLinkHandler(el);
        try {
            await MarkdownRenderer.render(this.app, md, el, '', this);
        } catch (e) {
            console.warn('[AgentCRM] rendu markdown impossible, affichage brut :', e);
            el.textContent = text;
        }
    }

    /**
     * MarkdownRenderer.render hors d'un markdown-preview-view produit des
     * ancres a.internal-link stylées mais SANS handler de clic (Obsidian ne
     * cible que ses propres conteneurs). On ouvre donc les liens nous-mêmes :
     * wikilinks → openLinkText, liens http → navigateur.
     */
    private attachLinkHandler(el: HTMLElement): void {
        if ((el as any).__crmLinkHandler) return;
        (el as any).__crmLinkHandler = true;
        el.addEventListener('click', (evt) => {
            const anchor = (evt.target as HTMLElement)?.closest?.('a');
            if (!anchor) return;
            if (anchor.hasClass('internal-link')) {
                const href = anchor.getAttribute('data-href') || anchor.getAttribute('href');
                if (href) {
                    evt.preventDefault();
                    // openLinkText vit sur workspace (pas sur app)
                    this.app.workspace.openLinkText(href, '', false);
                }
            } else {
                const href = anchor.getAttribute('href') || '';
                if (href.startsWith('http')) {
                    evt.preventDefault();
                    window.open(href, '_blank');
                }
            }
        });
    }

    private addStatus(): HTMLElement {
        const status = this.messagesEl.createDiv({ cls: 'crm-ai-chat-status' });
        this.scrollToBottom();
        return status;
    }

    private scrollToBottom() {
        this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }
}
