import { describe, it, expect } from 'vitest';

const { comptesPcg, exerciceParDefaut } = await import('../../../app/static/js/pcg.js');

describe('pcg.js — plan comptable par défaut (EF-48)', () => {
  it('contient les comptes usuels des classes 1 à 7', () => {
    const numeros = comptesPcg('').map((c) => c.numero);
    for (const attendu of ['101000', '401000', '411000', '44571', '512000', '530000', '607000', '707000']) {
      expect(numeros).toContain(attendu);
    }
    for (const c of comptesPcg('')) expect(c.libelle).toBeTruthy();
  });

  it('ajoute les comptes IS uniquement pour un régime à l\'IS', () => {
    const base = comptesPcg('').map((c) => c.numero);
    const is = comptesPcg('SAS_IS').map((c) => c.numero);
    expect(base).not.toContain('695000');
    expect(is).toContain('695000');
    expect(is).toContain('444000');
    expect(is.length).toBe(base.length + 2);
    // SCI à l'IR : pas de compte d'IS
    expect(comptesPcg('SCI_IR').map((c) => c.numero)).not.toContain('695000');
  });

  it('exercice par défaut = année civile en cours', () => {
    expect(exerciceParDefaut(new Date('2026-12-17'))).toEqual({
      date_debut: '2026-01-01', date_fin: '2026-12-31',
    });
  });
});
