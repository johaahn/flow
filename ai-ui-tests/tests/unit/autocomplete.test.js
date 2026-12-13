import { describe, it, expect } from 'vitest';
import {
  normalizeText,
  matchSuggestions,
  rankSuggestions,
} from '../../../app/static/js/autocomplete.js';

const journaux = [
  { code: 'VTE', libelle: 'Ventes' },
  { code: 'ACH', libelle: 'Achats' },
  { code: 'BQ', libelle: 'Banque' },
];
const getText = (j) => `${j.code} — ${j.libelle}`;

describe('normalizeText', () => {
  it('ignore casse et accents', () => {
    expect(normalizeText('Chèque Émis')).toBe('cheque emis');
  });
});

describe('matchSuggestions (EF-5)', () => {
  it('préfixe en premier, puis sous-chaîne', () => {
    const r = matchSuggestions('ven', journaux, getText);
    expect(r[0].code).toBe('VTE');
    const r2 = matchSuggestions('ban', journaux, getText);
    expect(r2.map((j) => j.code)).toContain('BQ');
  });

  it('trouve par numéro ou libellé (compte)', () => {
    const comptes = [
      { numero: '512', libelle: 'Banque' },
      { numero: '707', libelle: 'Ventes' },
    ];
    const getC = (c) => `${c.numero} — ${c.libelle}`;
    expect(matchSuggestions('512', comptes, getC)[0].numero).toBe('512');
    expect(matchSuggestions('banque', comptes, getC)[0].numero).toBe('512');
  });

  it('requête vide renvoie tout', () => {
    expect(matchSuggestions('', journaux, getText)).toHaveLength(3);
  });

  it('accepte les accents dans la requête', () => {
    const ecritures = [{ libelle: 'Chèque émis à Dupont' }];
    const r = matchSuggestions('cheq', ecritures, (e) => e.libelle);
    expect(r).toHaveLength(1);
  });
});

describe('rankSuggestions (EF-5)', () => {
  it('trie par pertinence (préfixe avant sous-chaîne) puis fréquence récente', () => {
    const items = [
      { v: 'VTE ventes' },
      { v: 'Ventes diverses' },
      { v: 'Achats' },
    ];
    const getT = (x) => x.v;
    // 'ven' est préfixe de « Ventes diverses » et sous-chaîne de « VTE ventes »
    const r = rankSuggestions('ven', items, getT, ['VTE ventes']);
    expect(r[0].v).toBe('Ventes diverses'); // préfixe d'abord, malgré la fréquence
    expect(r[1].v).toBe('VTE ventes'); // sous-chaîne ensuite
  });
});
