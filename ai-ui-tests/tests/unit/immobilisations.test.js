import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  creerImmobilisation, listerImmobilisations, getImmobilisation,
  updateImmobilisation, supprimerImmobilisation, cederImmobilisation,
  tableauAmortissement, dotationExercice, vncAu, proposerDotationsAmortissements,
} from '../../../app/static/js/immobilisations.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
});

describe('Immobilisations — CRUD', () => {
  it('creerImmobilisation valide les champs requis', async () => {
    expect((await creerImmobilisation({})).error).toMatch(/Désignation/);
    expect((await creerImmobilisation({ designation: 'PC' })).error).toMatch(/acquisition/);
    expect((await creerImmobilisation({ designation: 'PC', date_acquisition: '2025-01-15' })).error).toMatch(/Valeur/);
    expect((await creerImmobilisation({ designation: 'PC', date_acquisition: '2025-01-15', valeur_origine: 1000, duree_annees: 5, mode: 'lineaire', compte_immo: '2154', compte_amort: '28154', compte_dotation: '68114' })).immo).toBeTruthy();
  });

  it('creerImmobilisation refuse un mode invalide', async () => {
    const r = await creerImmobilisation({
      designation: 'X', date_acquisition: '2025-01-01', valeur_origine: 100,
      duree_annees: 3, mode: 'bogus', compte_immo: '2', compte_amort: '28', compte_dotation: '681',
    });
    expect(r.error).toMatch(/Mode/);
  });

  it('lister / get / update / supprimer', async () => {
    const { immo } = await creerImmobilisation({
      designation: 'Véhicule', date_acquisition: '2025-03-01', valeur_origine: 20000,
      duree_annees: 5, mode: 'degressif', compte_immo: '2182', compte_amort: '28182', compte_dotation: '68112',
    });
    expect(await listerImmobilisations()).toHaveLength(1);
    expect((await getImmobilisation(immo.id)).designation).toBe('Véhicule');
    const r = await updateImmobilisation(immo.id, { designation: 'Véhicule utilitaire' });
    expect(r.immo.designation).toBe('Véhicule utilitaire');
    await supprimerImmobilisation(immo.id);
    expect(await listerImmobilisations()).toHaveLength(0);
  });
});

describe('Immobilisations — amortissement linéaire', () => {
  it('tableau linéaire : prorata temporis + annuités constantes', () => {
    const immo = {
      valeur_origine: 12000, duree_annees: 4, mode: 'lineaire',
      date_acquisition: '2025-07-01', // prorata = (13-7)/12 = 0.5
    };
    const tab = tableauAmortissement(immo);
    expect(tab).toHaveLength(4);
    // 1ère année : 3000 * 0.5 = 1500
    expect(tab[0].dotation).toBe(1500);
    // Années suivantes : 3000 chacune
    expect(tab[1].dotation).toBe(3000);
    expect(tab[2].dotation).toBe(3000);
    // Dernière année : solde le VNC restant (12000 - 1500 - 3000 - 3000 = 4500)
    expect(tab[3].dotation).toBe(4500);
    expect(tab[3].vnc).toBe(0);
    expect(tab[3].cumul).toBe(12000);
  });

  it('dotationExercice retourne la bonne annuité', () => {
    const immo = {
      valeur_origine: 10000, duree_annees: 5, mode: 'lineaire',
      date_acquisition: '2025-01-01', statut: 'active',
    };
    expect(dotationExercice(immo, 2025)).toBe(2000);
    expect(dotationExercice(immo, 2029)).toBe(2000);
    expect(dotationExercice(immo, 2030)).toBe(0);
  });
});

describe('Immobilisations — amortissement dégressif', () => {
  it('tableau dégressif : taux sur VNC décroissante', () => {
    const immo = {
      valeur_origine: 10000, duree_annees: 5, mode: 'degressif',
      taux_degressif: 1.5, date_acquisition: '2025-01-01',
    };
    const tab = tableauAmortissement(immo);
    expect(tab.length).toBeGreaterThanOrEqual(5);
    // Le cumul final = valeur origine, VNC final = 0
    const last = tab[tab.length - 1];
    expect(last.vnc).toBe(0);
    expect(last.cumul).toBeCloseTo(10000, 1);
    // La dotation décroît (taux dégressif sur VNC décroissante)
    for (let i = 1; i < tab.length - 1; i++) {
      expect(tab[i].dotation).toBeLessThanOrEqual(tab[i - 1].dotation + 0.01);
    }
  });
});

describe('Immobilisations — cession', () => {
  it('cederImmobilisation calcule VNC et résultat', async () => {
    const { immo } = await creerImmobilisation({
      designation: 'Machine', date_acquisition: '2025-01-01', valeur_origine: 10000,
      duree_annees: 5, mode: 'lineaire', compte_immo: '2155', compte_amort: '28155', compte_dotation: '68115',
    });
    const r = await cederImmobilisation(immo.id, { date_cession: '2027-06-30', prix_cession: 8000 });
    expect(r.error).toBeUndefined();
    expect(r.immo.statut).toBe('cedee');
    // VNC fin 2027 = 10000 - 3*2000 = 4000, résultat = 8000 - 4000 = 4000
    expect(r.vnc_cession).toBe(4000);
    expect(r.resultat_cession).toBe(4000);
  });

  it('refuse une double cession', async () => {
    const { immo } = await creerImmobilisation({
      designation: 'X', date_acquisition: '2025-01-01', valeur_origine: 1000,
      duree_annees: 3, mode: 'lineaire', compte_immo: '2', compte_amort: '28', compte_dotation: '681',
    });
    await cederImmobilisation(immo.id, { date_cession: '2026-01-01', prix_cession: 500 });
    const r = await cederImmobilisation(immo.id, { date_cession: '2027-01-01', prix_cession: 400 });
    expect(r.error).toMatch(/déjà cédée/);
  });
});

describe('Immobilisations — propositions de dotation', () => {
  it('proposerDotationsAmortissements agrège les dotations de l\'année', async () => {
    await creerImmobilisation({
      designation: 'A', date_acquisition: '2025-01-01', valeur_origine: 10000,
      duree_annees: 5, mode: 'lineaire', compte_immo: '2', compte_amort: '28', compte_dotation: '681',
      exercice_id: 100,
    });
    await creerImmobilisation({
      designation: 'B', date_acquisition: '2025-01-01', valeur_origine: 6000,
      duree_annees: 3, mode: 'lineaire', compte_immo: '2', compte_amort: '28', compte_dotation: '681',
      exercice_id: 100,
    });
    const lignes = await proposerDotationsAmortissements(100, 2025);
    expect(lignes).toHaveLength(2);
    expect(lignes[0].montant).toBe(2000);
    expect(lignes[1].montant).toBe(2000);
  });
});
