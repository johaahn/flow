import { describe, it, expect } from 'vitest';

const { periodeDeDate, periodeTrimestreOf, moisDePeriode, periodeContient, calculerCreditReporte, calculerCa3, ca3Xml } = await import('../../../app/static/js/ca3.js');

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

const { annexeXml, documentTexte } = await import('../../../app/static/js/documents.js');

describe('documents.js — annexe comptable', () => {
  it('génère une annexe XML avec identité, exercice, méthodes et faits marquants', () => {
    const xml = annexeXml(
      [{ id: 1, date: '2026-03-01', compte_id: 1, credit: 100, debit: 0, libelle: 'Vente' }],
      [{ id: 1, numero: '707000' }],
      { siren: '123456789', societe: 'Ma Société', exercice: { date_debut: '2026-01-01', date_fin: '2026-12-31' }, notes: 'Cession d\'un immeuble' },
    );
    expect(xml).toContain('<annexe siren="123456789" societe="Ma Société">');
    expect(xml).toContain('date_debut="2026-01-01"');
    expect(xml).toContain("<fait>Cession d'un immeuble</fait>");
    expect(xml).toContain('nb_ecritures="1"');
  });

  it('documentTexte produit les lignes PDF de l\'annexe', () => {
    const lignes = documentTexte('annexe', [], [], [], { societe: 'Ma Société', exercice: { date_debut: '2026-01-01', date_fin: '2026-12-31' }, notes: '' });
    expect(lignes.join('\n')).toContain('ANNEXE');
    expect(lignes.join('\n')).toContain('Aucun fait marquant déclaré.');
  });
});

describe('periodes TVA (v2.97)', () => {
  it('periodeTrimestreOf', () => {
    expect(periodeTrimestreOf('2026-01-15')).toBe('2026-T1');
    expect(periodeTrimestreOf('2026-04-01')).toBe('2026-T2');
    expect(periodeTrimestreOf('2026-12-31')).toBe('2026-T4');
  });
  it('moisDePeriode mensuel vs trimestriel', () => {
    expect(moisDePeriode('2026-03')).toEqual(['2026-03']);
    expect(moisDePeriode('2026-T2')).toEqual(['2026-04', '2026-05', '2026-06']);
    expect(moisDePeriode('2026-T4')).toEqual(['2026-10', '2026-11', '2026-12']);
  });
  it('periodeContient', () => {
    expect(periodeContient('2026-T1', '2026-02-10')).toBe(true);
    expect(periodeContient('2026-T1', '2026-04-10')).toBe(false);
    expect(periodeContient('2026-05', '2026-05-31')).toBe(true);
  });
});

describe('credit reporte TVA (v2.97)', () => {
  const comptes = [{ id: 1, numero: '445711' }, { id: 2, numero: '445661' }];
  const ecritures = [
    { date: '2026-01-10', compte_id: 1, debit: 0, credit: 1000 },
    { date: '2026-01-12', compte_id: 2, debit: 1300, credit: 0 },
    { date: '2026-04-05', compte_id: 1, debit: 0, credit: 500 },
    { date: '2026-04-06', compte_id: 2, debit: 900, credit: 0 },
  ];
  it('calcule la CA3 trimestrielle sur 3 mois', () => {
    const r = calculerCa3(ecritures, comptes, '2026-T2', 0);
    expect(r.tva_collectee).toBe(500);
    expect(r.tva_deductible).toBe(900);
    expect(r.credit_a_reporter).toBe(400);
  });
  it('reprend le crédit déclaré de la période antérieure', () => {
    const decls = [
      { id: '2026-T1', credit_a_reporter: 300 },
      { id: '2026-01', credit_a_reporter: 50 },
    ];
    expect(calculerCreditReporte(decls, '2026-T2')).toBe(300); // dernière période < T2 au format comparable
    const r = calculerCa3(ecritures, comptes, '2026-T2', calculerCreditReporte(decls, '2026-T2'));
    expect(r.credit_reporte).toBe(300);
    expect(r.credit_a_reporter).toBe(700);
  });
});
