import { describe, it, expect } from 'vitest';

const { calculerRecouvrement, lettreRelanceTexte } = await import('../../../app/static/js/recouvrement.js');

const comptes = [
  { id: 1, numero: '411001', libelle: 'Client Dupont' },
  { id: 2, numero: '411002', libelle: 'Client Martin' },
  { id: 3, numero: '707000', libelle: 'Ventes' },
];
const tiers = [
  { id: 10, type: 'client', nom: 'Dupont SARL', compte_aux: '411001' },
  { id: 11, type: 'client', nom: 'Martin SAS', compte_aux: '411002' },
];

const ecritures = [
  { date: '2026-01-10', compte_id: 1, tiers_id: 10, debit: 1000, credit: 0 },  // échéance 2026-02-09
  { date: '2026-12-01', compte_id: 2, tiers_id: 11, debit: 500, credit: 0 },   // échéance 2026-12-31
  { date: '2026-12-05', compte_id: 3, credit: 1500, debit: 0 },               // vente, pas 411
];

describe('recouvrement.js — échéancier clients', () => {
  it('calcule soldes, échéances et retards au 2026-12-17 (délai 30 j)', () => {
    const r = calculerRecouvrement(ecritures, comptes, tiers, { delaiJours: 30, dateRef: new Date('2026-12-17') });
    expect(r.total_du).toBe(1500);
    expect(r.nb_en_retard).toBe(1);
    const dupont = r.rows.find((x) => x.compte === '411001');
    expect(dupont.tiers).toBe('Dupont SARL');
    expect(dupont.echeance).toBe('2026-02-09');
    expect(dupont.en_retard).toBe(true);
    const martin = r.rows.find((x) => x.compte === '411002');
    expect(martin.en_retard).toBe(false);
  });

  it('génère une lettre de relance avec le montant dû', () => {
    const r = calculerRecouvrement(ecritures, comptes, tiers, { delaiJours: 30, dateRef: new Date('2026-12-17') });
    const row = r.rows.find((x) => x.en_retard);
    const texte = lettreRelanceTexte(row, { societe: 'Ma Société', dateRef: '2026-12-17' }).join('\n');
    expect(texte).toContain('Dupont SARL');
    expect(texte).toContain('1000,00 €');
    expect(texte).toContain('2026-02-09');
  });
});
