import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire, même pattern que superpdp.test.js
const stores = { connecteurs: [], releve_lignes: [], sessions_import: [], releves_mensuels: [], apprentissage: [], comptes: [], tiers: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  domaineVersHost, saveConfig, getConfig, authInit, getTemporaryCode, buildWebviewUrl,
  listerConnecteurs, listerConnexions, listerComptes, listerTransactions,
  transactionVersLigne, importerReleveMensuel, POWENS_WEBVIEW,
} from '../../../app/static/js/powens.js';

const CFG = { domain: 'monapp-sandbox', client_id: 'cid', client_secret: 'sec', host: 'https://monapp-sandbox.biapi.pro', access_token: 'tok' };

// Faux serveur Powens : mêmes endpoints que le mock Python validé avec pypowens.
function fakeFetchPowens({ txnsFevrier = [] } = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    const u = new URL(url);
    const json = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj });
    if (u.pathname === '/2.0/auth/init') return json({ auth_token: 'tok-permanent', id_user: 42 });
    if (u.pathname === '/2.0/auth/token/code') return json({ code: 'tmpcode' });
    if (u.pathname === '/2.0/connectors') return json({ connectors: [{ id: 1, name: 'Crédit Agricole' }] });
    if (u.pathname === '/2.0/users/me/connections') {
      return json({ connections: [{ id: 555, id_connector: 1, state: 'active', connector: { id: 1, name: 'Crédit Agricole' }, accounts: [{ id: 9001, id_connection: 555, name: 'Compte courant', balance: 5000 }] }] });
    }
    if (u.pathname === '/2.0/users/me/accounts') return json({ accounts: [{ id: 9001, name: 'Compte courant', balance: 5000, currency: 'EUR' }] });
    if (u.pathname === '/2.0/users/me/accounts/9001/transactions') {
      const min = u.searchParams.get('min_date');
      const max = u.searchParams.get('max_date');
      const page = Number(u.searchParams.get('page') || '1');
      const all = txnsFevrier.filter((t) => (!min || t.date >= min) && (!max || t.date <= max));
      const limit = Number(u.searchParams.get('limit') || '1000');
      const items = all.slice((page - 1) * limit, page * limit);
      const resp = { transactions: items };
      if ((page - 1) * limit + items.length < all.length) {
        resp._links = { next: { href: `/2.0/users/me/accounts/9001/transactions?min_date=${min}&max_date=${max}&limit=${limit}&page=${page + 1}` } };
      }
      return json(resp);
    }
    return json({ message: `not found: ${u.pathname}` }, 404);
  };
  f.calls = calls;
  return f;
}

const TXNS_FEVRIER = [
  { id: 1001, date: '2026-02-02', value: -1240.0, wording: 'PAIEMENT CARTE 01/02 AMAZON.FR' },
  { id: 1002, date: '2026-02-05', value: 2500.0, wording: 'VIREMENT RECU CLIENT DUPONT SARL' },
  { id: 1003, date: '2026-02-10', value: -85.5, wording: 'PRELEVEMENT EDF ENERGIE' },
  { id: 1004, date: '2026-01-28', value: -49.9, wording: 'ABONNEMENT MOBILE FREE' }, // hors février
];

beforeEach(() => { for (const k of Object.keys(stores)) stores[k] = []; });

describe('connecteur Powens — domaine/host', () => {
  it('domaineVersHost : sandbox, domaine complet, URL complète', () => {
    expect(domaineVersHost('monapp-sandbox')).toBe('https://monapp-sandbox.biapi.pro');
    expect(domaineVersHost('monapp-sandbox.biapi.pro')).toBe('https://monapp-sandbox.biapi.pro');
    expect(domaineVersHost('https://custom.example.com/')).toBe('https://custom.example.com');
    expect(domaineVersHost('')).toBe(null);
  });
});

describe('config + auth', () => {
  it('saveConfig exige domain/client_id/client_secret', async () => {
    expect((await saveConfig({ domain: '', client_id: 'a', client_secret: 'b' })).error).toMatch(/requis/);
    expect((await saveConfig({ domain: 'sandbox', client_id: 'a', client_secret: 'b' })).ok).toBe(true);
    const cfg = await getConfig();
    expect(cfg.host).toBe('https://sandbox.biapi.pro');
  });

  it('authInit stocke le token permanent côté client', async () => {
    await saveConfig({ domain: 'monapp-sandbox', client_id: 'cid', client_secret: 'sec' });
    const f = fakeFetchPowens();
    const r = await authInit(await getConfig(), f);
    expect(r.access_token).toBe('tok-permanent');
    expect(r.id_user).toBe(42);
    const cfg = await getConfig();
    expect(cfg.access_token).toBe('tok-permanent'); // chiffré dans le blob de synchro
  });

  it('buildWebviewUrl : segment /fr/connect obligatoire + code temporaire', async () => {
    const url = buildWebviewUrl(CFG, 'tmpcode', { connectorIds: [1, 2] });
    expect(url.startsWith(`${POWENS_WEBVIEW}/fr/connect?`)).toBe(true);
    const p = new URL(url).searchParams;
    expect(p.get('code')).toBe('tmpcode');
    expect(p.get('domain')).toBe('monapp-sandbox.biapi.pro');
    expect(p.get('connector_ids')).toBe('1,2');
  });

  it('getTemporaryCode appelle /auth/token/code?type=singleAccess', async () => {
    const f = fakeFetchPowens();
    const code = await getTemporaryCode(CFG, 'tok', f);
    expect(code).toBe('tmpcode');
    expect(f.calls[0].url).toContain('/2.0/auth/token/code?type=singleAccess');
    expect(f.calls[0].opts.headers.Authorization).toBe('Bearer tok');
  });
});

describe('ressources + pagination', () => {
  it('listerConnecteurs/listerConnexions/listerComptes', async () => {
    const f = fakeFetchPowens();
    const conns = await listerConnecteurs(CFG, 'tok', 'fr', f);
    expect(conns[0].name).toBe('Crédit Agricole');
    const cx = await listerConnexions(CFG, 'tok', f);
    expect(cx[0].id).toBe(555);
    const cpts = await listerComptes(CFG, 'tok', f);
    expect(cpts[0].id).toBe(9001);
  });

  it('listerTransactions filtre par période et suit _links.next', async () => {
    // 3 txns en février -> 2 pages de 2
    const f = fakeFetchPowens({ txnsFevrier: TXNS_FEVRIER });
    const txns = await listerTransactions(CFG, 'tok', 9001, { minDate: '2026-02-01', maxDate: '2026-02-28', limit: 2 }, f);
    expect(txns.length).toBe(3); // la transaction de janvier est exclue
    expect(txns.every((t) => t.date >= '2026-02-01' && t.date <= '2026-02-28')).toBe(true);
    expect(f.calls.filter((c) => c.url.includes('/transactions')).length).toBe(2); // 2 pages
  });
});

describe('importerReleveMensuel — relevé mensuel complet', () => {
  it('crée session + lignes proposées, dédoublonne, recalcule le relevé mensuel', async () => {
    await saveConfig({ domain: 'monapp-sandbox', client_id: 'cid', client_secret: 'sec' });
    const cfg0 = await getConfig();
    await authInit(cfg0, fakeFetchPowens());
    const cfg = await getConfig();

    const f = fakeFetchPowens({ txnsFevrier: TXNS_FEVRIER });
    const r1 = await importerReleveMensuel(cfg, { annee: 2026, mois: 2, connectionId: 555 }, f);
    expect(r1.nb).toBe(3); // février uniquement
    expect(r1.periode).toBe('2026-02');
    expect(stores.sessions_import.length).toBe(1);
    expect(stores.sessions_import[0].source).toBe('api_banque');
    expect(stores.releve_lignes.length).toBe(3);
    const l0 = stores.releve_lignes[0];
    expect(l0.type_document).toBe('releve_bancaire');
    expect(l0.statut).toBe('propose');
    expect(l0.montant).toBe(-1240.0);
    expect(l0.libelle).toContain('AMAZON');
    expect(l0.piece_hash).toMatch(/^[0-9a-f]{64}$/);
    // relevé mensuel recalculé (IMP-2)
    expect(stores.releves_mensuels.length).toBe(1);
    expect(stores.releves_mensuels[0].periode).toBe('2026-02');
    expect(stores.releves_mensuels[0].nb_lignes_total).toBe(3);

    // réimport du même mois : tout est en duplicata
    const f2 = fakeFetchPowens({ txnsFevrier: TXNS_FEVRIER });
    const r2 = await importerReleveMensuel(cfg, { annee: 2026, mois: 2, connectionId: 555 }, f2);
    expect(r2.nb).toBe(0);
    expect(r2.nbDuplicata).toBe(3);
    expect(stores.releve_lignes.length).toBe(3);
  });

  it('transactionVersLigne : montant signé négatif = débit', () => {
    const lg = transactionVersLigne({ date: '2026-02-02', value: -12.5, wording: 'X' });
    expect(lg).toEqual({ date: '2026-02-02', libelle: 'X', montant: -12.5, donnees_json: { date: '2026-02-02', value: -12.5, wording: 'X' } });
  });

  it('sans token -> erreur explicite', async () => {
    const r = await importerReleveMensuel({ domain: 'sandbox', host: 'https://sandbox.biapi.pro' }, { annee: 2026, mois: 2 });
    expect(r.error).toMatch(/authInit/);
  });
});
