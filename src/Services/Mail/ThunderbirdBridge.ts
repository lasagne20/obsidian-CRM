/**
 * ThunderbirdBridge : petit serveur HTTP local (127.0.0.1:4590) qui sert
 * de pont entre le plugin Obsidian CRM et l'extension Thunderbird
 * "Obsidian CRM Bridge" (v1.1+, protocole requête/réponse).
 *
 * - enqueue(cmd) : commande d'envoi { to, subject, body, messageId? }.
 *   messageId = message Thunderbird auquel répondre (fil choisi dans le
 *   modal) ; absent = nouveau fil.
 * - requestHistory(adresse) : Promise vers les derniers mails échangés
 *   avec l'adresse. L'extension reçoit la requête au poll et renvoie le
 *   résultat via POST /result ; null si elle ne répond pas (extension
 *   absente, Thunderbird fermé).
 *
 * Le module http de Node est accessible dans le renderer Obsidian
 * (nodeIntegration) ; esbuild le laisse en externe (builtins).
 */

declare function require(id: string): any;

export interface MailCommand {
    /** Destinataire(s) : adresse unique ou liste pour un envoi groupé */
    to: string | string[];
    subject: string;
    body: string;
    /** Message Thunderbird auquel répondre ; absent = nouveau fil */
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
                    // Rechargement de Obsidian (Ctrl+R) : onunload n'est
                    // PAS appelé, l'ancien serveur peut rester collé au
                    // port. On retente tant qu'il n'est pas libéré.
                    console.error(
                        `ThunderbirdBridge: port ${ThunderbirdBridge.PORT} occupé ` +
                        '(rechargement de Obsidian ?), nouvel essai dans 10 s'
                    );
                    setTimeout(() => this.start(), 10000);
                } else {
                    console.error('ThunderbirdBridge: serveur local indisponible', err);
                }
            });
            this.server.listen(ThunderbirdBridge.PORT, '127.0.0.1');
        } catch (err) {
            console.error('ThunderbirdBridge: impossible de démarrer le pont HTTP', err);
        }
    }

    /** Commande d'envoi en attente pour l'extension Thunderbird. */
    enqueue(cmd: MailCommand): void {
        this.sendCommands.push(cmd);
    }

    /**
     * Derniers mails échangés avec l'adresse (reçus ET envoyés), via
     * l'extension Thunderbird. null = pas de réponse à temps : le
     * modal doit replier sur mailto.
     */
    requestHistory(address: string, timeoutMs: number = 5000): Promise<MailThread[] | null> {
        const requestId = `req-${Date.now()}-${++this.requestCounter}`;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.historyResponses.delete(requestId);
                resolve(null);
            }, timeoutMs);
            this.historyResponses.set(requestId, (threads: MailThread[]) => {
                clearTimeout(timer);
                resolve(threads);
            });
            this.historyRequests.push({ requestId, address });
        });
    }

    /** POST /result : l'extension renvoie le résultat d'une requête. */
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
                console.error('ThunderbirdBridge: résultat illisible', err);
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
        } catch { /* déjà fermé */ }
        this.server = null;
        this.sendCommands = [];
        this.historyRequests = [];
        this.historyResponses.clear();
    }
}
