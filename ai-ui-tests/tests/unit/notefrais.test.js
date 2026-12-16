import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = { releve_lignes: [], sessions_import: [], releves_mensuels: [], tiers: [], apprentissage: [], comptes: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
}));

import { importerNoteDeFrais, tiersNoteDeFrais, TYPE_NOTE_FRAIS } from '../../../app/static/js/notefrais.js';

beforeEach(() => { for (const k of Object.keys(stores)) stores[k] = []; });

describe('notes de frais (EF-36)', () => {
  it('tiersNoteDeFrais : seulement salariés et associés', async () => {
    stores.tiers.push(
      { id: 1, type: 'salarie', nom: 'Martin', compte_aux: '421001' },
      { id: 2, type: 'actionnaire', nom: 'Associé X', compte_aux: '455001' },
      { id: 3, type: 'fournisseur', nom: 'Acme' },
    );
    const ok = await tiersNoteDeFrais();
    expect(ok.map((t) => t.id)).toEqual([1, 2]);
  });

  it('importerNoteDeFrais : lignes OCR -> charges + remboursement 421, groupe équilibré', async () => {
    stores.comptes.push(
      { id: 10, numero: '625', libelle: 'Déplacements' },
      { id: 11, numero: '421', libelle: 'Personnel' },
    );
    stores.tiers.push({ id: 1, type: 'salarie', nom: 'Martin', compte_aux: null });
    const r = await importerNoteDeFrais({
      nom: 'note-martin-mars.pdf', hash: 'h1',
      lignesOcr: [
        { date: '2026-03-05', libelle: 'Train Paris-Lyon', montant: -75.5 },
        { date: '2026-03-06', libelle: 'Repas client', montant: -42.0 },
      ],
      tiers: stores.tiers[0],
    });
    expect(r.nb).toBe(3); // 2 charges + 1 remboursement
    expect(r.session.type_document).toBe(TYPE_NOTE_FRAIS);
    const lignes = stores.releve_lignes;
    expect(lignes.every((l) => l.groupe_id === 'notefrais:h1' && l.statut === 'propose')).toBe(true);
    const charges = lignes.filter((l) => l.role === 'charge');
    const remb = lignes.find((l) => l.role === 'tiers');
    expect(charges.map((l) => l.montant)).toEqual([75.5, 42.0]); // débit 6xx
    expect(remb.montant).toBeCloseTo(-117.5);                    // crédit 421
    expect(remb.compte_id).toBe(11);                               // 421
    expect(lignes.reduce((s, l) => s + l.montant, 0)).toBeCloseTo(0); // équilibré
    expect(lignes.every((l) => l.tiers_id === 1)).toBe(true);
  });

  it('associé : remboursement sur 455 via compte_aux', async () => {
    stores.comptes.push({ id: 20, numero: '455', libelle: 'Associés' });
    stores.tiers.push({ id: 2, type: 'actionnaire', nom: 'Associé X', compte_aux: '455001' });
    const r = await importerNoteDeFrais({
      nom: 'note-assoc.pdf', hash: 'h2',
      lignesOcr: [{ date: '2026-03-07', libelle: ' essence', montant: -60 }],
      tiers: stores.tiers[0],
    });
    const remb = stores.releve_lignes.find((l) => l.role === 'tiers');
    expect(remb.compte_id).toBe(20); // 455 (via compte_aux 455001 -> préfixe 455)
    expect(remb.montant).toBe(-60);
    expect(r.nb).toBe(2);
  });
});
