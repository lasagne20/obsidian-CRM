import { Notice } from 'obsidian';
import { OllamaOptions, OllamaResponse } from './types';

/**
 * Service pour communiquer avec l'API Ollama
 */
export class OllamaService {
    private options: OllamaOptions;

    constructor(options: OllamaOptions) {
        this.options = options;
    }

    /**
     * Met à jour les options de configuration
     */
    updateOptions(options: Partial<OllamaOptions>): void {
        this.options = { ...this.options, ...options };
    }

    /**
     * Vérifie si Ollama est accessible
     */
    async isAvailable(): Promise<boolean> {
        try {
            const response = await fetch(`${this.options.url}/api/tags`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
            });
            return response.ok;
        } catch (error: any) {
            console.error('Ollama is not available:', error);
            return false;
        }
    }

    /**
     * Liste les modèles disponibles
     */
    async listModels(): Promise<string[]> {
        try {
            const response = await fetch(`${this.options.url}/api/tags`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            return data.models?.map((m: any) => m.name) || [];
        } catch (error: any) {
            console.error('Error listing models:', error);
            throw new Error(`Impossible de lister les modèles: ${error.message}`);
        }
    }

    /**
     * Génère une complétion avec Ollama
     */
    async generate(prompt: string, systemPrompt?: string): Promise<OllamaResponse> {
        const available = await this.isAvailable();
        if (!available) {
            throw new Error(
                `Ollama n'est pas accessible à ${this.options.url}. Vérifiez qu'Ollama est bien lancé.`
            );
        }

        try {
            const requestBody: any = {
                model: this.options.model,
                prompt: prompt,
                stream: false,
                options: {
                    temperature: this.options.temperature ?? 0.1,
                },
            };

            if (systemPrompt) {
                requestBody.system = systemPrompt;
            }

            const response = await fetch(`${this.options.url}/api/generate`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(requestBody),
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`HTTP ${response.status}: ${errorText}`);
            }

            const data: OllamaResponse = await response.json();
            return data;
        } catch (error: any) {
            console.error('Error calling Ollama:', error);
            throw new Error(`Erreur lors de l'appel à Ollama: ${error.message}`);
        }
    }

    /**
     * Génère une réponse structurée en JSON
     */
    async generateJSON<T = any>(prompt: string, systemPrompt?: string): Promise<T> {
        const response = await this.generate(prompt, systemPrompt);

        try {
            // Extraire le JSON de la réponse
            const jsonMatch = response.response.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                console.warn('No JSON found in response:', response.response);
                throw new Error('Aucun JSON trouvé dans la réponse');
            }

            const parsed = JSON.parse(jsonMatch[0]);
            return parsed as T;
        } catch (error: any) {
            console.error('Error parsing JSON response:', error);
            console.error('Raw response:', response.response);
            throw new Error(`Erreur lors du parsing JSON: ${error.message}`);
        }
    }

    /**
     * Chat /api/chat avec support des tools (function calling) et du
     * streaming optionnel. Retourne le message final de l'assistant
     * (content + tool_calls le cas échéant).
     *
     * @param messages Historique OpenAI-compatible (role: system/user/assistant/tool)
     * @param options.tools Définitions des tools (format Ollama)
     * @param options.onToken Callback streaming (activ le stream NDJSON)
     */
    async chat(
        messages: any[],
        options?: {
            tools?: any[];
            onToken?: (token: string) => void;
            signal?: AbortSignal;
        }
    ): Promise<{ role: string; content: string; tool_calls?: any[] }> {
        const available = await this.isAvailable();
        if (!available) {
            throw new Error(
                `Ollama n'est pas accessible à ${this.options.url}. Vérifiez qu'Ollama est bien lancé.`
            );
        }

        const stream = !!options?.onToken;
        console.log(
            `[AgentCRM] chat → modèle=${this.options.model}, ${messages.length} message(s) [${messages.map((m: any) => m.role).join(', ')}], ` +
            `${options?.tools?.length ?? 0} tool(s), ${stream ? 'streaming' : 'non-streaming'}`
        );
        const requestBody: any = {
            model: this.options.model,
            messages,
            stream,
            options: {
                temperature: this.options.temperature ?? 0.1,
            },
        };
        if (options?.tools?.length) {
            // Le format plat {name, description, parameters} casse le function
            // calling de qwen3 sur cette version d'Ollama : le modèle émet des
            // tool_calls sans nom avec des arguments hors schéma (vérifié
            // empiriquement : plat → name:"" ; wrappé OpenAI → name correct
            // et arguments conformes). On envoie toujours le format wrappé.
            requestBody.tools = options.tools.map((t: any) =>
                t?.type === 'function' && t.function
                    ? t
                    : { type: 'function', function: t }
            );
        }

        const response = await fetch(`${this.options.url}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
            signal: options?.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error(`[AgentCRM] chat ← HTTP ${response.status} :`, errorText);
            throw new Error(`HTTP ${response.status}: ${errorText}`);
        }

        if (!stream) {
            const data = await response.json();
            return data.message || { role: 'assistant', content: '' };
        }

        // Streaming NDJSON : accumulation du contenu et des tool_calls
        const finalMessage: any = { role: 'assistant', content: '', tool_calls: [] };
        const toolCallBuffers: any[] = [];
        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let newlineIndex;
            while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newlineIndex).trim();
                buffer = buffer.slice(newlineIndex + 1);
                if (!line) continue;

                let chunk: any;
                try {
                    chunk = JSON.parse(line);
                } catch {
                    continue; // ligne incomplète ou bruit
                }

                if (chunk.done) continue;
                // Erreur renvoyée par Ollama en cours de streaming : sans ce
                // contrôle, elle serait avalée et la réponse paraîtrait vide
                if (chunk.error) {
                    console.error('[AgentCRM] erreur Ollama en streaming :', chunk.error);
                    throw new Error(chunk.error);
                }
                const msg = chunk.message;
                if (!msg) continue;

                if (msg.content) {
                    finalMessage.content += msg.content;
                    options!.onToken!(msg.content);
                }
                // tool_calls arrivent en fragments : index + function{name,arguments}
                if (msg.tool_calls) {
                    for (const tc of msg.tool_calls) {
                        // L'index peut être au niveau du tool_call ou dans function
                        const idx = (tc as any).index ?? tc.function?.index ?? toolCallBuffers.length;
                        if (!toolCallBuffers[idx]) {
                            toolCallBuffers[idx] = {
                                id: tc.id || `call_${idx}`,
                                type: 'function',
                                function: { name: '', arguments: '' }
                            };
                        }
                        if (tc.function?.name) {
                            toolCallBuffers[idx].function.name += tc.function.name;
                        }
                        if (tc.function?.arguments) {
                            // En streaming les arguments arrivent en fragments de chaîne
                            const fragment = tc.function.arguments;
                            toolCallBuffers[idx].function.arguments += typeof fragment === 'string' ? fragment : JSON.stringify(fragment);
                        }
                    }
                }
            }
        }

        finalMessage.tool_calls = toolCallBuffers.length ? toolCallBuffers : undefined;
        console.log(
            `[AgentCRM] chat ← ${finalMessage.content.length} car. de contenu, ` +
            `${toolCallBuffers.length} tool_call(s)` +
            (toolCallBuffers.length
                ? ` [${toolCallBuffers.map((tc: any) => `${tc.function.name}(${tc.function.arguments})`).join(' | ')}]`
                : '')
        );
        return finalMessage;
    }

    /**
     * Test de connexion avec notification
     */
    async testConnection(): Promise<void> {
        const notice = new Notice('🔄 Test de connexion à Ollama...', 0);
        
        try {
            const available = await this.isAvailable();
            
            if (!available) {
                notice.hide();
                new Notice(`❌ Ollama n'est pas accessible à ${this.options.url}`, 5000);
                return;
            }

            const models = await this.listModels();
            const modelExists = models.includes(this.options.model);

            notice.hide();

            if (!modelExists) {
                new Notice(
                    `⚠️ Le modèle "${this.options.model}" n'est pas installé. Modèles disponibles: ${models.join(', ')}`,
                    8000
                );
            } else {
                new Notice(
                    `✅ Ollama connecté ! Modèle "${this.options.model}" prêt.`,
                    3000
                );
            }
        } catch (error: any) {
            notice.hide();
            new Notice(`❌ Erreur: ${error.message}`, 5000);
        }
    }
}
