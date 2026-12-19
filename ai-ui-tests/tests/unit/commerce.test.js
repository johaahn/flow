// Tests unitaires du MVP rôle client — documents commerciaux (EF-52..56, EF-62, EF-63).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  calculerTotaux, numeroSuivant, echeanceDepuisTiers,
  creerDocument, convertirDevisEnFacture, validerFactureOut,
  enregistrerPaiementIn, genererPain001, statutRelance, relancesDues,
  supprimerDocument, listerDocuments,
} from '../../../app/static/js/commerce.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [
    { id: 1, numero: '411000', libelle: 'Clients' },
    { id: 2, numero: '707000', libelle: 'Ventes' },
    { id: 3, numero: '445700', libelle: 'TVA collectée' },
    { id: 4, numero: '401000', libelle: 'Fournisseurs' },
    { id: 5, numero: '512000', libelle: 'Banque' },
  ];
  stores.journaux = [{ id: 10, code: 'VTE' }, { id: 11, code: 'BQ' }];
  stores.exercices = [{ id: 100, date_debut: '2026-01-01', date_fin: '2026-12-31' }];
  stores.ecritures = [];
  stores.tiers = [{ id: 7, type: 'client', nom: 'ACME', delai_paiement_jours: 45, iban: 'FR7630006000011234567890189', bic: 'AGRIFRPP' }];
  stores.catalogue = [{ id: 5, type: 'marchandise', nom: 'Widget', stock_qty: 10, stock_alerte: 2 }];
  stores.doc_commerciaux = [];
});

describe('calculerTotaux (V-FACT-1)', () => {
  it('calcule HT/TVA/TTC avec remise par ligne', () => {
    const t = calculerTotaux([
      { qty: 2, prix_ht: 100, tva_taux: 20, remise: 10 },
      { qty: 1, prix_ht: 50, tva_taux: 5.5, remise: 0 },
    ]);
    // ligne 1 : 2*100*0.9 = 180 HT, TVA 36 ; ligne 2 : 50 HT, TVA 2.75
    expect(t.ht).toBe(230);
    expect(t.tva).toBe(38.75);
    expect(t.ttc).toBe(268.75);
  });
});

describe('numérotation et échéance', () => {
  it('numeroSuivant incrémente la séquence annuelle', () => {
    const docs = [{ numero: 'FA-2026-0007' }, { numero: 'FA-2025-0099' }, { numero: 'DEV-2026-0001' }];
    expect(numeroSuivant('FA', docs)).toBe('FA-2026-0008');
  });
  it('echeanceDepuisTiers ajoute le délai du tiers (V-TIER-2)', () => {
    expect(echeanceDepuisTiers('2026-01-31', { delai_paiement_jours: 45 })).toBe('2026-03-17');
    expect(echeanceDepuisTiers('2026-01-01', null)).toBe('2026-01-31'); // défaut 30 j
  });
});

describe('création de document', () => {
  it('crée une facture out avec totaux et échéance du tiers', async () => {
    const r = await creerDocument({
      type: 'facture', sens: 'out', tiers_id: 7, date: '2026-02-10',
      lignes: [{ description: 'Prestation', qty: 1, prix_ht: 1000, tva_taux: 20, remise: 0 }],
    });
    expect(r.doc.numero).toBe('FA-2026-0001');
    expect(r.doc.echeance).toBe('2026-03-27');
    expect(r.doc.totaux.ttc).toBe(1200);
    expect(r.doc.statut).toBe('brouillon');
  });
  it('rejette une facture sans tiers et une date invalide', async () => {
    expect((await creerDocument({ type: 'facture', sens: 'out', date: '2026-01-01' })).error).toMatch(/tiers/);
    expect((await creerDocument({ type: 'facture', sens: 'out', tiers_id: 7, date: '10/02/2026' })).error).toMatch(/date/);
  });
});

describe('EF-62 conversion devis -> facture (V-CNV-1/2/3)', () => {
  it('convertit un devis en facture brouillon liée, sans écriture', async () => {
    const d = await creerDocument({ type: 'devis', sens: 'out', tiers_id: 7, date: '2026-02-01', lignes: [{ description: 'X', qty: 1, prix_ht: 500, tva_taux: 20 }] });
    const r = await convertirDevisEnFacture(d.doc.id);
    expect(r.facture.type).toBe('facture');
    expect(r.facture.sens).toBe('out');
    expect(r.facture.statut).toBe('brouillon');
    expect(r.facture.devis_id).toBe(d.doc.id);
    expect(r.facture.lignes).toHaveLength(1);
    expect(r.devis.statut).toBe('converti');
    expect(stores.ecritures).toHaveLength(0); // V-CNV-2 : aucune écriture à la conversion
    // V-CNV-3 : double conversion refusée
    expect((await convertirDevisEnFacture(d.doc.id)).error).toMatch(/déjà converti/);
  });
});

describe('EF-54 validation facture out (écritures + stock)', () => {
  it('génère 411/707/4457 et décrémente le stock marchandise (V-CAT-3)', async () => {
    const r = await creerDocument({
      type: 'facture', sens: 'out', tiers_id: 7, date: '2026-02-10',
      lignes: [{ catalogue_id: 5, description: 'Widget', qty: 3, prix_ht: 100, tva_taux: 20, remise: 0 }],
    });
    const v = await validerFactureOut(r.doc.id);
    expect(v.doc.statut).toBe('envoye');
    const e = stores.ecritures;
    const c411 = e.find((x) => x.compte_id === 1);
    const c707 = e.find((x) => x.compte_id === 2);
    const c4457 = e.find((x) => x.compte_id === 3);
    expect(c411.debit).toBe(360); // TTC
    expect(c707.credit).toBe(300); // HT
    expect(c4457.credit).toBe(60); // TVA
    expect(stores.catalogue[0].stock_qty).toBe(7); // 10 - 3
    // une seconde validation est refusée
    expect((await validerFactureOut(r.doc.id)).error).toMatch(/déjà/);
  });
});

describe('EF-56 paiement facture in (V-PAY-1/2)', () => {
  it('génère un pain.001 valide avec l\'IBAN du tiers', async () => {
    const doc = { numero: 'FRI-2026-0001', totaux: { ttc: 120 } };
    const p = genererPain001({ facture: doc, tiers: stores.tiers[0], reference: 'R1' });
    expect(p.montant).toBe(120);
    expect(p.xml).toContain('FR7630006000011234567890189');
    expect(p.xml).toContain('pain.001');
    expect(genererPain001({ facture: doc, tiers: { iban: 'invalide' } }).error).toMatch(/IBAN/);
  });
  it('enregistre le paiement : statut paye + écritures 401/512 + stock réincrémenté', async () => {
    const r = await creerDocument({
      type: 'facture', sens: 'in', tiers_id: 7, date: '2026-02-10',
      lignes: [{ catalogue_id: 5, description: 'Widget', qty: 4, prix_ht: 50, tva_taux: 20, remise: 0 }],
    });
    const p = await enregistrerPaiementIn(r.doc.id, { date: '2026-02-15', montant: 240 });
    expect(p.doc.statut).toBe('paye');
    const c401 = stores.ecritures.find((x) => x.compte_id === 4);
    const c512 = stores.ecritures.find((x) => x.compte_id === 5);
    expect(c401.debit).toBe(240);
    expect(c512.credit).toBe(240);
    expect(stores.catalogue[0].stock_qty).toBe(14); // 10 + 4 (réception)
  });
});

describe('relances (V-FACT-3)', () => {
  it('statut en_retard après échéance et relances J+7/J+15 dues', () => {
    const doc = { type: 'facture', sens: 'out', statut: 'envoye', echeance: '2026-02-01', relances: [] };
    expect(statutRelance(doc, '2026-02-10')).toBe('en_retard');
    expect(statutRelance(doc, '2026-01-31')).toBe('envoye');
    const dues = relancesDues(doc, '2026-02-20');
    expect(dues.map((d) => d.delai)).toEqual([7, 15]);
  });
});

describe('suppression (brouillons seuls)', () => {
  it('refuse de supprimer un document non brouillon', async () => {
    const r = await creerDocument({ type: 'devis', sens: 'out', tiers_id: 7, date: '2026-02-01', lignes: [] });
    await convertirDevisEnFacture(r.doc.id);
    expect((await supprimerDocument(r.doc.id)).error).toMatch(/brouillon/);
  });
});
