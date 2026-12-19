// Tests unitaires MVP client — dashboard trésorerie (EF-59, V-DASH-1/2).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import { agregatsMois, soldeBancaire, previsionnel, chargesRecurrentes } from '../../../app/static/js/dashboard.js';

const comptes = [
  { id: 1, numero: '707000' }, { id: 2, numero: '607000' },
  { id: 3, numero: '445700' }, { id: 4, numero: '445600' }, { id: 5, numero: '512000' },
];

const ecritures = [
  { id: 1, etat: 'valide', date: '2026-03-10', compte_id: 1, debit: 0, credit: 1200 }, // CA
  { id: 2, etat: 'valide', date: '2026-03-11', compte_id: 2, debit: 400, credit: 0 },   // charge
  { id: 3, etat: 'valide', date: '2026-03-12', compte_id: 3, debit: 0, credit: 200 },   // TVA collectée
  { id: 4, etat: 'valide', date: '2026-03-12', compte_id: 4, debit: 50, credit: 0 },   // TVA déductible
  { id: 5, etat: 'valide', date: '2026-03-13', compte_id: 5, debit: 5000, credit: 0 },  // solde banque
  { id: 6, etat: 'brouillon', date: '2026-03-13', compte_id: 2, debit: 999, credit: 0 }, // ignorée
];

describe('EF-59 dashboard (V-DASH-1)', () => {
  it('agrégats du mois : CA, charges, TVA due', () => {
    const a = agregatsMois(ecritures, comptes, '2026-03');
    expect(a.ca).toBe(1200);
    expect(a.charges).toBe(400);
    expect(a.tva_due).toBe(150); // 200 - 50
  });
  it('solde bancaire depuis les écritures 512 ou les soldes Powens', () => {
    expect(soldeBancaire(ecritures, comptes)).toBe(5000);
    expect(soldeBancaire([], comptes, [{ solde: 123.45 }, { solde: 100 }])).toBe(223.45);
  });
  it('charges récurrentes = moyenne des 3 derniers mois', () => {
    const e = [
      { etat: 'valide', date: '2026-02-05', compte_id: 2, debit: 300, credit: 0 },
      { etat: 'valide', date: '2026-01-05', compte_id: 2, debit: 600, credit: 0 },
      { etat: 'valide', date: '2025-12-05', compte_id: 2, debit: 300, credit: 0 },
    ];
    expect(chargesRecurrentes(e, comptes, '2026-03')).toBe(400);
  });
});

describe('EF-59 prévisionnel 30/60/90 j (V-DASH-2)', () => {
  it('intègre les encaissements à échéance, charges récurrentes et TVA due', () => {
    const docs = [
      { type: 'facture', sens: 'out', statut: 'envoye', echeance: '2026-03-20', totaux: { ttc: 600 } },
      { type: 'facture', sens: 'out', statut: 'en_retard', echeance: '2026-04-25', totaux: { ttc: 1200 } },
      { type: 'facture', sens: 'out', statut: 'paye', echeance: '2026-03-25', totaux: { ttc: 999 } }, // exclue
    ];
    const r = previsionnel(docs, 5000, 400, 150, '2026-03-15');
    expect(r.a_encaisser).toBe(1800);
    expect(r.prevision[30]).toBe(5000 + 600 - 400 - 150); // échéance 03-20 dans 30 j
    expect(r.prevision[60]).toBe(5000 + 1800 - 800 - 150); // les deux échéances dans 60 j
    expect(r.prevision[90]).toBe(5000 + 1800 - 1200 - 150);
  });
});
