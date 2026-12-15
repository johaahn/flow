import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = { tiers: [], ecritures: [], releve_lignes: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  TYPES_TIERS, siretNorm, creerTiers, modifierTiers, supprimerTiers,
  rechercherTiers, listerTiers, soldeTiers,
} from '../../../app/static/js/tiers.js';

beforeEach(() => { stores.tiers = []; stores.ecritures = []; stores.releve_lignes = []; });

describe('tiers (EF-33)', () => {
  it('creerTiers : anti-doublon sur (nom_norm, type) et normalisation SIREN', async () => {
    const r1 = await creerTiers({ type: 'fournisseur', nom: 'Acme SARL', siret: '123 456 789 00012' });
    expect(r1.created).toBe(true);
    expect(r1.tiers.siret).toBe('12345678900012');
    const r2 = await creerTiers({ type: 'fournisseur', nom: 'acme sarl' });
    expect(r2.created).toBe(false);
    expect(r2.tiers.id).toBe(r1.tiers.id);
    const r3 = await creerTiers({ type: 'client', nom: 'Acme SARL' });
    expect(r3.tiers.id).not.toBe(r1.tiers.id);
  });

  it('creerTiers : type invalide / nom vide', async () => {
    expect((await creerTiers({ type: 'x', nom: 'A' })).error).toMatch(/invalide/);
    expect((await creerTiers({ type: 'client', nom: ' ' })).error).toMatch(/vide/);
    expect(TYPES_TIERS).toEqual(['fournisseur', 'client', 'salarie', 'actionnaire']);
  });

  it('modifierTiers + supprimerTiers avec garde-fou', async () => {
    const { tiers } = await creerTiers({ type: 'client', nom: 'Client B', compte_aux: '411001' });
    const mod = await modifierTiers(tiers.id, { nom: 'Client B2', compte_aux: '411002' });
    expect(mod.tiers.nom_norm).toBe('client b2');
    expect(mod.tiers.compte_aux).toBe('411002');
    expect((await supprimerTiers(tiers.id)).ok).toBe(true);
    expect(stores.tiers).toHaveLength(0);
    const { tiers: t2 } = await creerTiers({ type: 'client', nom: 'Client C' });
    stores.ecritures.push({ id: 1, tiers_id: t2.id, debit: 100, credit: 0, etat: 'valide' });
    expect((await supprimerTiers(t2.id)).error).toMatch(/référencé/);
    stores.ecritures = [];
    stores.releve_lignes.push({ id: 9, tiers_id: t2.id });
    expect((await supprimerTiers(t2.id)).error).toMatch(/référencé/);
    expect((await supprimerTiers(9999)).error).toMatch(/introuvable/);
  });

  it('rechercherTiers : insensible casse/accents, filtre par type', async () => {
    await creerTiers({ type: 'client', nom: 'Boulangerie Dupont' });
    await creerTiers({ type: 'fournisseur', nom: 'Dupont Fournitures' });
    expect(await rechercherTiers('DUPONT')).toHaveLength(2);
    expect(await rechercherTiers('dupont', 'client')).toHaveLength(1);
    expect(await rechercherTiers('')).toEqual([]);
  });

  it('listerTiers : solde et nb_ecritures (états brouillon/valide uniquement)', async () => {
    const { tiers } = await creerTiers({ type: 'fournisseur', nom: 'Fourn X', compte_aux: '401001' });
    stores.ecritures.push(
      { id: 1, tiers_id: tiers.id, debit: 0, credit: 250, etat: 'valide' },
      { id: 2, tiers_id: tiers.id, debit: 0, credit: 50, etat: 'brouillon' },
      { id: 3, tiers_id: tiers.id, debit: 999, credit: 0, etat: 'erreur' },
    );
    const liste = await listerTiers('fournisseur');
    expect(liste).toHaveLength(1);
    expect(liste[0].solde).toBeCloseTo(-300);
    expect(liste[0].nb_ecritures).toBe(2);
    expect(await listerTiers('actionnaire')).toEqual([]);
    expect(soldeTiers(stores.ecritures, tiers.id)).toBeCloseTo(-300);
  });
});
