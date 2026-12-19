// Tests unitaires MVP client — catalogue produits/services (EF-53, EF-63).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import { creerProduit, modifierProduit, supprimerProduit, archiverProduit, listerProduits, alertesStock } from '../../../app/static/js/catalogue.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.catalogue = [];
  stores.doc_commerciaux = [];
});

describe('EF-53 catalogue (V-CAT-1/2)', () => {
  it('crée un service et une marchandise avec stock', async () => {
    const s = await creerProduit({ type: 'service', nom: 'Conseil', prix_ht: 800, tva_taux: 20 });
    expect(s.produit.stock_qty).toBeNull(); // pas de stock sur un service
    const m = await creerProduit({ type: 'marchandise', nom: 'Widget', prix_ht: 100, prix_achat: 60, stock_qty: 10, stock_alerte: 2 });
    expect(m.produit.stock_qty).toBe(10);
    expect(m.produit.prix_achat).toBe(60);
  });
  it('anti-doublon sur le nom normalisé', async () => {
    await creerProduit({ type: 'service', nom: 'Conseil' });
    const r = await creerProduit({ type: 'service', nom: '  conseil ' });
    expect(r.error).toMatch(/déjà/);
  });
  it('refuse la suppression d\'un produit utilisé, autorise l\'archivage (V-CAT-2)', async () => {
    const { produit } = await creerProduit({ type: 'service', nom: 'Conseil' });
    stores.doc_commerciaux = [{ id: 1, lignes: [{ catalogue_id: produit.id }] }];
    expect((await supprimerProduit(produit.id)).error).toMatch(/archiver/);
    const a = await archiverProduit(produit.id);
    expect(a.produit.archive).toBe(true);
    expect(await listerProduits({ type: 'service' })).toHaveLength(0); // archivé filtré
    expect(await listerProduits({ type: 'service', inclureArchives: true })).toHaveLength(1);
  });
});

describe('EF-63 alertes stock (V-STK-2)', () => {
  it('remonte les marchandises sous le seuil', async () => {
    await creerProduit({ type: 'marchandise', nom: 'A', stock_qty: 1, stock_alerte: 2 });
    await creerProduit({ type: 'marchandise', nom: 'B', stock_qty: 5, stock_alerte: 2 });
    await creerProduit({ type: 'service', nom: 'C' });
    const alertes = await alertesStock();
    expect(alertes.map((p) => p.nom)).toEqual(['A']);
  });
});
