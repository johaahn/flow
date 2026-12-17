// Synchronisation zéro connaissance : le client pousse un blob AES-GCM complet
// de sa base locale (chiffré avec la clé de session dérivée du mot de passe).
// Le serveur ne stocke que le blob chiffré et son hash (intégrité).

import {
  dumpAll, loadAll, getSchemaVersion, clearChanges,
} from './db-local.js';
import { encryptJson, decryptJson, sha256B64 } from './crypto-client.js';
import { getSessionKey } from './session-key.js';

const HASH_KEY = 'flow-vault-hash';

export function getVaultHash() {
  try {
    return localStorage.getItem(HASH_KEY) || '';
  } catch (e) {
    return '';
  }
}

function setVaultHash(h) {
  try {
    localStorage.setItem(HASH_KEY, h);
  } catch (e) { /* stockage indisponible */ }
}

async function buildEncryptedBlob() {
  const key = getSessionKey();
  if (!key) throw new Error('Session verrouillée : clé indisponible');
  const dump = await dumpAll();
  dump.schema_version = getSchemaVersion();
  return encryptJson(key, dump);
}

export async function syncNow() {
  const key = getSessionKey();
  if (!key) return { ok: false, sent: 0, message: 'Session verrouillée' };
  const blob = await buildEncryptedBlob();
  const hash = await sha256B64(blob);
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      blob,
      head: hash,
      schema_version: getSchemaVersion(),
      expected_hash: getVaultHash() || null,
      label: `Sync ${new Date().toISOString()}`,
    }),
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => ({}));
    return { ok: false, sent: 0, conflict: true, current_hash: body.current_hash || '', message: 'Conflit : blob distant plus récent' };
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return { ok: false, sent: 0, message: body.error || `Erreur serveur (${res.status})` };
  }
  const body = await res.json();
  if (body.ok) {
    setVaultHash(body.hash || hash);
    await clearChanges();
    return { ok: true, sent: 1, hash: body.hash };
  }
  return { ok: false, sent: 0, message: body.error || 'Erreur de synchronisation' };
}

// Pull du blob distant ; s'il est plus récent que le hash local connu, on le
// déchiffre et on remplace la base locale (merge simple : le blob distant gagne).
export async function pullAndMerge() {
  const key = getSessionKey();
  if (!key) return null;
  const res = await fetch('/api/sync/pull');
  if (!res.ok) return null;
  const body = await res.json();
  if (!body.ok || !body.blob) return null;
  if (body.hash && body.hash === getVaultHash()) return body;
  const dump = await decryptJson(key, body.blob);
  delete dump.schema_version;
  await loadAll(dump);
  setVaultHash(body.hash || '');
  return body;
}

export function setupAutoSync(onStatus, onCommit) {
  const update = () => {
    const online = navigator.onLine;
    if (onStatus) onStatus(online);
    if (online && getSessionKey()) {
      syncNow().then((r) => {
        if (onStatus && r.ok) onStatus(true, r);
        if (r.conflict && onCommit) onCommit('conflict');
      });
    }
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();

  let es = null;
  // EF-47 : le polling 5 s tourne TOUJOURS, en filet de sécurité du SSE (le flux SSE
  // peut être coupé par un proxy/onglet inactif). Il ne fait que détecter que le
  // serveur est en avance (hash différent) et passer la main à mergeplan.js.
  const pollTimer = setInterval(() => {
    if (!navigator.onLine || !getSessionKey()) return;
    fetch('/api/sync/pull')
      .then((r) => r.json())
      .then((body) => {
        if (body && body.ok && body.hash && body.hash !== getVaultHash()) {
          if (onCommit) onCommit(body.hash);
          else pullAndMerge();
        }
      })
      .catch(() => {});
  }, 5000);
  if (typeof EventSource !== 'undefined') {
    es = new EventSource('/api/sync/events?since=' + encodeURIComponent(getVaultHash()));
    es.addEventListener('commit', (ev) => {
      // EF-47 : on ne fusionne pas directement ici — on signale que le serveur
      // est en avance ; la planification (auto/manuel/sans interrompre) est dans mergeplan.js.
      let hash = '';
      try { hash = JSON.parse(ev.data || '{}').hash || ''; } catch (e) { /* ignore */ }
      if (onCommit) onCommit(hash);
      else pullAndMerge();
    });
    es.onerror = () => { /* le navigateur retente la connexion SSE */ };
  }

  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
    if (es) es.close();
    clearInterval(pollTimer);
  };
}
