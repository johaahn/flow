// MVP rôle client (EF-60) — messagerie expert-comptable <-> client, par client du
// cabinet. Les messages vivent dans IndexedDB local (chiffrés dans le blob de
// synchro) ; le quasi temps réel passe par le mécanisme existant (SSE EF-28 +
// bus multi-fenêtres EF-2) : aucune donnée côté serveur en clair.

import { getAll, put } from './db-local.js';
import { notifyChanged } from './bus.js';

const nouvelId = () => Date.now() + Math.floor(Math.random() * 1e6);

// fromRole : 'expert' | 'client' — docId optionnel (commentaire sur un document).
export async function envoyerMessage({ client_id, from_role, from_user_id, body, doc_id = null }) {
  body = String(body || '').trim();
  if (!body) return { error: 'message vide' };
  if (!['expert', 'client'].includes(from_role)) return { error: `rôle invalide : ${from_role}` };
  const msg = {
    id: nouvelId(),
    client_id: client_id || 'default',
    from_role, from_user_id: from_user_id || null,
    body, doc_id,
    ts: new Date().toISOString(),
    lu: from_role === 'client' ? false : true, // le client a lu son propre envoi ; l'expert non
  };
  await put('messages', msg);
  notifyChanged();
  return { message: msg };
}

export async function listerMessages(client_id = 'default', { doc_id = null } = {}) {
  const tous = await getAll('messages');
  return tous
    .filter((m) => m.client_id === (client_id || 'default') && (!doc_id || m.doc_id === doc_id))
    .sort((a, b) => a.ts.localeCompare(b.ts));
}

export async function marquerLus(client_id = 'default', forRole = 'expert') {
  const tous = await getAll('messages');
  let nb = 0;
  for (const m of tous) {
    if (m.client_id === (client_id || 'default') && !m.lu && m.from_role !== forRole) {
      m.lu = true;
      await put('messages', m);
      nb++;
    }
  }
  if (nb) notifyChanged();
  return { nb };
}

export async function nonLus(client_id = 'default', forRole = 'expert') {
  const tous = await getAll('messages');
  return tous.filter((m) => m.client_id === (client_id || 'default') && !m.lu && m.from_role !== forRole).length;
}
