// Tests unitaires MVP client — gestion des tiers (EF-61).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import { creerTiers, modifierTiers, archiverTiers, supprimerTiers, compteAutoTiers, listerTiers } from '../../../app/static/js/tiers.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.tiers = [];
  stores.ecritures = [];
  stores.releve_lignes = [];
  stores.doc_commerciaux = [];
});

describe('EF-61 gestion des tiers (V-TIER-1/2/3)', () => {
  it('compte auto 411 client / 401 fournisseur', () => {
    expect(compteAutoTiers('client', 123456789)).toBe('411456789'.slice(0, 9));
    expect(compteAutoTiers('fournisseur', 42)).toBe('401000042');
    expect(compteAutoTiers('salarie', 42)).toBeNull();
  });
  it('crée un client avec IBAN, délai et compte auto (V-TIER-1)', async () => {
    const r = await creerTiers({ type: 'client', nom: 'ACME', siret: '123 456 789 00012', email: 'a@acme.fr', iban: 'FR76 3000 6000 0112 3456 7890 189', delai_paiement_jours: 45 });
    expect(r.tiers.siret).toBe('12345678900012');
    expect(r.tiers.delai_paiement_jours).toBe(45);
    expect(r.tiers.compte_aux).toMatch(/^411/);
    expect(r.tiers.archive).toBe(false);
  });
  it('modifie les champs étendus', async () => {
    const { tiers } = await creerTiers({ type: 'fournisseur', nom: 'Fournisseur X' });
    const r = await modifierTiers(tiers.id, { email: 'x@f.fr', delai_paiement_jours: 60, iban: 'FR7630006000011234567890189' });
    expect(r.tiers.email).toBe('x@f.fr');
    expect(r.tiers.delai_paiement_jours).toBe(60);
  });
  it('un tiers référencé par un document ne peut être supprimé (V-TIER-3)', async () => {
    const { tiers } = await creerTiers({ type: 'client', nom: 'ACME' });
    stores.doc_commerciaux = [{ id: 1, tiers_id: tiers.id }];
    expect((await supprimerTiers(tiers.id)).error).toMatch(/documents/);
    const a = await archiverTiers(tiers.id);
    expect(a.tiers.archive).toBe(true);
    expect(await listerTiers('client')).toHaveLength(0);
  });
});
