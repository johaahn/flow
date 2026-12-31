// Tests du client de synchro multi-serveurs (node --test, fetch bouchonné) :
// - gate de version API : refus de connexion à un serveur d'api_version inférieure
//   au minimum supporté (aucun appel de login effectué) ;
// - serveur d'avant le versionnage d'API (sans api_version) = api v1 acceptée ;
// - login par CERTIFICAT (challenge-response) + clé du coffre dé-enveloppée du
//   user_blob (RSA-OAEP) — aucun mot de passe ;
// - synchro multi-serveurs : relais séquentiel, hash suivi PAR serveur, un serveur
//   en échec/conflict n'empêche pas les autres.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  syncWithServer, syncWithServers, checkServerApiVersion, fetchServerInfo,
  normalizeServer, getServerHash, setServerHash, MIN_SERVER_API_VERSION,
} from './sync-client.js';
import { createMemoryStore } from './store.js';
import { encryptJsonNode, randomVaultKey, rsaOaepWrapNode } from './crypto-node.js';

function jsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
  };
}

// Fabrique un fetch bouchonné piloté par `routes` : { '<METHOD> <url-prefix>': (body, url) => response }
function mockFetch(routes, calls = []) {
  return async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ method, url });
    for (const [key, handler] of Object.entries(routes)) {
      const [m, prefix] = key.split(' ');
      if (m === method && String(url).startsWith(prefix)) {
        return handler(opts.body ? JSON.parse(opts.body) : null, String(url));
      }
    }
    return jsonResponse({ ok: false, error: `route inconnue: ${method} ${url}` }, 404);
  };
}

// Paire RSA de test : la clé privée PEM fait office de certificat client.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CERT_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const VAULT_KEY = randomVaultKey();

function blobFor(dump) {
  const wrap = rsaOaepWrapNode(CERT_PEM, Buffer.from(JSON.stringify({ vault: VAULT_KEY.toString('base64'), v: 1 }), 'utf8'));
  return { ok: true, wrap_b64: wrap.toString('base64'), version: 1 };
}

function serverRoutes(base, { apiVersion = 1, blob = null, hash = '', pushStatus = 200, pushBody = null, keysBlob = null } = {}) {
  return {
    [`GET ${base}/api/version`]: () => jsonResponse({
      ok: true, version: '1.2.3',
      ...(apiVersion != null ? { api_version: apiVersion, min_api_version: 1 } : {}),
    }),
    [`GET ${base}/api/auth/challenge`]: () => jsonResponse({ ok: true, challenge: 'challenge-test', serial: '01' }),
    [`POST ${base}/api/auth/cert-login`]: () => jsonResponse({ ok: true, user: 'u' }, 200, { 'set-cookie': 'session=abc; Path=/' }),
    [`GET ${base}/api/csrf-token`]: () => jsonResponse({ ok: true, token: 'tok' }),
    [`GET ${base}/api/keys/blob`]: () => jsonResponse(keysBlob || blobFor()),
    [`PUT ${base}/api/keys/blob`]: () => jsonResponse({ ok: true, version: 1 }),
    [`GET ${base}/api/sync/pull`]: () => jsonResponse(
      blob ? { ok: true, blob, hash } : { ok: true, blob: null, hash: null },
    ),
    [`POST ${base}/api/sync`]: () => pushStatus === 409
      ? jsonResponse({ ok: false, conflict: true, current_hash: 'hash-distant' }, 409)
      : jsonResponse(pushBody || { ok: true, hash: 'hash-neuf' }),
  };
}

test('fetchServerInfo : api_version absent -> legacy v1 (vault inchangé)', async () => {
  globalThis.fetch = mockFetch({ 'GET http://s/api/version': () => jsonResponse({ ok: true, version: '1.0.0' }) });
  const info = await fetchServerInfo('http://s/');
  assert.equal(info.api_version, 1);
  assert.equal(info.version, '1.0.0');
});

test('checkServerApiVersion : refuse un serveur dont api_version < minimum', async () => {
  globalThis.fetch = mockFetch({ 'GET http://vieux/api/version': () => jsonResponse({ ok: true, version: '0.9', api_version: 0, min_api_version: 0 }) });
  const r = await checkServerApiVersion('http://vieux');
  assert.equal(r.ok, false);
  assert.equal(r.incompatible, true);
  assert.equal(r.api_version, 0);
  assert.equal(r.min_supported, MIN_SERVER_API_VERSION);
});

test('syncWithServer refuse un serveur incompatible SANS appeler le login', async () => {
  const calls = [];
  globalThis.fetch = mockFetch({
    'GET http://vieux/api/version': () => jsonResponse({ ok: true, version: '0.9', api_version: 0 }),
    'GET http://vieux/api/auth/challenge': () => { throw new Error('le login ne doit pas être appelé'); },
  }, calls);
  const store = createMemoryStore();
  const r = await syncWithServer({ serverUrl: 'http://vieux', username: 'u', certKeyPem: CERT_PEM, store });
  assert.equal(r.ok, false);
  assert.equal(r.incompatible, true);
  assert.equal(r.api_version, 0);
  assert.ok(!calls.some((c) => c.url.includes('/api/auth/')));
});

test('syncWithServer sans certKeyPem -> erreur explicite (plus de mot de passe)', async () => {
  globalThis.fetch = mockFetch(serverRoutes('http://s1'));
  const store = createMemoryStore();
  await assert.rejects(
    () => syncWithServer({ serverUrl: 'http://s1', username: 'u', store }),
    /certKeyPem/,
  );
});

test('syncWithServer (URL legacy) : push quand le distant est vide, hash suivi', async () => {
  globalThis.fetch = mockFetch(serverRoutes('http://s1'));
  const store = createMemoryStore();
  const r = await syncWithServer({ serverUrl: 'http://s1', username: 'u', certKeyPem: CERT_PEM, store });
  assert.equal(r.ok, true);
  assert.equal(r.direction, 'pushed');
  assert.equal(r.hash, 'hash-neuf');
  assert.equal(getServerHash(store, 'default'), 'hash-neuf');
  assert.equal(store.vaultHash, 'hash-neuf'); // compat legacy
});

test('syncWithServer : pull quand le blob distant est plus récent (remplace l\'état)', async () => {
  const distantDump = { schema_version: 7, ecritures: [{ id: 1, libelle: 'distant' }], journaux: [], comptes: [], exercices: [], sync_log: [], applied_keys: [], sync_servers: [], vaultHashes: {} };
  const blob = encryptJsonNode(VAULT_KEY, distantDump);
  globalThis.fetch = mockFetch(serverRoutes('http://s1', { blob, hash: 'h-distant' }));
  const store = createMemoryStore();
  const r = await syncWithServer({ serverUrl: 'http://s1', username: 'u', certKeyPem: CERT_PEM, store });
  assert.equal(r.ok, true);
  assert.equal(r.direction, 'pulled');
  assert.equal(store.state.ecritures[0].libelle, 'distant');
  assert.equal(getServerHash(store, 'default'), 'h-distant');
});

test('syncWithServers : relais multi-serveurs, hash par serveur, échecs isolés', async () => {
  const calls = [];
  const routes = {
    ...serverRoutes('http://flow-online', { apiVersion: 1 }),
    ...serverRoutes('http://cabinet-local', { apiVersion: 1, pushStatus: 409 }),
    ...serverRoutes('http://vieux-serveur', { apiVersion: 0 }),
  };
  globalThis.fetch = mockFetch(routes, calls);
  const store = createMemoryStore();
  const r = await syncWithServers({
    servers: [
      { id: 'flow', name: 'Flow en ligne', url: 'http://flow-online', username: 'u', certKeyPem: CERT_PEM },
      { id: 'cabinet', name: 'Serveur cabinet', url: 'http://cabinet-local', username: 'u', certKeyPem: CERT_PEM },
      { id: 'vieux', name: 'Vieux serveur', url: 'http://vieux-serveur', username: 'u', certKeyPem: CERT_PEM },
    ],
    store,
  });
  assert.equal(r.ok, false); // un conflit + un refus -> pas tout ok
  assert.equal(r.results.length, 3);
  const [flow, cabinet, vieux] = r.results;
  assert.equal(flow.ok, true);
  assert.equal(flow.direction, 'pushed');
  assert.equal(flow.server, 'flow');
  assert.equal(cabinet.ok, false);
  assert.equal(cabinet.conflict, true);
  assert.equal(cabinet.current_hash, 'hash-distant');
  assert.equal(vieux.ok, false);
  assert.equal(vieux.incompatible, true);
  // hash suivi par serveur : flow a son hash, cabinet inchangé
  assert.equal(getServerHash(store, 'flow'), 'hash-neuf');
  assert.equal(getServerHash(store, 'cabinet'), '');
  // le vieux serveur n'a jamais été contacté au-delà du check de version
  assert.ok(!calls.some((c) => c.url.includes('vieux-serveur/api/auth/')));
});

test('syncWithServers : le blob tiré d\'un serveur sert de relais vers le suivant', async () => {
  const dumpA = { schema_version: 7, ecritures: [{ id: 1, libelle: 'poussé sur A' }], journaux: [], comptes: [], exercices: [], sync_log: [], applied_keys: [], sync_servers: [], vaultHashes: {} };
  const blobA = encryptJsonNode(VAULT_KEY, dumpA);
  const pushedBodies = [];
  const routes = {
    ...serverRoutes('http://A', { blob: blobA, hash: 'hA' }),
    ...serverRoutes('http://B', {}),
    [`POST http://B/api/sync`]: (body) => { pushedBodies.push(body); return jsonResponse({ ok: true, hash: 'hB' }); },
  };
  globalThis.fetch = mockFetch(routes);
  const store = createMemoryStore();
  // A est en avance -> pull ; B est vide -> push du blob tiré de A (relais)
  const r = await syncWithServers({
    servers: [
      { id: 'A', url: 'http://A', username: 'u', certKeyPem: CERT_PEM },
      { id: 'B', url: 'http://B', username: 'u', certKeyPem: CERT_PEM },
    ],
    store,
  });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].direction, 'pulled');
  assert.equal(r.results[1].direction, 'pushed');
  assert.equal(pushedBodies.length, 1);
  assert.equal(pushedBodies[0].expected_hash, null); // B était vide côté client
  assert.equal(getServerHash(store, 'A'), 'hA');
  assert.equal(getServerHash(store, 'B'), 'hB');
});

test('normalizeServer : chaîne URL (legacy) ou objet, trim des slashs, certKeyPem', () => {
  const a = normalizeServer('http://x/', { username: 'u', certKeyPem: 'PEM' });
  assert.deepEqual(a, { id: 'default', name: 'http://x', url: 'http://x', username: 'u', certKeyPem: 'PEM' });
  const b = normalizeServer({ id: 'cab', name: 'Cabinet', url: 'http://cab.local//', username: 'c', certKeyPem: 'PEM2' });
  assert.equal(b.url, 'http://cab.local');
  assert.equal(b.id, 'cab');
  assert.equal(b.certKeyPem, 'PEM2');
});

test('setServerHash/getServerHash : le hash default alimente aussi vaultHash (compat)', () => {
  const store = createMemoryStore();
  setServerHash(store, 'default', 'h1');
  setServerHash(store, 'cab', 'h2');
  assert.equal(getServerHash(store, 'default'), 'h1');
  assert.equal(store.vaultHash, 'h1');
  assert.equal(getServerHash(store, 'cab'), 'h2');
  assert.equal(getServerHash(store, 'inconnu'), '');
});
