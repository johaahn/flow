// Synchronisation : envoie les blocs de changement au serveur quand la connexion revient.

import {
  getChanges, clearChanges, getSchemaVersion, applySchemaMigrations,
  getAll, replaceAll,
} from './db-local.js';
import { applyActions } from './merge.js';

const HEAD_KEY = 'flow-sync-head';

export function getSyncHead() {
  try {
    return localStorage.getItem(HEAD_KEY) || '';
  } catch (e) {
    return '';
  }
}

function setSyncHead(head) {
  try {
    localStorage.setItem(HEAD_KEY, head);
  } catch (e) { /* stockage indisponible */ }
}

// EF-18 : pull des actions serveur depuis le dernier head connu, puis merge local.
async function pullAndMerge() {
  const res = await fetch(`/api/sync/pull?since=${encodeURIComponent(getSyncHead())}`);
  if (!res.ok) return null;
  const body = await res.json();
  if (!body.ok) return null;
  const merged = applyActions(await getAll('ecritures'), body.actions);
  await replaceAll('ecritures', merged);
  setSyncHead(body.head || '');
  return body;
}

// EF-10 : si le serveur refuse la version du client (409 upgrade_required),
// le client applique d'abord la mise à jour de schéma localement, puis réessaie.
async function upgradeLocalSchema() {
  const res = await fetch('/api/schema');
  if (!res.ok) return false;
  const body = await res.json();
  if (!body.ok) return false;
  await applySchemaMigrations(getSchemaVersion(), body.migrations);
  return true;
}

export async function syncNow() {
  const changes = await getChanges();
  if (changes.length === 0) {
    return { ok: true, sent: 0, message: 'Aucun changement à synchroniser' };
  }
  const blocks = changes.map(({ op, data, key, ts }) => ({ op, data, key, ts }));
  const doSync = () => fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schema_version: getSchemaVersion(),
      blocks,
      label: `Sync de ${blocks.length} changement(s)`,
    }),
  });
  let res = await doSync();
  if (res.status === 409) {
    const body = await res.json();
    if (body.upgrade_required) {
      const upgraded = await upgradeLocalSchema();
      if (upgraded) res = await doSync();
    }
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    return {
      ok: false,
      sent: 0,
      message: body.error || `Erreur serveur (${res.status})`,
      upgrade_required: body.upgrade_required || false,
    };
  }
  const body = await res.json();
  if (body.ok) {
    await clearChanges();
    setSyncHead(body.result.head || getSyncHead());
    const pulled = await pullAndMerge();
    return {
      ok: true,
      sent: blocks.length,
      data: body.data,
      errors: body.result.errors,
      pulled: pulled ? pulled.actions.length : 0,
    };
  }
  return { ok: false, sent: 0, message: body.error || 'Erreur de synchronisation' };
}

export function setupAutoSync(onStatus) {
  const update = () => {
    const online = navigator.onLine;
    if (onStatus) onStatus(online);
    if (online) {
      syncNow().then((r) => {
        if (onStatus && r.ok && r.sent > 0) onStatus(true, r);
      });
    }
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();

  // EF-28 : notification quasi temps réel — SSE /api/sync/events (hash uniquement),
  // repli polling <= 5 s si EventSource indisponible. À réception : pull+merge auto.
  let es = null;
  let pollTimer = null;
  if (typeof EventSource !== 'undefined') {
    es = new EventSource('/api/sync/events?since=' + encodeURIComponent(getSyncHead()));
    es.addEventListener('commit', () => { pullAndMerge().then(() => { if (onStatus) onStatus(true); }); });
    es.onerror = () => { /* le navigateur retente la connexion SSE */ };
  } else {
    pollTimer = setInterval(() => { if (navigator.onLine) pullAndMerge(); }, 5000);
  }

  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
    if (es) es.close();
    if (pollTimer) clearInterval(pollTimer);
  };
}
