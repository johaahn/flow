import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = { sessions_import: [], releves_mensuels: [], releve_lignes: [], apprentissage: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
}));

import {
  TYPES_DOCUMENTS, creerSession, listerRelevesMensuels, validerLigne,
  contenuNorm, proposerCompteEtTiers, enregistrerApprentissage2d, groupesDesequilibres,
  ecrituresDuGroupe,
} from '../../../app/static/js/imports.js';

beforeEach(() => {
  stores.sessions_import = []; stores.releves_mensuels = [];
  stores.releve_lignes = []; stores.apprentissage = [];
});

describe('sessions import / relevés mensuels (EF-32)', () => {
  it('creerSession met à jour le relevé mensuel (IMP-1/2/5)', async () => {
    const s = await creerSession({ type_document: 'releve_bancaire', source: 'pdf', reference: ' releve-mars.pdf ', date: '2026-03-31' });
    expect(s.periode).toBe('2026-03');
    expect(TYPES_DOCUMENTS).toContain('facture_achat');
    stores.releve_lignes.push(
      { id: 1, type_document: 'releve_bancaire', date: '2026-03-05', statut: 'propose' },
      { id: 2, type_document: 'releve_bancaire', date: '2026-03-12', statut: 'propose' },
      { id: 3, type_document: 'facture_achat', date: '2026-03-12', statut: 'propose' },
    );
    let releves = await listerRelevesMensuels('releve_bancaire');
    expect(releves).toHaveLength(1);
    expect(releves[0].nb_lignes_total).toBe(2);
    expect(releves[0].nb_lignes_restantes).toBe(2);
    expect(releves[0].statut).toBe('en_cours');
    await validerLigne(1);
    releves = await listerRelevesMensuels('releve_bancaire');
    expect(releves[0].nb_lignes_validees).toBe(1);
    expect(releves[0].nb_lignes_restantes).toBe(1);
    await validerLigne(2);
    releves = await listerRelevesMensuels('releve_bancaire');
    expect(releves[0].statut).toBe('solde');
    expect(releves[0].nb_lignes_restantes).toBe(0);
    expect((await validerLigne(999)).error).toMatch(/introuvable/);
  });
});

describe('groupes de lignes (IMP-7)', () => {
  it('groupesDesequilibres : somme nulle = OK, sinon groupe signalé', () => {
    const lignes = [
      { groupe_id: 'g1', montant: 100 }, { groupe_id: 'g1', montant: -100 },
      { groupe_id: 'g2', montant: 100 }, { groupe_id: 'g2', montant: -90 },
      { montant: 50 }, // sans groupe_id : ignoré
    ];
    const deseq = groupesDesequilibres(lignes);
    expect(deseq.has('g1')).toBe(false);
    expect(deseq.has('g2')).toBe(true);
    expect(deseq.size).toBe(1);
    expect(groupesDesequilibres([]).size).toBe(0);
  });
});

describe('lien facture -> écritures (V-LIEN-2)', () => {
  it('ecrituresDuGroupe : filtre les écritures du groupe', () => {
    const ecritures = [
      { id: 1, groupe_id: 'superpdp:A1' }, { id: 2, groupe_id: 'superpdp:A1' },
      { id: 3, groupe_id: 'facturex:h9' }, { id: 4, groupe_id: null },
    ];
    expect(ecrituresDuGroupe(ecritures, 'superpdp:A1').map((e) => e.id)).toEqual([1, 2]);
    expect(ecrituresDuGroupe(ecritures, null)).toEqual([]);
    expect(ecrituresDuGroupe(ecritures, 'inconnu')).toEqual([]);
  });
});

describe('apprentissage 2D compte + tiers (IMP-9/10)', () => {
  it('contenuNorm : libellé > fournisseur > SIREN', () => {
    expect(contenuNorm({ libelle: 'PAIEMENT CARTE', fournisseur: 'X' })).toBe('paiement carte');
    expect(contenuNorm({ fournisseur: 'Acme SARL' })).toBe('acme sarl');
    expect(contenuNorm({ siren: '123 456 789 00012' })).toBe('12345678900012');
    expect(contenuNorm({})).toBe('');
    expect(contenuNorm(null)).toBe('');
  });

  it('proposition vide sans apprentissage, puis réinjection après correction (IMP-10)', async () => {
    const donnees = { fournisseur: 'Acme SARL', siren: '12345678900012', total: 120 };
    let prop = await proposerCompteEtTiers(donnees);
    expect(prop.compte_id).toBeNull();
    expect(prop.tiers_id).toBeNull();
    // correction opérateur : compte 2 + tiers 42 enregistrés deux fois
    await enregistrerApprentissage2d('Acme SARL', 2, 42);
    await enregistrerApprentissage2d('Acme SARL', 2, 42);
    prop = await proposerCompteEtTiers(donnees);
    expect(prop.compte_id).toBe(2);
    expect(prop.tiers_id).toBe(42);
    expect(prop.confiance).toBe(1);
    // prochaine facture du même fournisseur (casse différente) : même proposition
    const prop2 = await proposerCompteEtTiers({ fournisseur: 'ACME sarl', total: 80 });
    expect(prop2.compte_id).toBe(2);
    expect(prop2.tiers_id).toBe(42);
    // chaîne JSON acceptée aussi
    const prop3 = await proposerCompteEtTiers('{"fournisseur": "Acme SARL"}');
    expect(prop3.tiers_id).toBe(42);
    // sans compte_id, rien n'est enregistré
    await enregistrerApprentissage2d('X', null, 1);
    expect(stores.apprentissage).toHaveLength(1);
  });
});
