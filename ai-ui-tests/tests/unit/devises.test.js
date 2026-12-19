import { describe, it, expect } from 'vitest';

import {
  TAUX_API, TAUX_API_ALLOWLIST, assertUrlCoursAutorisee, tauxEnLigne, convertirEnEUR, appliquerDeviseLignes,
  calculerEcartsCloture, calculerEcartReglement,
} from '../../../app/static/js/devises.js';

// fetch bouchonné : renvoie un cours USD pour 1 EUR selon la date demandée
function fakeTaux(ratesByDate) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const m = url.match(/api\.frankfurter\.app\/(\d{4}-\d{2}-\d{2})/);
    const rate = m && ratesByDate[m[1]];
    if (!rate) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => ({ base: 'EUR', date: m[1], rates: { USD: rate } }) };
  };
  f.calls = calls;
  return f;
}

const COMPTES = [
  { id: 1, numero: '401', libelle: 'Fournisseurs' },
  { id: 2, numero: '411', libelle: 'Clients' },
  { id: 3, numero: '476', libelle: 'Différence de conversion — actif' },
  { id: 4, numero: '477', libelle: 'Différence de conversion — passif' },
  { id: 5, numero: '666', libelle: 'Pertes de change' },
  { id: 6, numero: '767', libelle: 'Gains de change' },
];
const JOURNAUX = [{ id: 9, code: 'OD', libelle: 'Opérations diverses' }];

describe('EF-41 devises', () => {
  it('allowlist cross-domain : seuls les hôtes de cours autorisés sont tolérés', () => {
    expect(assertUrlCoursAutorisee('https://api.frankfurter.app/2025-06-16?base=EUR')).toContain('frankfurter');
    expect(assertUrlCoursAutorisee('https://data-api.ecb.europa.eu/service/data/EXR')).toContain('ecb');
    expect(() => assertUrlCoursAutorisee('https://evil.example.com/steal')).toThrow(/non autorisé/);
    expect(TAUX_API_ALLOWLIST.has('api.frankfurter.app')).toBe(true);
  });

  it('tauxEnLigne : EUR = 1 sans appel ; USD = 1/rate BCE', async () => {
    expect(await tauxEnLigne('EUR', '2025-06-16', async () => { throw new Error('non appelé'); })).toBe(1);
    const f = fakeTaux({ '2025-06-16': 1.1574 });
    const t = await tauxEnLigne('USD', '2025-06-16', f);
    expect(t).toBeCloseTo(1 / 1.1574, 10);
    expect(f.calls[0]).toContain(`${TAUX_API}/2025-06-16`);
    await expect(tauxEnLigne('USD', '2025-06-17', f)).rejects.toThrow(/indisponible/);
  });

  it('convertirEnEUR', () => {
    expect(convertirEnEUR(1000, 'EUR', 1)).toBe(1000);
    expect(convertirEnEUR(1000, 'USD', 0.864)).toBeCloseTo(864);
  });

  it('appliquerDeviseLignes : facture USD convertie au taux BCE de la date de facture', async () => {
    const f = fakeTaux({ '2025-03-10': 1.1574 }); // 1 USD = 0,8640 EUR
    const lignes = [{ montant: 1000 }, { montant: -200 }];
    const out = await appliquerDeviseLignes(lignes, { currency_code: 'USD', issue_date: '2025-03-10' }, f);
    expect(out[0].devise).toBe('USD');
    expect(out[0].montant_devise).toBe(1000);
    const t = 1 / 1.1574;
    expect(out[0].taux_change).toBeCloseTo(t, 10);
    expect(out[0].montant).toBeCloseTo(1000 * t, 6);
    expect(out[1].montant).toBeCloseTo(-200 * t, 6);
    expect(out[0].taux_manquant).toBe(false);
  });

  it('appliquerDeviseLignes : EUR = aucun changement ; hors ligne = taux_manquant', async () => {
    const eur = await appliquerDeviseLignes([{ montant: 50 }], { currency_code: 'EUR' }, async () => { throw new Error('non appelé'); });
    expect(eur[0].devise).toBe('EUR');
    expect(eur[0].montant).toBe(50);
    expect(eur[0].taux_change).toBeNull();
    const ko = await appliquerDeviseLignes([{ montant: 50 }], { currency_code: 'USD', issue_date: '2025-03-10' }, async () => { throw new Error('offline'); });
    expect(ko[0].taux_change).toBeNull();
    expect(ko[0].taux_manquant).toBe(true);
    expect(ko[0].montant_devise).toBe(50); // montant d'origine conservé
  });

  it('calculerEcartsCloture : dette fournisseur USD, cours en baisse -> gain latent 477 en brouillon', async () => {
    // facture 1 000 USD à taux 0,8640 -> dette 401 de 864,00 EUR (crédit), montant_devise signé -1000
    const ecritures = [
      { id: 1, compte_id: 1, debit: 0, credit: 864, etat: 'valide', devise: 'USD', montant_devise: -1000, taux_change: 0.864 },
    ];
    // clôture 2025-12-31 : 1 EUR = 1,25 USD -> 1 USD = 0,80 EUR (cours en baisse)
    const f = fakeTaux({ '2025-12-31': 1.25 });
    const { ecarts, ecritures: out } = await calculerEcartsCloture({
      dateCloture: '2025-12-31', ecritures, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    expect(ecarts).toHaveLength(1);
    expect(ecarts[0].gain).toBe(true);
    expect(ecarts[0].ecart).toBeCloseTo(64, 2); // -1000 * (0,80 - 0,864)
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.etat === 'brouillon' && e.journal_id === 9)).toBe(true);
    const c477 = out.find((e) => e.compte_id === 4);
    const c401 = out.find((e) => e.compte_id === 1);
    expect(c477.credit).toBeCloseTo(64, 2);
    expect(c401.debit).toBeCloseTo(64, 2);
    expect(c477.devise).toBe('USD');
    expect(c477.taux_change).toBeCloseTo(0.8, 10);
  });

  it('calculerEcartsCloture : créance client USD, cours en hausse -> gain latent 477', async () => {
    const ecritures = [
      { id: 1, compte_id: 2, debit: 864, credit: 0, etat: 'valide', devise: 'USD', montant_devise: 1000, taux_change: 0.864 },
    ];
    const f = fakeTaux({ '2025-12-31': 1.0 }); // 1 USD = 1,00 EUR (hausse -> la créance vaut plus)
    const { ecarts, ecritures: out } = await calculerEcartsCloture({
      dateCloture: '2025-12-31', ecritures, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    expect(ecarts[0].gain).toBe(true);
    expect(ecarts[0].ecart).toBeCloseTo(136, 6); // 1000 * (1,00 - 0,864)
    const c477 = out.find((e) => e.compte_id === 4);
    const c411 = out.find((e) => e.compte_id === 2);
    expect(c477.credit).toBeCloseTo(136, 6);
    expect(c411.debit).toBeCloseTo(136, 6);
  });

  it('calculerEcartsCloture : solde nul ou EUR -> aucun écart', async () => {
    const f = fakeTaux({});
    const ecritures = [
      { id: 1, compte_id: 1, debit: 100, credit: 100, etat: 'valide', devise: 'USD', montant_devise: 0 },
      { id: 2, compte_id: 1, debit: 50, credit: 0, etat: 'valide' }, // EUR : ignoré
    ];
    const { ecarts, ecritures: out } = await calculerEcartsCloture({
      dateCloture: '2025-12-31', ecritures, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    expect(ecarts).toHaveLength(0);
    expect(out).toHaveLength(0);
  });

  it('calculerEcartReglement : créance USD réglée cours en hausse -> gain 767 brouillon', async () => {
    const f = fakeTaux({ '2025-09-15': 1.1111 }); // 1 USD = 0,90 EUR
    const r = await calculerEcartReglement({
      soldeDevise: 1000, devise: 'USD', tauxOrigine: 0.864, dateReglement: '2025-09-15',
      compteAuxId: 2, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    const attendu = 1000 * (1 / 1.1111 - 0.864);
    expect(r.ecart).toBeCloseTo(attendu, 6);
    const c767 = r.ecritures.find((e) => e.compte_id === 6);
    expect(c767.credit).toBeCloseTo(attendu, 6);
    expect(r.ecritures.every((e) => e.etat === 'brouillon')).toBe(true);
  });

  it('calculerEcartReglement : dette USD, cours en hausse -> perte 666', async () => {
    const f = fakeTaux({ '2025-09-15': 1.1111 });
    const r = await calculerEcartReglement({
      soldeDevise: -1000, devise: 'USD', tauxOrigine: 0.864, dateReglement: '2025-09-15',
      compteAuxId: 1, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    const attendu = -1000 * (1 / 1.1111 - 0.864);
    expect(r.ecart).toBeCloseTo(attendu, 6);
    const c666 = r.ecritures.find((e) => e.compte_id === 5);
    expect(c666.debit).toBeCloseTo(Math.abs(attendu), 6);
  });

  it('calculerEcartReglement : paiement en deux fois -> un écart par part soldée', async () => {
    const f = fakeTaux({ '2025-09-15': 1.1111, '2025-10-15': 1.0 }); // 0,90 puis 1,00 EUR/USD
    // 1er paiement partiel : 400 USD soldés le 15/09 (taux origine 0,864)
    const r1 = await calculerEcartReglement({
      soldeDevise: 400, devise: 'USD', tauxOrigine: 0.864, dateReglement: '2025-09-15',
      compteAuxId: 2, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    // 2e paiement : solde restant 600 USD le 15/10
    const r2 = await calculerEcartReglement({
      soldeDevise: 600, devise: 'USD', tauxOrigine: 0.864, dateReglement: '2025-10-15',
      compteAuxId: 2, comptes: COMPTES, journaux: JOURNAUX, fetchImpl: f,
    });
    const e1 = 400 * (1 / 1.1111 - 0.864);
    const e2 = 600 * (1.0 - 0.864);
    expect(r1.ecart).toBeCloseTo(e1, 6);
    expect(r2.ecart).toBeCloseTo(e2, 6);
    expect(r1.ecart).not.toBeCloseTo(r2.ecart, 2); // deux écarts distincts, chacun sur sa part
    expect(r1.ecritures[0].date).toBe('2025-09-15');
    expect(r2.ecritures[0].date).toBe('2025-10-15');
  });
});
