// Synchronisation zéro connaissance : le client pousse un blob AES-GCM complet
// de sa base locale (chiffré avec la clé de session dérivée du mot de passe).
// Le serveur ne stocke que le blob chiffré et son hash (intégrité).

import {
  dumpAll, loadAll, getSchemaVersion, clearChanges, setLogClient,
} from './db-local.js';
import { encryptJson, decryptJson, sha256B64 } from './crypto-client.js';
import { getSessionKey } from './session-key.js';

// EF-48 : le client courant est persisté par poste (localStorage) ; le hash du
// vault est mémorisé par client (un coffre par client du cabinet).
const HASH_KEY = 'flow-vault-hash';
const CLIENT_KEY = 'flow-client';

export function currentClient() {
  try {
    return localStorage.getItem(CLIENT_KEY) || 'default';
  } catch (e) {
    return 'default';
  }
}

export function setCurrentClient(c) {
  try {
    localStorage.setItem(CLIENT_KEY, c);
  } catch (e) { /* stockage indisponible */ }
  // le journal des commits est tagué par client : un « git » par client
  setLogClient(c);
}

export function getVaultHash(client = currentClient()) {
  try {
    return localStorage.getItem(`${HASH_KEY}:${client}`) || '';
  } catch (e) {
    return '';
  }
}

export function setVaultHash(h, client = currentClient()) {
  try {
    localStorage.setItem(`${HASH_KEY}:${client}`, h);
  } catch (e) { /* stockage indisponible */ }
}

async function buildEncryptedBlob() {
  const key = getSessionKey();
  if (!key) throw new Error('Session verrouillée : clé indisponible');
  const dump = await dumpAll();
  dump.schema_version = getSchemaVersion();
  return encryptJson(key, dump);
}

export async function syncNow(client = currentClient()) {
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
      expected_hash: getVaultHash(client) || null,
      label: `Sync ${new Date().toISOString()}`,
      client,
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
    setVaultHash(body.hash || hash, client);
    if (client === currentClient()) await clearChanges();
    return { ok: true, sent: 1, hash: body.hash };
  }
  return { ok: false, sent: 0, message: body.error || 'Erreur de synchronisation' };
}

// Pull du blob distant du client ; s'il est plus récent que le hash local connu,
// on le déchiffre et on remplace la base locale (merge simple : le blob distant gagne).
export async function pullAndMerge(client = currentClient(), force = false) {
  const key = getSessionKey();
  if (!key) return null;
  const res = await fetch(`/api/sync/pull?client=${encodeURIComponent(client)}`);
  if (!res.ok) return null;
  const body = await res.json();
  if (!body.ok || !body.blob) return null;
  if (!force && body.hash && body.hash === getVaultHash(client)) return body;
  const dump = await decryptJson(key, body.blob);
  delete dump.schema_version;
  await loadAll(dump);
  setVaultHash(body.hash || '', client);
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
  // Environnement e2e (TESTING) : pas de polling/SSE en arrière-plan, les tests
  // déclenchent la synchro explicitement (bouton #btn-sync / syncNow()).
  const e2e = typeof window !== 'undefined' && window.FLOW_E2E;
  // EF-47 : le polling 5 s tourne TOUJOURS, en filet de sécurité du SSE (le flux SSE
  // peut être coupé par un proxy/onglet inactif). Il ne fait que détecter que le
  // serveur est en avance (hash différent) et passer la main à mergeplan.js.
  const pollTimer = setInterval(() => {
    if (typeof window !== 'undefined' && window.FLOW_E2E) return;
    if (!navigator.onLine || !getSessionKey()) return;
    const client = currentClient();
    fetch(`/api/sync/pull?client=${encodeURIComponent(client)}`)
      .then((r) => r.json())
      .then((body) => {
        if (body && body.ok && body.hash && body.hash !== getVaultHash(client)) {
          if (onCommit) onCommit(body.hash);
          else pullAndMerge(client);
        }
      })
      .catch(() => {});
  }, 5000);
  if (!e2e && typeof EventSource !== 'undefined') {
    es = new EventSource('/api/sync/events?client=' + encodeURIComponent(currentClient())
      + '&since=' + encodeURIComponent(getVaultHash()));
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
    if (pollTimer) clearInterval(pollTimer);
  };
}
