import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import {
  encryptJsonNode, decryptJsonNode, randomVaultKey, rsaOaepWrapNode, rsaOaepUnwrapNode,
} from '../../../electron/crypto-node.js';
import { createStore } from '../../../electron/store.js';
import { syncWithServer, sha256Hex } from '../../../electron/sync-client.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CERT_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });

describe('crypto-node (Electron)', () => {
  it('roundtrip chiffré AES-256-GCM avec clé de coffre + unwrap RSA-OAEP du blob', () => {
    const key = randomVaultKey();
    const blob = encryptJsonNode(key, { ecritures: [{ libelle: 'SECRET' }] });
    expect(blob).not.toContain('SECRET');
    expect(decryptJsonNode(key, blob).ecritures[0].libelle).toBe('SECRET');
    const bad = randomVaultKey();
    expect(() => decryptJsonNode(bad, blob)).toThrow();

    // le user_blob (clés du coffre) est enveloppé RSA-OAEP vers le certificat
    const keysObj = { vault: key.toString('base64'), v: 1 };
    const wrap = rsaOaepWrapNode(CERT_PEM, Buffer.from(JSON.stringify(keysObj), 'utf8'));
    const raw = rsaOaepUnwrapNode(CERT_PEM, wrap);
    expect(JSON.parse(raw.toString('utf8')).vault).toBe(key.toString('base64'));
  });
});

describe('store Electron chiffré au repos', () => {
  it('le fichier ne contient aucune donnée en clair, et se relit avec la bonne clé de coffre', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-store-'));
    const file = join(dir, 'flow-local.json');
    const vaultKey = randomVaultKey();
    const store = createStore(file, { vaultKey });
    store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'LIBELLE_ULTRA_SECRET', debit: 10, credit: 0 } }]);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('LIBELLE_ULTRA_SECRET');
    expect(JSON.parse(raw).v).toBe(2);

    // relecture avec la bonne clé de coffre
    const store2 = createStore(file, { vaultKey });
    expect(store2.list('ecritures')[0].libelle).toBe('LIBELLE_ULTRA_SECRET');
    // mauvaise clé -> erreur
    expect(() => createStore(file, { vaultKey: randomVaultKey() })).toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('sync-client (blob chiffré vers serveur Flask, login par certificat)', () => {
  it('push puis pull contre un faux serveur', async () => {
    const vaultKey = randomVaultKey();
    const wrap = rsaOaepWrapNode(CERT_PEM, Buffer.from(JSON.stringify({ vault: vaultKey.toString('base64'), v: 1 }), 'utf8')).toString('base64');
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
        } else if (path === '/api/auth/challenge') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, challenge: 'challenge-xyz', serial: '01' }));
        } else if (path === '/api/auth/cert-login' && req.method === 'POST') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'set-cookie': 'session=abc; Path=/' });
          res.end(JSON.stringify({ ok: true, user: 'a@b.co' }));
        } else if (path === '/api/csrf-token') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, token: 'tok' }));
        } else if (path === '/api/keys/blob' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, wrap_b64: wrap, version: 1 }));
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
    const r1 = await syncWithServer({ serverUrl: url, username: 'a@b.co', certKeyPem: CERT_PEM, store });
    expect(r1.ok).toBe(true);
    expect(r1.direction).toBe('pushed');
    expect(serverBlob).not.toContain('ECRITURE_A');

    // un 2e poste tire le blob : il retrouve l'écriture après déchiffrement
    const store2 = createStore(null);
    const r2 = await syncWithServer({ serverUrl: url, username: 'a@b.co', certKeyPem: CERT_PEM, store: store2 });
    expect(r2.direction).toBe('pulled');
    expect(store2.list('ecritures')[0].libelle).toBe('ECRITURE_A');
    await new Promise((r) => srv.close(r));
  });
});
