/**
 * ThunderbirdBridge: small local HTTP server (127.0.0.1:4590) acting as
 * a bridge between the Obsidian CRM plugin and the Thunderbird
 * extension "Obsidian CRM Bridge" (v1.1+, request/response protocol).
 *
 * - enqueue(cmd): send command { to, subject, body, messageId? }.
 *   messageId = Thunderbird message to reply to (thread chosen in the
 *   modal); absent = new thread.
 * - requestHistory(address): Promise for the latest emails exchanged
 *   with the address. The extension receives the request on poll and
 *   returns the result via POST /result; null when it does not answer
 *   (extension missing, Thunderbird closed).
 *
 * Node's http module is reachable in the Obsidian renderer
 * (nodeIntegration); esbuild leaves it external (builtins).
 */

declare function require(id: string): any;

export interface MailCommand {
    /** Recipient(s): single address, or list for a group send */
    to: string | string[];
    subject: string;
    body: string;
    /** Thunderbird message to reply to; absent = new thread */
    messageId?: number;
}

export interface MailThread {
    /** Id Thunderbird du message (pour compose.beginReply) */
    id: number;
    /** Date ISO du message */
    date: string;
    /** Objet du message */
    subject: string;
    /** Sens : in = recu du contact, out = envoye au contact */
    direction: 'in' | 'out';
}

interface HistoryRequest {
    requestId: string;
    address: string;
}

export class ThunderbirdBridge {
    public static readonly PORT = 4590;

    private sendCommands: MailCommand[] = [];
    private historyRequests: HistoryRequest[] = [];
    private historyResponses = new Map<string, (threads: MailThread[]) => void>();
    private server: any = null;
    private requestCounter = 0;

    start(): void {
        if (this.server) { return; }
        try {
            const http = require('http');
            this.server = http.createServer((req: any, res: any) => {
                if (req.method === 'OPTIONS') {
                    res.writeHead(200, {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                        'Access-Control-Allow-Headers': 'Content-Type'
                    });
                    res.end();
                    return;
                }
                if (req.method === 'POST' && String(req.url ?? '').startsWith('/result')) {
                    this.handleResult(req, res);
                    return;
                }
                res.writeHead(200, {
                    'Content-Type': 'application/json',
                    'Access-Control-Allow-Origin': '*'
                });
                if (req.method === 'GET' && String(req.url ?? '').startsWith('/poll')) {
                    // Historique prioritaire (interaction en cours dans le
                    // modal), sinon commande d'envoi, sinon rien
                    const history = this.historyRequests.shift();
                    if (history) {
                        res.end(JSON.stringify({
                            type: 'history',
                            requestId: history.requestId,
                            address: history.address
                        }));
                        return;
                    }
                    const cmd = this.sendCommands.shift();
                    res.end(JSON.stringify(cmd ? { type: 'send', ...cmd } : {}));
                } else {
                    res.end('{}');
                }
            });
            this.server.on('error', (err: any) => {
                this.server = null;
                if (err && err.code === 'EADDRINUSE') {
                    // Obsidian reload (Ctrl+R): onunload is NOT called,
                    // the old server can stay stuck on the port.
                    // Retry until it is released.
                    console.error(
                        `ThunderbirdBridge: port ${ThunderbirdBridge.PORT} busy ` +
                        '(Obsidian reload?), retrying in 10 s'
                    );
                    window.setTimeout(() => this.start(), 10000);
                } else {
                    console.error('ThunderbirdBridge: local server unavailable', err);
                }
            });
            this.server.listen(ThunderbirdBridge.PORT, '127.0.0.1');
        } catch (err) {
            console.error('ThunderbirdBridge: could not start the HTTP bridge', err);
        }
    }

    /** Send command pending for the Thunderbird extension. */
    enqueue(cmd: MailCommand): void {
        this.sendCommands.push(cmd);
    }

    /**
     * Latest emails exchanged with the address (received AND sent), via
     * the Thunderbird extension. null = no answer in time: the modal
     * must fall back to mailto.
     */
    requestHistory(address: string, timeoutMs: number = 5000): Promise<MailThread[] | null> {
        const requestId = `req-${Date.now()}-${++this.requestCounter}`;
        return new Promise((resolve) => {
            const timer = window.setTimeout(() => {
                this.historyResponses.delete(requestId);
                resolve(null);
            }, timeoutMs);
            this.historyResponses.set(requestId, (threads: MailThread[]) => {
                window.clearTimeout(timer);
                resolve(threads);
            });
            this.historyRequests.push({ requestId, address });
        });
    }

    /** POST /result: the extension returns a request's result. */
    private handleResult(req: any, res: any): void {
        let raw = '';
        req.on('data', (chunk: any) => { raw += chunk; });
        req.on('end', () => {
            try {
                const payload = JSON.parse(raw || '{}');
                const resolve = this.historyResponses.get(payload.requestId);
                if (resolve) {
                    this.historyResponses.delete(payload.requestId);
                    resolve(Array.isArray(payload.threads) ? payload.threads : []);
                }
            } catch (err) {
                console.error('ThunderbirdBridge: unreadable result', err);
            }
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
            });
            res.end('{}');
        });
    }

    stop(): void {
        try {
            this.server?.close?.();
        } catch { /* already closed */ }
        this.server = null;
        this.sendCommands = [];
        this.historyRequests = [];
        this.historyResponses.clear();
    }
}
