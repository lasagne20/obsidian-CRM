/**
 * ObsidianHttpTransport : adaptateur requestUrl d'Obsidian vers
 * l'interface HttpTransport de la lib markdown-crm.
 *
 * - Query encodée et appendée à l'URL
 * - Body JSON stringifié
 * - Réponse : JSON parsé si content-type json, bytes si binaire
 *   (PDF), texte sinon
 * - throw: false pour laisser la lib gérer les statuts (401 -> refresh)
 */

jest.mock('obsidian', () => ({
    requestUrl: jest.fn()
}));

import { requestUrl } from 'obsidian';
import { ObsidianHttpTransport } from '../../src/Services/Integrations/ObsidianHttpTransport';

describe('ObsidianHttpTransport', () => {
    const transport = new ObsidianHttpTransport();
    const mockedRequestUrl = requestUrl as jest.Mock;

    beforeEach(() => {
        mockedRequestUrl.mockReset();
    });

    it('encode la query string dans l URL', async () => {
        mockedRequestUrl.mockResolvedValue({ status: 200, headers: {}, text: '{}', arrayBuffer: new ArrayBuffer(0) });

        await transport.request({
            method: 'GET',
            url: 'https://api.example.com/customers/',
            query: { external_id: '[[Pers/Mairie de Grenoble]]', page: 1 }
        });

        const arg = mockedRequestUrl.mock.calls[0][0];
        expect(arg.url).toBe(
            'https://api.example.com/customers/?external_id=' +
            encodeURIComponent('[[Pers/Mairie de Grenoble]]') + '&page=1'
        );
        expect(arg.method).toBe('GET');
        expect(arg.throw).toBe(false);
    });

    it('stringifie le body JSON avec le header correspondant', async () => {
        mockedRequestUrl.mockResolvedValue({ status: 201, headers: {}, text: '{"id":42}', arrayBuffer: new ArrayBuffer(0) });

        await transport.request({
            method: 'POST',
            url: 'https://api.example.com/customers/',
            headers: { Authorization: 'Bearer X' },
            body: { name: 'Mairie', external_id: '[[Mairie]]' }
        });

        const arg = mockedRequestUrl.mock.calls[0][0];
        expect(arg.body).toBe(JSON.stringify({ name: 'Mairie', external_id: '[[Mairie]]' }));
        expect(arg.headers).toEqual({ Authorization: 'Bearer X' });
    });

    it('parse le JSON quand le content-type est json', async () => {
        mockedRequestUrl.mockResolvedValue({
            status: 200,
            headers: { 'content-type': 'application/json' },
            text: '{"access": "ABC"}',
            arrayBuffer: new ArrayBuffer(0)
        });

        const res = await transport.request({ method: 'POST', url: 'https://x/refresh/' });
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ access: 'ABC' });
    });

    it('retourne les bytes pour une réponse binaire (PDF)', async () => {
        const pdf = new Uint8Array([1, 2, 3]);
        mockedRequestUrl.mockResolvedValue({
            status: 200,
            headers: { 'content-type': 'application/pdf' },
            text: '',
            arrayBuffer: pdf.buffer
        });

        const res = await transport.request({ method: 'GET', url: 'https://x/invoices/77/pdf/' });
        expect(new Uint8Array(res.bytes!)).toEqual(pdf);
    });

    it('retourne le texte brut pour le HTML (aperçu devis)', async () => {
        mockedRequestUrl.mockResolvedValue({
            status: 200,
            headers: { 'content-type': 'text/html' },
            text: '<html>Devis</html>',
            arrayBuffer: new ArrayBuffer(0)
        });

        const res = await transport.request({ method: 'GET', url: 'https://x/invoices/77/preview_html/' });
        expect(res.data).toBe('<html>Devis</html>');
    });

    it('transmet le statut sans throw (401 géré par la lib)', async () => {
        mockedRequestUrl.mockResolvedValue({
            status: 401,
            headers: {},
            text: '{"detail": "expired"}',
            arrayBuffer: new ArrayBuffer(0)
        });

        const res = await transport.request({ method: 'GET', url: 'https://x/customers/' });
        expect(res.status).toBe(401);
    });
});
