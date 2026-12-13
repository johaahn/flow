// Synchronisation : envoie les blocs de changement au serveur quand la connexion revient.

import { getChanges, clearChanges } from './db-local.js';

export async function syncNow() {
  const changes = await getChanges();
  if (changes.length === 0) {
    return { ok: true, sent: 0, message: 'Aucun changement à synchroniser' };
  }
  const blocks = changes.map(({ op, data, key }) => ({ op, data, key }));
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocks, label: `Sync de ${blocks.length} changement(s)` }),
  });
  if (!res.ok) {
    return { ok: false, sent: 0, message: `Erreur serveur (${res.status})` };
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
