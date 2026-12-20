// Client de synchro de l'app Electron vers un ou plusieurs serveurs Flask
// (zéro connaissance). Même protocole que le client web : blob AES-256-GCM
// complet poussé/tiré via /api/sync et /api/sync/pull. Le serveur ne voit que
// du chiffré.
//
// Multi-serveurs (ex. serveur en ligne Flow + serveur du cabinet) : chaque
// serveur est un vault indépendant identifié par son `id` ; le hash connu est
// suivi PAR SERVEUR (store.vaultHashes[id]) pour la détection de conflits.
//
// Version de l'API : avant toute connexion, le client interroge GET /api/version
// et REFUSE de se connecter à un serveur dont `api_version` est inférieure à
// MIN_SERVER_API_VERSION (la fonction vault doit rester inchangée : un serveur
// d'une API plus ancienne n'est pas compatible).

import { createHash } from 'node:crypto';
import { deriveKeyNode, encryptJsonNode, decryptJsonNode } from './crypto-node.js';

// api_version minimale exigée côté client. Un serveur qui n'expose pas encore
// api_version est un serveur d'avant ce mécanisme : sa fonction vault est la
// même (v1), donc il est accepté comme api_version 1.
export const MIN_SERVER_API_VERSION = 1;
export const LEGACY_API_VERSION = 1;

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Normalise une config serveur : chaîne URL (héritage) ou objet
// {id, name, url, username, password}.
export function normalizeServer(server, fallback = {}) {
  if (typeof server === 'string') {
    const url = server.replace(/\/+$/, '');
    return {
      id: fallback.id || 'default',
      name: fallback.name || url,
      url,
      username: fallback.username || '',
      password: fallback.password || '',
    };
  }
  const s = server || {};
  const url = String(s.url || s.serverUrl || '').replace(/\/+$/, '');
  return {
    id: String(s.id || 'default'),
    name: String(s.name || url || 'default'),
    url,
    username: s.username ?? fallback.username ?? '',
    password: s.password ?? fallback.password ?? '',
  };
}

// GET /api/version (public) : {version, api_version, min_api_version}.
export async function fetchServerInfo(serverUrl) {
  const res = await fetch(`${String(serverUrl).replace(/\/+$/, '')}/api/version`);
  if (!res.ok) throw new Error(`Serveur injoignable (${res.status})`);
  const body = await res.json();
  if (!body || body.ok === false) throw new Error(body?.error || 'Réponse /api/version invalide');
  return {
    version: body.version || '',
    // serveur d'avant le versionnage d'API : fonction vault inchangée = v1
    api_version: Number.isInteger(body.api_version) ? body.api_version : LEGACY_API_VERSION,
    min_api_version: Number.isInteger(body.min_api_version) ? body.min_api_version : LEGACY_API_VERSION,
  };
}

// Refuse un serveur dont l'api_version est inférieure au minimum client.
export async function checkServerApiVersion(serverUrl) {
  const info = await fetchServerInfo(serverUrl);
  if (info.api_version < MIN_SERVER_API_VERSION) {
    return {
      ok: false,
      incompatible: true,
      ...info,
      min_supported: MIN_SERVER_API_VERSION,
      error: `Serveur incompatible : api_version ${info.api_version} < ${MIN_SERVER_API_VERSION} (minimum supporté)`,
    };
  }
  return { ok: true, ...info };
}

export async function login(serverUrl, username, password) {
  const res = await fetch(`${serverUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error(body.error || `Login refusé (${res.status})`);
  // conserve le cookie de session
  const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
  return { salt: body.salt, cookie, user: body.user };
}

// Hash du vault connu localement pour UN serveur donné (suivi par serveur).
export function getServerHash(store, serverId) {
  if (store.vaultHashes && store.vaultHashes[serverId]) return store.vaultHashes[serverId];
  return serverId === 'default' ? (store.vaultHash || '') : '';
}

export function setServerHash(store, serverId, hash) {
  if (!store.vaultHashes) store.vaultHashes = {};
  store.vaultHashes[serverId] = hash;
  if (serverId === 'default') store.vaultHash = hash;
}

// Synchro avec UN serveur. Accepte une URL (héritage) ou un objet serveur.
// Refuse la connexion si l'api_version du serveur est inférieure au minimum.
export async function syncWithServer({ server, serverUrl, username, password, store, schemaVersion = 1, client = 'default' }) {
  const cfg = normalizeServer(server ?? serverUrl, { username, password });
  if (!cfg.url) throw new Error('URL du serveur manquante');

  const check = await checkServerApiVersion(cfg.url);
  if (!check.ok) {
    return { ok: false, server: cfg.id, url: cfg.url, incompatible: true, api_version: check.api_version, error: check.error };
  }

  const { salt, cookie, user } = await login(cfg.url, cfg.username, cfg.password);
  const key = deriveKeyNode(cfg.password, salt);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const q = `?client=${encodeURIComponent(client)}`;
  const localHash = getServerHash(store, cfg.id);

  // 1. pull : le blob distant est-il plus récent ?
  const pullRes = await fetch(`${cfg.url}/api/sync/pull${q}`, { headers: { Cookie: cookie } });
  const pulled = await pullRes.json();
  if (pulled.ok && pulled.blob && pulled.hash && pulled.hash !== localHash) {
    const dump = decryptJsonNode(key, pulled.blob);
    store.replaceState(dump);
    setServerHash(store, cfg.id, pulled.hash);
    return { ok: true, server: cfg.id, url: cfg.url, direction: 'pulled', hash: pulled.hash, user };
  }

  // 2. push : blob local chiffré
  const blob = encryptJsonNode(key, store.dump());
  const hash = sha256Hex(blob);
  const res = await fetch(`${cfg.url}/api/sync`, {
    method: 'POST',
    headers: { ...headers },
    body: JSON.stringify({
      blob, head: hash, schema_version: schemaVersion,
      expected_hash: localHash || null, label: `Sync Electron ${new Date().toISOString()}`,
      client,
    }),
  });
  const body = await res.json();
  if (res.status === 409) return { ok: false, server: cfg.id, url: cfg.url, conflict: true, current_hash: body.current_hash };
  if (!res.ok || !body.ok) throw new Error(body.error || `Sync refusée (${res.status})`);
  setServerHash(store, cfg.id, body.hash || hash);
  return { ok: true, server: cfg.id, url: cfg.url, direction: 'pushed', hash: body.hash || hash, user };
}

// Synchro avec PLUSIEURS serveurs (multi-serveurs / multi-postes) : chaque
// serveur est vérifié (version API) puis synchronisé indépendamment ; l'échec
// d'un serveur n'empêche pas les autres. Retourne un résultat par serveur.
export async function syncWithServers({ servers, store, schemaVersion = 1, client = 'default', username = '', password = '' }) {
  const list = (servers || []).map((s) => normalizeServer(s, { username, password }));
  const results = [];
  for (const cfg of list) {
    try {
      results.push(await syncWithServer({ server: cfg, store, schemaVersion, client }));
    } catch (e) {
      results.push({ ok: false, server: cfg.id, url: cfg.url, error: String(e?.message || e) });
    }
  }
  return {
    ok: results.length > 0 && results.every((r) => r.ok),
    results,
  };
}
