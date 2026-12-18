import { describe, it, expect } from 'vitest';

const { balanceParCompte, evalSource, fillCases, balanceParTiers, das2Beneficiaires, applyOverrides, compareSnapshots } = await import('../../../app/static/js/liasse-map.js');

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

describe('balance par tiers (DAS2, répartitions)', () => {
  const tiers = [
    { id: 10, type: 'fournisseur', nom: 'Architecte Martin', compte_aux: '421' },
    { id: 11, type: 'client', nom: 'Client Dupont', compte_aux: '411' },
  ];
  const ecs = [
    { compte_id: 9, tiers_id: 10, debit: 1200, credit: 0 },   // honoraires (421)
    { compte_id: 9, tiers_id: 10, debit: 0, credit: 500 },    // paiement partiel
    { compte_id: 8, tiers_id: 11, debit: 3000, credit: 0 },  // vente (411)
  ];
  const comptesT = comptes.concat([{ id: 8, numero: '411000' }, { id: 9, numero: '421000' }]);

  it('calcule le solde par tiers depuis les écritures', () => {
    const bal = balanceParTiers(ecs, tiers, comptesT);
    const martin = bal.find((b) => b.tiers.id === 10);
    const dupont = bal.find((b) => b.tiers.id === 11);
    expect(martin.solde).toBe(700);   // 1200 - 500 (solde débit 421)
    expect(dupont.solde).toBe(3000);  // solde débit 411
  });

  it('produit le détail DAS2 par bénéficiaire', () => {
    const das2 = das2Beneficiaires(ecs, tiers, comptesT);
    expect(das2).toContainEqual({ tiers_id: 10, nom: 'Architecte Martin', montant: 700 });
    expect(das2).toContainEqual({ tiers_id: 11, nom: 'Client Dupont', montant: 3000 });
  });
});

describe('cases non liées à des soldes', () => {
  it('les cases source type=manuel restent vides', () => {
    const spec = { cases: [
      { code: '08', source: { comptes: '4457*', sens: 'credit' } },
      { code: 'XX', source: { type: 'manuel' } },   // case à cocher / texte / identité
      { code: 'YY' },                                  // pas de source du tout
    ] };
    expect(fillCases(spec, ecritures, comptes)).toEqual({ '08': '2000' });
  });
});

describe('fillCases — total et identite', () => {
  it('calcule les totaux (somme de cases) et lit l\'identité du profil', () => {
    const spec = { cases: [
      { code: '08', source: { comptes: '4457*', sens: 'credit' } },
      { code: '20', source: { comptes: '4456*', sens: 'debit' } },
      { code: '16', source: { type: 'total', cases: ['08'] } },          // total TVA brute
      { code: 'ID', source: { type: 'identite', champ: 'societe' } },      // dénomination
      { code: 'ZZ', source: { type: 'manuel' } },
    ] };
    const out = fillCases(spec, ecritures, comptes, { societe: 'Ma Société SARL' });
    expect(out).toEqual({ '08': '2000', '20': '500', '16': '2000', 'ID': 'Ma Société SARL' });
  });
});

describe('source type=resultat', () => {
  it('résultat fiscal = classe 7 credit-debit - classe 6 debit-credit', () => {
    const spec = { cases: [{ code: 'RESULTAT', source: { type: 'resultat' } }] };
    // ecritures fixtures : 707000 credit 10000 (produit), 606400 debit 3000 (charge)
    expect(fillCases(spec, ecritures, comptes)).toEqual({ RESULTAT: '7000' });
  });
});

describe('applyOverrides (v2.93 — mode avancé)', () => {
  it('fusionne les saisies manuelles et journalise les surcharges', () => {
    const filled = { AA: '100', AB: '200', AC: '' };
    const saisies = { cases: { AA: '150', AC: '42' }, date: '2026-12-18T00:00:00Z' };
    const { cases, surcharges } = applyOverrides(filled, saisies);
    expect(cases.AA).toBe('150');
    expect(cases.AB).toBe('200'); // inchangée
    expect(cases.AC).toBe('42');
    expect(surcharges).toEqual([
      { code: 'AA', auto: '100', saisie: '150', date: '2026-12-18T00:00:00Z' },
      { code: 'AC', auto: '', saisie: '42', date: '2026-12-18T00:00:00Z' },
    ]);
  });
  it('aucune surcharge si la saisie égale la valeur auto', () => {
    const { cases, surcharges } = applyOverrides({ AA: '100' }, { cases: { AA: '100' } });
    expect(cases.AA).toBe('100');
    expect(surcharges).toEqual([]);
  });
});

describe('compareSnapshots (v2.94 — comparatif N/N-1)', () => {
  it('calcule delta et pourcentage par case', () => {
    const cmp = compareSnapshots({ AA: '150', AB: '200' }, { AA: '100', AB: '250' });
    expect(cmp.AA).toEqual({ n: 150, n1: 100, delta: 50, pct: 50 });
    expect(cmp.AB).toEqual({ n: 200, n1: 250, delta: -50, pct: -20 });
  });
  it('pct null quand N-1 est nul', () => {
    const cmp = compareSnapshots({ AA: '10' }, { AA: '0' });
    expect(cmp.AA.pct).toBeNull();
    expect(cmp.AA.delta).toBe(10);
  });
});
