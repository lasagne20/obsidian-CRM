import { ItemView, MarkdownRenderer, Modal, requestUrl, WorkspaceLeaf } from 'obsidian';
import type { AgentService, OllamaService } from 'src/Services/IA';
import { t } from 'src/i18n';

export const VIEW_TYPE_AI_CHAT = 'crm-ai-chat-view';

/**
 * Small confirmation modal for the agent's write actions.
 * Reuses the AIExtractModal pattern: the agent proposes, the user validates.
 */
export class AgentConfirmModal extends Modal {
    constructor(app: any, private summary: string, private onResult: (ok: boolean) => void) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl('h3', { text: t('aiChat.confirmTitle') });
        contentEl.createEl('p', { text: this.summary });
        contentEl.addClass('crm-agent-confirm');

        const buttonRow = contentEl.createDiv('crm-flex-end-row');

        const refuse = buttonRow.createEl('button', { text: t('aiChat.refuse') });
        refuse.onclick = () => { this.close(); this.onResult(false); };

        const accept = buttonRow.createEl('button', { text: t('aiChat.apply') });
        accept.addClass('mod-cta');
        accept.onclick = () => { this.close(); this.onResult(true); };
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * AI chat view in the right sidebar.
 * Agent mode: the model can call the AgentService tools (direct read
 * searches; creation/modification behind a confirmation).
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
    getDisplayText() { return t('aiChat.viewTitle'); }
    getIcon() { return 'bot'; }

    /**
     * History shared across view reloads.
     */
    static persistentHistory: any[] = [];

    async onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('crm-ai-chat');

        // -- Toolbar: web search (optional), chat reset
        const header = contentEl.createDiv({ cls: 'crm-ai-chat-header' });
        this.webBtn = header.createEl('button', { cls: 'crm-ai-chat-header-btn' });
        this.updateWebBtn();
        this.webBtn.onclick = () => this.toggleWeb();
        const resetBtn = header.createEl('button', {
            text: t('aiChat.reset'),
            cls: 'crm-ai-chat-header-btn crm-ai-chat-reset'
        });
        resetBtn.onclick = () => this.resetChat();

        // -- Messages area
        this.messagesEl = contentEl.createDiv({ cls: 'crm-ai-chat-messages' });

        // -- Input bar
        const inputRow = contentEl.createDiv({ cls: 'crm-ai-chat-input-row' });
        this.inputEl = inputRow.createEl('textarea', { cls: 'crm-ai-chat-input' });
        this.inputEl.placeholder = t('aiChat.placeholder');
        this.inputEl.rows = 3;

        this.sendBtn = inputRow.createEl('button', { text: t('aiChat.send'), cls: 'crm-ai-chat-send mod-cta' });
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

        // Restore the persistent history
        this.history = AIChatView.persistentHistory;
        if (this.history.length === 0) {
            this.addMessage('assistant', t('aiChat.welcome'));
        } else {
            for (const msg of this.history) {
                if (msg.role === 'user') {
                    this.addMessage('user', msg.content);
                } else if (msg.role === 'assistant') {
                    // Markdown rendering + clickable links (paths
                    // persisted with the answer at send time)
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
            this.addMessage('assistant', t('aiChat.notInitialized'));
            return;
        }

        this.busy = true;
        this.inputEl.value = '';
        this.sendBtn.textContent = t('aiChat.stop');
        this.sendBtn.addClass('crm-ai-chat-stop');
        this.addMessage('user', text);
        this.history.push({ role: 'user', content: text });

        // Streaming answer bubble
        const bubble = this.addMessage('assistant', '');
        const statusEl = this.addStatus();
        const abortController = new AbortController();
        this.abortController = abortController;

        try {
            // User confirmation for writes ('confirm' mode)
            agent.confirmAction = async (action) => {
                return new Promise<boolean>((resolve) => {
                    new AgentConfirmModal(this.app, action.summary, resolve).open();
                });
            };
            agent.onAction = (log) => { statusEl.textContent = log; };
            // The agent reruns after a "search first" reminder: start
            // from an empty bubble so the first answer is not shown
            agent.onRestart = () => { bubble.textContent = ''; };

            const systemPrompt =
                'You are the CRM assistant of an Obsidian vault driven by the markdown-crm plugin. ' +
                'YOUR ONLY SOURCES OF INFORMATION ARE THE TOOLS: for any question about a person, a place, an institution, a note or a history in the vault, ' +
                'you MUST call the chercher tool BEFORE answering — never answer from memory and never pretend you have no access to the data. ' +
                'INVESTIGATION STRATEGY: break the question into several searches. For a role or position (e.g. "who is the president of TE38?"), search both the institution name AND the linked people\'s notes: positions are stored in the Personne notes (postes[].poste), not in the institution\'s note. ' +
                'If a result mentions other notes (person names, institutions, [[...]] links), run further searches on those names to extract their details BEFORE concluding. ' +
                'If after several searches the results do not contain the answer, state clearly that the information is not in the vault — NEVER point to an external website or suggest contacting anyone. ' +
                'OBJECT CREATION: consult schema_classe first; the creer_objet tool requires the parent (lieu, institution) to exist in the vault and to be provided in proprietes, otherwise the creation is refused — check parents with chercher and create them first if needed. ' +
                'If a piece of information is missing (name, location, type of establishment), ASK the user for it instead of inventing it or creating an incomplete note. ' +
                (this.webEnabled
                    ? 'Web search is ENABLED: you can use chercher_web to complete missing information (address, website, type of establishment...), then offer the creation again with the found information. '
                    : '') +
                'Integrate the vault object names naturally into your sentences (exact file name, without extension or path): they automatically become clickable. NEVER mention a file path, a .md file name or a "note accessible here" in your answers — just the name. ' +
                'Every creation or modification MUST go through the provided tools (creer_objet, maj_propriete, ranger): ' +
                'never ask the user to edit the files by hand. ' +
                'Answer concisely, in the language of the user\'s question.';

            const messages = [
                { role: 'system', content: systemPrompt },
                ...this.history
            ];

            const finalText = await agent.runAgentLoop(ollama, messages, (token: string) => {
                bubble.textContent += token;
                this.scrollToBottom();
            }, abortController.signal);

            // runAgentLoop pushes the final answer into messages; sync
            // the view history (without the system prompt)
            this.history = messages.slice(1);
            // CRM paths touched during the loop: clickable wikilinks in
            // the answer, persisted with the message for restoration
            const referenced = [...agent.lastReferencedPaths];
            const lastMsg = this.history[this.history.length - 1];
            if (lastMsg && lastMsg.role === 'assistant') {
                lastMsg.referenced = referenced;
            }
            AIChatView.persistentHistory = this.history;

            // Replace the raw streaming with markdown + links rendering
            await this.renderAssistantRich(bubble, finalText || bubble.textContent || '', referenced);
        } catch (error: any) {
            if (abortController.signal.aborted) {
                bubble.textContent = t('aiChat.aborted');
                // Keep the question in the history, not the empty answer
            } else {
                bubble.textContent = t('aiChat.error', { message: error.message });
            }
        } finally {
            statusEl.remove();
            this.busy = false;
            this.abortController = null;
            this.sendBtn.textContent = t('aiChat.send');
            this.sendBtn.removeClass('crm-ai-chat-stop');
            this.scrollToBottom();
        }
    }

    /** Web search: toggle on/off, injects the implementation into the agent */
    private toggleWeb(): void {
        this.webEnabled = !this.webEnabled;
        const { agent } = this.getServices();
        if (agent) {
            agent.webSearch = this.webEnabled ? (q) => this.duckDuckGoSearch(q) : undefined;
        }
        this.updateWebBtn();
    }

    private updateWebBtn(): void {
        this.webBtn.textContent = this.webEnabled ? t('aiChat.webOn') : t('aiChat.webOff');
        this.webBtn.toggleClass('crm-ai-chat-web-on', this.webEnabled);
    }

    /** Empty the conversation history (persistent one included) */
    private resetChat(): void {
        if (this.busy) {
            this.abortController?.abort();
        }
        this.history = [];
        AIChatView.persistentHistory = [];
        this.messagesEl.empty();
        this.addMessage('assistant', t('aiChat.welcome'));
    }

    /**
     * Web search via DuckDuckGo (HTML, no API key). Obsidian's requestUrl
     * bypasses the renderer's CORS restrictions.
     */
    private async duckDuckGoSearch(requete: string): Promise<string> {
        if (!requete) {
            return JSON.stringify({ error: 'missing query' });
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
                return JSON.stringify({ resultats: [], total: 0, suggestion: 'No web result. Reformulate the query.' });
            }
            console.log(`[AgentCRM] chercher_web "${requete}": ${results.length} result(s)`);
            return JSON.stringify({ resultats: results, total: results.length });
        } catch (e: any) {
            console.warn('[AgentCRM] chercher_web failed:', e?.message);
            return JSON.stringify({ error: `Web search unavailable: ${e?.message}` });
        }
    }

    private addMessage(role: 'user' | 'assistant', content: string): HTMLElement {
        const msg = this.messagesEl.createDiv({ cls: `crm-ai-chat-msg crm-ai-chat-${role}` });
        msg.textContent = content;
        this.scrollToBottom();
        return msg;
    }

    /**
     * Rich rendering of an assistant answer: markdown (bold, lists,
     * links) via MarkdownRenderer, with referenced CRM file names
     * converted to clickable [[path|name]] wikilinks — they open the
     * note in Obsidian.
     */
    private async renderAssistantRich(el: HTMLElement, text: string, paths?: string[]): Promise<void> {
        let md = text || '';
        if (paths?.length) {
            for (const p of paths) {
                const base = (p.split('/').pop() || '').replace(/\.md$/, '');
                // Already wrapped as a wikilink (the model sometimes
                // emits them): skip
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
            console.warn('[AgentCRM] markdown rendering failed, raw display:', e);
            el.textContent = text;
        }
    }

    /**
     * MarkdownRenderer.render outside a markdown-preview-view produces
     * styled a.internal-link anchors WITHOUT a click handler (Obsidian
     * only targets its own containers). So we open the links ourselves:
     * wikilinks → openLinkText, http links → browser.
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
                    // openLinkText lives on workspace (not on app)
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
