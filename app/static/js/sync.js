// Synchronisation : envoie les blocs de changement au serveur quand la connexion revient.

import {
  getChanges, clearChanges, getSchemaVersion, applySchemaMigrations,
} from './db-local.js';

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
  const blocks = changes.map(({ op, data, key }) => ({ op, data, key }));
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
    return { ok: true, sent: blocks.length, data: body.data, errors: body.result.errors };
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
  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
  };
}
