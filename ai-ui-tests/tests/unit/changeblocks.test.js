import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
  getChanges: async () => [...(stores.change_blocks || [])],
}));

import { applyChangeBlocks, STORE_BY_OP } from '../../../app/static/js/changeblocks.js';

beforeEach(() => { for (const k of Object.keys(stores)) delete stores[k]; });

describe('EF-47 — applyChangeBlocks (replay après pull de conflit)', () => {
  it('insert / update / delete sont réappliqués sur la base serveur', async () => {
    // base tirée du serveur
    stores.ecritures = [{ id: 1, libelle: 'depuis serveur', debit: 0, credit: 100 }];
    stores.change_blocks = [
      { op: 'insert_ecriture', data: { id: 2, libelle: 'local A', debit: 50, credit: 0 } },
      { op: 'update_ecriture', data: { id: 1, libelle: 'modifié localement' } },
      { op: 'delete_ecriture', data: { id: 9 } },
      { op: 'op_inconnue', data: {} },
    ];
    stores.ecritures.push({ id: 9, libelle: 'à supprimer' });
    await applyChangeBlocks();
    const ecs = stores.ecritures;
    expect(ecs.find((e) => e.id === 2).libelle).toBe('local A');
    expect(ecs.find((e) => e.id === 1).libelle).toBe('modifié localement');
    expect(ecs.find((e) => e.id === 1).credit).toBe(100); // champ non écrasé par l'update
    expect(ecs.find((e) => e.id === 9)).toBeUndefined();
  });

  it('mapping des stores', () => {
    expect(STORE_BY_OP).toEqual({ ecriture: 'ecritures', compte: 'comptes', journal: 'journaux', exercice: 'exercices' });
  });
});
