import { describe, it, expect } from 'vitest';

const { rapprocher } = await import('../../../app/static/js/rapprochement.js');

const comptes = [
  { id: 1, numero: '512000', libelle: 'Banque' },
  { id: 2, numero: '707000', libelle: 'Ventes' },
];

describe('rapprochement.js — rapprochement bancaire', () => {
  it('rapproche ligne de relevé et écriture 512 par montant + date proche', () => {
    const lignes = [
      { id: 1, date: '2026-03-10', libelle: 'VIR CLIENT X', montant: -250, statut: 'valide' },
      { id: 2, date: '2026-03-20', libelle: 'PRELEVEMENT Y', montant: -80, statut: 'valide' },
    ];
    const ecritures = [
      { id: 11, date: '2026-03-12', compte_id: 1, libelle: 'Virement client X', debit: 0, credit: 250 },
      { id: 12, date: '2026-03-01', compte_id: 2, libelle: 'Vente', debit: 0, credit: 1000 },
    ];
    const r = rapprocher(lignes, ecritures, comptes, { toleranceJours: 3 });
    expect(r.rapprochees.length).toBe(1);
    expect(r.rapprochees[0].ligne.id).toBe(1);
    expect(r.rapprochees[0].ecriture.id).toBe(11);
    expect(r.lignes_non_rapprochees.map((l) => l.id)).toEqual([2]);
    expect(r.ecritures_non_rapprochees).toEqual([]); // le compte 707 nest pas un candidat 512
  });

  it('ne rapproche pas au-delà de la tolérance de jours', () => {
    const lignes = [{ id: 1, date: '2026-03-10', libelle: 'X', montant: 100, statut: 'valide' }];
    const ecritures = [{ id: 11, date: '2026-03-20', compte_id: 1, libelle: 'X', debit: 100, credit: 0 }];
    const r = rapprocher(lignes, ecritures, comptes, { toleranceJours: 3 });
    expect(r.rapprochees.length).toBe(0);
    expect(r.lignes_non_rapprochees.length).toBe(1);
    expect(r.ecritures_non_rapprochees.map((e) => e.id)).toEqual([11]);
  });
});
