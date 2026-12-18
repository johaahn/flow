// Client de synchro de l'app Electron vers le serveur Flask (zéro connaissance).
// Même protocole que le client web : blob AES-256-GCM complet poussé/tiré via
// /api/sync et /api/sync/pull. Le serveur ne voit que du chiffré.

import { createHash } from 'node:crypto';
import { deriveKeyNode, encryptJsonNode, decryptJsonNode } from './crypto-node.js';

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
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

export async function syncWithServer({ serverUrl, username, password, store, schemaVersion = 1, client = 'default' }) {
  const { salt, cookie, user } = await login(serverUrl, username, password);
  const key = deriveKeyNode(password, salt);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const q = `?client=${encodeURIComponent(client)}`;

  // 1. pull : le blob distant est-il plus récent ?
  const pullRes = await fetch(`${serverUrl}/api/sync/pull${q}`, { headers: { Cookie: cookie } });
  const pulled = await pullRes.json();
  const localHash = store.vaultHash || '';
  if (pulled.ok && pulled.blob && pulled.hash && pulled.hash !== localHash) {
    const dump = decryptJsonNode(key, pulled.blob);
    store.replaceState(dump);
    store.vaultHash = pulled.hash;
    return { ok: true, direction: 'pulled', hash: pulled.hash, user };
  }

  // 2. push : blob local chiffré
  const blob = encryptJsonNode(key, store.dump());
  const hash = sha256Hex(blob);
  const res = await fetch(`${serverUrl}/api/sync`, {
    method: 'POST',
    headers: { ...headers },
    body: JSON.stringify({
      blob, head: hash, schema_version: schemaVersion,
      expected_hash: localHash || null, label: `Sync Electron ${new Date().toISOString()}`,
      client,
    }),
  });
  const body = await res.json();
  if (res.status === 409) return { ok: false, conflict: true, current_hash: body.current_hash };
  if (!res.ok || !body.ok) throw new Error(body.error || `Sync refusée (${res.status})`);
  store.vaultHash = body.hash || hash;
  return { ok: true, direction: 'pushed', hash: body.hash || hash, user };
}
