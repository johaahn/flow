import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = { documents: [], apprentissage: [], ecritures: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
}));

import { sha256File, labelNorm, findDuplicata, findDoublon, proposerCompte, enregistrerApprentissage, ajouterDocument } from '../../../app/static/js/documents-store.js';

beforeEach(() => { stores.documents = []; stores.apprentissage = []; stores.ecritures = []; });

describe('documents-store (EF-20/21/22)', () => {
  it('sha256File : hash hex stable', async () => {
    const f = new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' });
    const h1 = await sha256File(f);
    const h2 = await sha256File(new File([new Uint8Array([1, 2, 3])], 'b.pdf'));
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256File(new File([new Uint8Array([9])], 'c.pdf'))).not.toBe(h1);
  });

  it('labelNorm : casse, accents, espaces', () => {
    expect(labelNorm('  Chèque   Émis ')).toBe('cheque emis');
  });

  it('findDuplicata : hash présent dans les écritures', () => {
    const ecritures = [{ piece_hash: 'abc' }, { piece_hash: null }];
    expect(findDuplicata('abc', ecritures)).toBe(true);
    expect(findDuplicata('xyz', ecritures)).toBe(false);
  });

  it('findDoublon : même date + montant + fournisseur', () => {
    const ecritures = [
      { date: '2026-03-15', debit: 240, credit: 0, libelle: 'PAIEMENT FOURNISSEUR X', fournisseur: 'releve-mars' },
    ];
    expect(findDoublon('2026-03-15', -240, 'releve-mars', ecritures)).toBe(true);
    expect(findDoublon('2026-03-16', -240, 'releve-mars', ecritures)).toBe(false);
    expect(findDoublon('2026-03-15', -999, 'releve-mars', ecritures)).toBe(false);
    expect(findDoublon('2026-03-15', -240, 'autre', ecritures)).toBe(false);
  });

  it('apprentissage : proposerCompte puis renforcement', async () => {
    await enregistrerApprentissage('Paiement fournisseur X', 42);
    await enregistrerApprentissage('Paiement fournisseur X', 42);
    await enregistrerApprentissage('Paiement fournisseur X', 7);
    const p = await proposerCompte('Paiement fournisseur X');
    expect(p.compte_id).toBe(42);
    expect(p.confiance).toBeCloseTo(2 / 3);
  });

  it('ajouterDocument : même hash -> dejaConnu', async () => {
    const r1 = await ajouterDocument({ filename: 'a.pdf', fournisseur: 'f', hash: 'h1', contenu: null });
    const r2 = await ajouterDocument({ filename: 'a.pdf', fournisseur: 'f', hash: 'h1', contenu: null });
    expect(r1.dejaConnu).toBe(false);
    expect(r2.dejaConnu).toBe(true);
    expect(r2.document.id).toBe(r1.document.id);
  });
});
