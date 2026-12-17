// EF-47 : réapplication des blocs de changement locaux par-dessus un état tiré du
// serveur (résolution de conflit 409 : push -> pull -> replay -> push).

import { getAll, put, del, getChanges } from './db-local.js';

export const STORE_BY_OP = { ecriture: 'ecritures', compte: 'comptes', journal: 'journaux', exercice: 'exercices' };

export async function applyChangeBlocks() {
  const blocks = await getChanges();
  for (const b of blocks) {
    const m = String(b.op || '').match(/^(insert|update|delete)_(\w+)$/);
    if (!m) continue;
    const store = STORE_BY_OP[m[2]];
    if (!store) continue;
    if (m[1] === 'delete') await del(store, b.data.id);
    else if (m[1] === 'insert') await put(store, { ...b.data });
    else {
      const rows = await getAll(store);
      const row = rows.find((r) => r.id === b.data.id);
      if (row) await put(store, { ...row, ...b.data });
    }
  }
}
