import { Notice } from 'obsidian';
import { OllamaOptions, OllamaResponse } from './types';
import { t } from '../../i18n';

/**
 * Service to communicate with the Ollama API
 */
export class OllamaService {
    private options: OllamaOptions;

    constructor(options: OllamaOptions) {
        this.options = options;
    }

    /**
     * Update the configuration options
     */
    updateOptions(options: Partial<OllamaOptions>): void {
        this.options = { ...this.options, ...options };
    }

    /**
     * Check whether Ollama is reachable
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
     * List the available models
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
            throw new Error(t('ollama.listModelsError', { message: error.message }));
        }
    }

    /**
     * Generate a completion with Ollama
     */
    async generate(prompt: string, systemPrompt?: string): Promise<OllamaResponse> {
        const available = await this.isAvailable();
        if (!available) {
            throw new Error(t('ollama.unavailableError', { url: this.options.url }));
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
            throw new Error(t('ollama.callError', { message: error.message }));
        }
    }

    /**
     * Generate a structured JSON response
     */
    async generateJSON<T = any>(prompt: string, systemPrompt?: string): Promise<T> {
        const response = await this.generate(prompt, systemPrompt);

        try {
            // Extract the JSON from the response
            const jsonMatch = response.response.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                console.warn('No JSON found in response:', response.response);
                throw new Error(t('ollama.noJsonError'));
            }

            const parsed = JSON.parse(jsonMatch[0]);
            return parsed as T;
        } catch (error: any) {
            console.error('Error parsing JSON response:', error);
            console.error('Raw response:', response.response);
            throw new Error(t('ollama.parseError', { message: error.message }));
        }
    }

    /**
     * Chat /api/chat with tools support (function calling) and optional
     * streaming. Returns the assistant's final message (content +
     * tool_calls when present).
     *
     * @param messages OpenAI-compatible history (role: system/user/assistant/tool)
     * @param options.tools Tool definitions (Ollama format)
     * @param options.onToken Streaming callback (enables the NDJSON stream)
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
            throw new Error(t('ollama.unavailableError', { url: this.options.url }));
        }

        const stream = !!options?.onToken;
        console.log(
            `[AgentCRM] chat → model=${this.options.model}, ${messages.length} message(s) [${messages.map((m: any) => m.role).join(', ')}], ` +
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
            // The flat {name, description, parameters} format breaks
            // qwen3's function calling on this Ollama version: the model
            // emits unnamed tool_calls with off-schema arguments
            // (verified empirically: flat → name:""; wrapped OpenAI →
            // correct name and conforming arguments). Always send the
            // wrapped format.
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
            console.error(`[AgentCRM] chat ← HTTP ${response.status}:`, errorText);
            throw new Error(`HTTP ${response.status}: ${errorText}`);
        }

        if (!stream) {
            const data = await response.json();
            return data.message || { role: 'assistant', content: '' };
        }

        // NDJSON streaming: accumulate the content and the tool_calls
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
                    continue; // incomplete line or noise
                }

                if (chunk.done) continue;
                // Error sent by Ollama mid-stream: without this check it
                // would be swallowed and the answer would look empty
                if (chunk.error) {
                    console.error('[AgentCRM] Ollama streaming error:', chunk.error);
                    throw new Error(chunk.error);
                }
                const msg = chunk.message;
                if (!msg) continue;

                if (msg.content) {
                    finalMessage.content += msg.content;
                    options!.onToken!(msg.content);
                }
                // tool_calls arrive as fragments: index + function{name,arguments}
                if (msg.tool_calls) {
                    for (const tc of msg.tool_calls) {
                        // The index can be at the tool_call level or in function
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
                            // While streaming, arguments arrive as string fragments
                            const fragment = tc.function.arguments;
                            toolCallBuffers[idx].function.arguments += typeof fragment === 'string' ? fragment : JSON.stringify(fragment);
                        }
                    }
                }
            }
        }

        finalMessage.tool_calls = toolCallBuffers.length ? toolCallBuffers : undefined;
        console.log(
            `[AgentCRM] chat ← ${finalMessage.content.length} chars of content, ` +
            `${toolCallBuffers.length} tool_call(s)` +
            (toolCallBuffers.length
                ? ` [${toolCallBuffers.map((tc: any) => `${tc.function.name}(${tc.function.arguments})`).join(' | ')}]`
                : '')
        );
        return finalMessage;
    }

    /**
     * Connection test with a notification
     */
    async testConnection(): Promise<void> {
        const notice = new Notice(t('ollama.testing'), 0);

        try {
            const available = await this.isAvailable();

            if (!available) {
                notice.hide();
                new Notice(t('ollama.notAccessibleNotice', { url: this.options.url }), 5000);
                return;
            }

            const models = await this.listModels();
            const modelExists = models.includes(this.options.model);

            notice.hide();

            if (!modelExists) {
                new Notice(
                    t('ollama.modelMissingNotice', {
                        model: this.options.model,
                        models: models.join(', ')
                    }),
                    8000
                );
            } else {
                new Notice(
                    t('ollama.connectedNotice', { model: this.options.model }),
                    3000
                );
            }
        } catch (error: any) {
            notice.hide();
            new Notice(t('ollama.errorNotice', { message: error.message }), 5000);
        }
    }
}
