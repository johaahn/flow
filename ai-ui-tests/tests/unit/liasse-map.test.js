import { describe, it, expect } from 'vitest';

const { balanceParCompte, evalSource, fillCases } = await import('../../../app/static/js/liasse-map.js');

const comptes = [
  { id: 1, numero: '445710', libelle: 'TVA collectée 20%' },
  { id: 2, numero: '445660', libelle: 'TVA déductible 20%' },
  { id: 3, numero: '707000', libelle: 'Ventes' },
  { id: 4, numero: '606400', libelle: 'Achats' },
];

const ecritures = [
  { compte_id: 1, debit: 0, credit: 2000 },
  { compte_id: 2, debit: 500, credit: 0 },
  { compte_id: 3, debit: 0, credit: 10000 },
  { compte_id: 4, debit: 3000, credit: 0 },
];

describe('liasse-map.js — écritures → balance → cases', () => {
  it('calcule la balance par compte', () => {
    const bal = balanceParCompte(ecritures, comptes);
    expect(bal.get('445710')).toEqual({ debit: 0, credit: 2000 });
    expect(bal.get('707000').credit).toBe(10000);
  });

  it('évalue une règle source (crédit 4457* → ligne 08 CA3)', () => {
    const bal = balanceParCompte(ecritures, comptes);
    expect(evalSource({ comptes: '4457*', sens: 'credit' }, bal)).toBe(2000);
    expect(evalSource({ comptes: ['70*'], op: 'credit-debit' }, bal)).toBe(10000);
    expect(evalSource({ comptes: ['60*'], op: 'debit-credit' }, bal)).toBe(3000); // solde débit positif
  });

  it('remplit les cases d\'une spec depuis les écritures', () => {
    const spec = { cases: [
      { code: '08', label: 'TVA collectée', source: { comptes: '4457*', sens: 'credit' } },
      { code: '20', label: 'TVA déductible', source: { comptes: '4456*', sens: 'debit' } },
      { code: 'FJ', label: 'CA net', source: { comptes: ['70*'], op: 'credit-debit' } },
    ] };
    expect(fillCases(spec, ecritures, comptes)).toEqual({ '08': '2000', '20': '500', 'FJ': '10000' });
  });
});
