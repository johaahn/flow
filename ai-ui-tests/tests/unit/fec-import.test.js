import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire, putMany espionné
const stores = {};
let putManyCalls = 0;
let putManyItems = 0;
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  putMany: async (s, items) => { putManyCalls++; putManyItems += items.length; for (const v of items) { stores[s] = stores[s] || []; stores[s].push(v); } },
  yieldUi: async () => {},
}));

import { importFecRows } from '../../../app/static/js/fec.js';

function row(i) {
  return {
    JournalCode: 'VTE', JournalLib: 'Ventes', EcritureNum: `FEC${i}`,
    EcritureDate: '20260315', CompteNum: '707000', CompteLib: 'Ventes',
    EcritureLib: `Vente ${i}`, Debit: '0,00', Credit: '100,00', PieceRef: `P${i}`,
  };
}

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  putManyCalls = 0;
  putManyItems = 0;
});

describe('EF-46 — import FEC par batchs avec progression', () => {
  it('insère tout, appelle onProgress avec done croissant, final = total', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => row(i));
    const appels = [];
    const r = await importFecRows(rows, 'test.fec', (done, total) => appels.push([done, total]));
    expect(r.inserees).toBe(1200);
    expect(r.doublons).toBe(0);
    expect(r.lignes).toBe(1200);
    expect(stores.ecritures).toHaveLength(1200);
    // batchs de 500 : flush à 500, 1000 + flush final (200) => 3 putMany, 1200 items
    expect(putManyCalls).toBe(3);
    expect(putManyItems).toBe(1200);
    // progression : (500,1200), (1000,1200), (1200,1200)
    expect(appels).toEqual([[500, 1200], [1000, 1200], [1200, 1200]]);
  });

  it('idempotence : réimport du même fichier -> 0 insérée, tout en doublons', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(i));
    await importFecRows(rows, 'a.fec');
    const r2 = await importFecRows(rows, 'a.fec');
    expect(r2.inserees).toBe(0);
    expect(r2.doublons).toBe(10);
    expect(stores.ecritures).toHaveLength(10);
  });

  it('sans onProgress, l\'import fonctionne quand même', async () => {
    const r = await importFecRows([row(1)], 'a.fec');
    expect(r.inserees).toBe(1);
  });
});
