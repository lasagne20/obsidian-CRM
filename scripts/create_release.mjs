/**
 * Réplique Node de scripts/create_release.py (SSL Python KO sur ce poste).
 * Usage : GH_TOKEN=... node scripts/create_release.mjs <X.Y.Z>
 * Idempotent : complète seulement les assets manquants.
 * Lint bloquant d'abord : la config scripts/lint/ réplique le scanner de la
 * communauté Obsidian — une erreur de lint ferait échouer la review, donc
 * la release refuse de partir. Les warnings s'affichent mais ne bloquent pas.
 */
import fs from 'fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const version = process.argv[2];
if (!version) { console.error('Usage: node scripts/create_release.mjs <X.Y.Z>'); process.exit(1); }

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

console.log('--- Lint (config scanner communauté Obsidian) ---');
const lint = spawnSync(process.execPath, [join(rootDir, 'scripts', 'lint', 'run.mjs')], {
    cwd: rootDir,
    stdio: 'inherit',
});
if (lint.status !== 0) {
    console.error('ERREUR: le lint a des erreurs bloquantes — corrige-les avant de relâcher une release.');
    process.exit(1);
}

const REPO = 'lasagne20/obsidian-CRM';
const TOKEN = process.env.GH_TOKEN;
if (!TOKEN) { console.error('ERREUR: GH_TOKEN absent'); process.exit(1); }
const headers = { Authorization: `token ${TOKEN}`, Accept: 'application/vnd.github+json' };

const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
const section = changelog.split(`## [${version}]`)[1];
const body = section ? `## [${version}]${section.split('\n## [')[0]}`.trim() : version;

const api = async (url, opts = {}) => {
    const r = await fetch(url, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
    if (!r.ok) { throw new Error(`${opts.method || 'GET'} ${url} -> ${r.status}: ${(await r.text()).slice(0, 300)}`); }
    return r.status === 204 ? null : r.json();
};

let release;
try {
    release = await api(`https://api.github.com/repos/${REPO}/releases/tags/${version}`);
    console.log(`Release existante : ${release.html_url}`);
} catch {
    release = await api(`https://api.github.com/repos/${REPO}/releases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag_name: version, name: version, body, draft: false, prerelease: false })
    });
    console.log(`Release creee : ${release.html_url}`);
}

let existingNames = [];
try {
    existingNames = (await api(`https://api.github.com/repos/${REPO}/releases/${release.id}/assets`)).map(a => a.name);
} catch { /* liste vide */ }

for (const fname of ['main.js', 'manifest.json', 'styles.css']) {
    if (existingNames.includes(fname)) { console.log(`Asset deja present : ${fname}`); continue; }
    const data = fs.readFileSync(fname);
    const asset = await api(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${fname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: data
    });
    console.log(`Asset uploade : ${asset.name} (${asset.size} bytes)`);
}
console.log(`Termine : ${release.html_url}`);
