import { describe, it, expect } from 'vitest';

const { calculerCa3, ca3Xml, periodeDeDate } = await import('../../../app/static/js/ca3.js');

const comptes = [
  { id: 1, numero: '707000', libelle: 'Ventes' },
  { id: 2, numero: '44571', libelle: 'TVA collectée' },
  { id: 3, numero: '44566', libelle: 'TVA déductible' },
  { id: 4, numero: '606000', libelle: 'Fournitures' },
];

const ecritures = [
  { id: 1, date: '2026-03-10', compte_id: 2, credit: 200, debit: 0 },   // TVA collectée 200
  { id: 2, date: '2026-03-12', compte_id: 3, debit: 50, credit: 0 },     // TVA déductible 50
  { id: 3, date: '2026-04-02', compte_id: 2, credit: 999, debit: 0 },   // hors période
];

describe('ca3.js — déclaration TVA 3310-CA3', () => {
  it('calcule la CA3 d\'un mois : collectée - déductible = à payer', () => {
    const r = calculerCa3(ecritures, comptes, '2026-03');
    expect(r.periode).toBe('2026-03');
    expect(r.tva_collectee).toBe(200);
    expect(r.tva_deductible).toBe(50);
    expect(r.tva_a_payer).toBe(150);
    expect(r.credit_a_reporter).toBe(0);
  });

  it('crédit de TVA quand la déductible dépasse la collectée, avec crédit reporté', () => {
    const r = calculerCa3(ecritures, comptes, '2026-04', 10);
    expect(r.tva_collectee).toBe(999); // seule écriture d'avril
    const r2 = calculerCa3([], comptes, '2026-03', 300);
    expect(r2.tva_nette).toBe(-300);
    expect(r2.tva_a_payer).toBe(0);
    expect(r2.credit_a_reporter).toBe(300);
  });

  it('génère un XML 3310-CA3 avec les cases et l\'identité', () => {
    const ca3 = calculerCa3(ecritures, comptes, '2026-03');
    const xml = ca3Xml(ca3, { siren: '123456789', societe: 'Ma Société' });
    expect(xml).toContain('numero="3310-CA3"');
    expect(xml).toContain('periode="2026-03"');
    expect(xml).toContain('siren="123456789"');
    expect(xml).toContain('code="23" libelle="TVA à payer" montant="150.00"');
    expect(xml).toContain('code="08" libelle="TVA collectée brute" montant="200.00"');
  });

  it('periodeDeDate extrait YYYY-MM', () => {
    expect(periodeDeDate('2026-12-31')).toBe('2026-12');
  });
});
