/**
 * ObsidianHttpTransport : adaptateur requestUrl d'Obsidian vers
 * l'interface HttpTransport de markdown-crm.
 *
 * La query est encodée et appendée ici (la lib passe url + query
 * séparés). throw: false laisse la lib gérer les statuts d'erreur
 * (401 -> refresh du token puis retry).
 */

import { requestUrl } from 'obsidian';
import { HttpRequest, HttpResponse, HttpTransport } from 'markdown-crm';

const BINARY_CONTENT_TYPES = [
    'application/pdf',
    'application/octet-stream',
    'application/zip',
    'image/'
];

export class ObsidianHttpTransport implements HttpTransport {
    async request(req: HttpRequest): Promise<HttpResponse> {
        let url = req.url;
        if (req.query && Object.keys(req.query).length > 0) {
            const queryString = Object.entries(req.query)
                .map(([key, value]) =>
                    `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
                .join('&');
            url += (url.includes('?') ? '&' : '?') + queryString;
        }

        const res = await requestUrl({
            method: req.method as any,
            url,
            headers: req.headers,
            body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
            throw: false
        });

        const contentType: string = (res.headers?.['content-type'] || '').toLowerCase();
        const response: HttpResponse = { status: res.status, headers: res.headers };

        if (BINARY_CONTENT_TYPES.some(type => contentType.startsWith(type))) {
            response.bytes = res.arrayBuffer;
        } else if (contentType.includes('json')) {
            if (res.json !== undefined && typeof res.json !== 'string') {
                response.data = res.json;
            } else {
                const source = typeof res.json === 'string' ? res.json : res.text;
                try {
                    response.data = JSON.parse(source);
                } catch {
                    response.data = source;
                }
            }
        } else {
            response.data = res.text;
        }

        return response;
    }
}
