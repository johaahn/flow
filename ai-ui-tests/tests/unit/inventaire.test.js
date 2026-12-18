import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  tauxDepreciationCreance, proposerDepreciationsCreances,
  proposerDepreciationsStocks, creerProvisionRisque,
  genererEcrituresInventaire, listerSessionsInventaire, listerPropositionsInventaire,
  proposerDotationsAmort,
} from '../../../app/static/js/inventaire.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [
    { id: 1, numero: '411001', libelle: 'Client Dupont' },
    { id: 2, numero: '707000', libelle: 'Ventes' },
    { id: 3, numero: '512000', libelle: 'Banque' },
    { id: 4, numero: '311000', libelle: 'Stock marchandises' },
  ];
  stores.tiers = [{ id: 50, nom: 'Client Dupont', type: 'client' }];
  stores.ecritures = [];
  stores.exercices = [{ id: 100, date_debut: '2025-01-01', date_fin: '2025-12-31' }];
  stores.immobilisations = [];
});

describe('Inventaire — taux de dépréciation créance', () => {
  it('taux selon l\'ancienneté', () => {
    expect(tauxDepreciationCreance(30)).toBe(0);
    expect(tauxDepreciationCreance(200)).toBe(0.5);
    expect(tauxDepreciationCreance(400)).toBe(1);
    expect(tauxDepreciationCreance(10, true)).toBe(1); // contentieux
  });
});

describe('Inventaire — dépréciation créances', () => {
  it('propose une dépréciation pour une créance échue > 1 an', async () => {
    stores.ecritures = [
      { id: 1, date: '2024-06-01', compte_id: 1, tiers_id: 50, debit: 1000, credit: 0, etat: 'valide', exercice_id: 100 },
    ];
    const lignes = await proposerDepreciationsCreances(100, '2025-12-31');
    expect(lignes).toHaveLength(1);
    expect(lignes[0].type).toBe('depreciation_creance');
    expect(lignes[0].taux).toBe(1);
    expect(lignes[0].montant).toBe(1000);
    expect(lignes[0].debit.compte).toBe('6816');
    expect(lignes[0].credit.compte).toBe('4916');
  });

  it('ignore les créances récentes (< 6 mois)', async () => {
    stores.ecritures = [
      { id: 1, date: '2025-12-01', compte_id: 1, tiers_id: 50, debit: 1000, credit: 0, etat: 'valide', exercice_id: 100 },
    ];
    const lignes = await proposerDepreciationsCreances(100, '2025-12-31');
    expect(lignes).toHaveLength(0);
  });
});

describe('Inventaire — dépréciation stocks', () => {
  it('calcule un forfait sur le stock total', async () => {
    stores.ecritures = [
      { id: 1, date: '2025-06-01', compte_id: 4, debit: 5000, credit: 0, etat: 'valide', exercice_id: 100 },
    ];
    const lignes = await proposerDepreciationsStocks(100, 10);
    expect(lignes).toHaveLength(1);
    expect(lignes[0].montant).toBe(500);
    expect(lignes[0].stock_total).toBe(5000);
  });

  it('retourne vide si taux = 0', async () => {
    const lignes = await proposerDepreciationsStocks(100, 0);
    expect(lignes).toHaveLength(0);
  });
});

describe('Inventaire — provision pour risque', () => {
  it('crée une proposition de provision', async () => {
    const r = await creerProvisionRisque({ exercice_id: 100, libelle: 'Litige prud\'hommes', montant: 5000 });
    expect(r.proposition).toBeTruthy();
    expect(r.proposition.debit.compte).toBe('6815');
    expect(r.proposition.credit.compte).toBe('1511');
    expect(r.proposition.montant).toBe(5000);
    expect(await listerPropositionsInventaire()).toHaveLength(1);
  });

  it('refuse un montant invalide', async () => {
    expect((await creerProvisionRisque({ libelle: 'X', montant: -5 })).error).toBeTruthy();
    expect((await creerProvisionRisque({ montant: 100 })).error).toBeTruthy();
  });
});

describe('Inventaire — génération globale', () => {
  it('génère une session avec les propositions', async () => {
    stores.immobilisations = [{
      id: 1, designation: 'PC', date_acquisition: '2025-01-01', valeur_origine: 12000,
      duree_annees: 4, mode: 'lineaire', taux_degressif: null,
      compte_immo: '2154', compte_amort: '28154', compte_dotation: '68114',
      exercice_id: 100, statut: 'active',
    }];
    stores.ecritures = [
      { id: 1, date: '2024-03-01', compte_id: 1, tiers_id: 50, debit: 2000, credit: 0, etat: 'valide', exercice_id: 100 },
    ];
    const r = await genererEcrituresInventaire(100, 2025, '2025-12-31', {
      inclureAmortissements: true,
      inclureDepreciationCreances: true,
      tauxDepreciationStock: 5,
    });
    expect(r.session.nb_propositions).toBeGreaterThanOrEqual(2); // amort + créance
    const sessions = await listerSessionsInventaire(100);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].annee).toBe(2025);
  });
});
