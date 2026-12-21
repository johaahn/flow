import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { deriveKeyNode, encryptJsonNode, decryptJsonNode } from '../../../electron/crypto-node.js';
import { createStore } from '../../../electron/store.js';
import { syncWithServer, sha256Hex } from '../../../electron/sync-client.js';

describe('crypto-node (Electron)', () => {
  it('roundtrip chiffré + mauvais mot de passe', () => {
    const salt = Buffer.from('0123456789abcdef').toString('base64');
    const key = deriveKeyNode('mdp-secret-123', salt);
    const blob = encryptJsonNode(key, { ecritures: [{ libelle: 'SECRET' }] });
    expect(blob).not.toContain('SECRET');
    expect(decryptJsonNode(key, blob).ecritures[0].libelle).toBe('SECRET');
    const bad = deriveKeyNode('mauvais', salt);
    expect(() => decryptJsonNode(bad, blob)).toThrow();
  });
});

describe('store Electron chiffré au repos', () => {
  it('le fichier ne contient aucune donnée en clair, et se relit avec le bon mot de passe', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-store-'));
    const file = join(dir, 'flow-local.json');
    const store = createStore(file, { password: 'mdp-secret-123' });
    store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'LIBELLE_ULTRA_SECRET', debit: 10, credit: 0 } }]);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('LIBELLE_ULTRA_SECRET');
    expect(JSON.parse(raw).v).toBe(1);

    // relecture avec le bon mot de passe
    const store2 = createStore(file, { password: 'mdp-secret-123' });
    expect(store2.list('ecritures')[0].libelle).toBe('LIBELLE_ULTRA_SECRET');
    // mauvais mot de passe -> erreur
    expect(() => createStore(file, { password: 'faux' })).toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('sync-client (blob chiffré vers serveur Flask)', () => {
  it('push puis pull contre un faux serveur', async () => {
    let serverBlob = null;
    let serverHash = '';
    const srv = createServer(async (req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if (path === '/api/version') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, version: '1.0.0', api_version: 1, min_api_version: 1 }));
        } else if (path === '/login') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, salt: Buffer.from('0123456789abcdef').toString('base64'), user: 'a@b.co' }));
        } else if (path === '/api/sync/pull') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, blob: serverBlob, hash: serverHash, head: serverHash }));
        } else if (path === '/api/sync' && req.method === 'POST') {
          const p = JSON.parse(body);
          serverBlob = p.blob;
          serverHash = sha256Hex(p.blob);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, hash: serverHash, head: p.head }));
        } else {
          res.writeHead(404).end();
        }
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${srv.address().port}`;

    const store = createStore(null);
    store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'ECRITURE_A', debit: 5, credit: 0 } }]);
    const r1 = await syncWithServer({ serverUrl: url, username: 'a@b.co', password: 'mdp-secret-123', store });
    expect(r1.ok).toBe(true);
    expect(r1.direction).toBe('pushed');
    expect(serverBlob).not.toContain('ECRITURE_A');

    // un 2e poste tire le blob : il retrouve l'écriture après déchiffrement
    const store2 = createStore(null);
    const r2 = await syncWithServer({ serverUrl: url, username: 'a@b.co', password: 'mdp-secret-123', store: store2 });
    expect(r2.direction).toBe('pulled');
    expect(store2.list('ecritures')[0].libelle).toBe('ECRITURE_A');
    await new Promise((r) => srv.close(r));
  });
});
