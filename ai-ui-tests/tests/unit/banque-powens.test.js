// Tests unitaires MVP client — connecteur banque Powens (EF-57, V-BNQ-1/2).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  buildAuthorizeUrl, scopeEstAISOnly, saveConfig, getConfig, synchroniserBanque,
  maskIban, rapprochementPowens, SCOPE_AIS_ONLY,
} from '../../../app/static/js/banque-powens.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.banque_powens = [];
});

describe('EF-57 scope AIS read-only (V-BNQ-1)', () => {
  it('l\'URL d\'autorisation ne contient que le scope AIS, jamais « payments »', () => {
    const cfg = { base_url: 'https://api.powens.com', client_id: 'cid', redirect_uri: 'https://flow.local/' };
    const url = buildAuthorizeUrl(cfg, 'st');
    expect(url).toContain('scope=accounts+transactions');
    expect(scopeEstAISOnly(url)).toBe(true);
    expect(url).not.toContain('payments');
    expect(SCOPE_AIS_ONLY).toBe('accounts transactions');
  });
  it('scopeEstAISOnly rejette une URL avec scope payments', () => {
    expect(scopeEstAISOnly('https://x/?scope=accounts+transactions+payments')).toBe(false);
  });
});

describe('config et synchro (V-BNQ-2)', () => {
  it('enregistre la config localement et synchronise comptes/transactions', async () => {
    const r = await saveConfig({ base_url: 'https://api.powens.com/', client_id: 'c', client_secret: 's', redirect_uri: 'https://flow.local/' });
    expect(r.ok).toBe(true);
    const cfg = await getConfig();
    expect(cfg.base_url).toBe('https://api.powens.com');
    expect(cfg.scope).toBe('accounts transactions');

    const fetchMock = vi.fn(async (url) => {
      if (url.includes('/ais/accounts') && !url.includes('/transactions')) {
        return { ok: true, json: async () => ({ accounts: [{ id: 'acc1', iban: 'FR7630006000011234567890189', balance: 1234.5, bank: 'BNP' }] }) };
      }
      if (url.includes('/transactions')) {
        return { ok: true, json: async () => ({ transactions: [{ id: 't1', date: '2026-03-01', label: 'VIR ACME', amount: -100 }] }) };
      }
      throw new Error('unexpected ' + url);
    });
    const s = await synchroniserBanque({ ...cfg, access_token: 'tok' }, fetchMock);
    expect(s.ok).toBe(true);
    expect(s.nbComptes).toBe(1);
    expect(s.nbTransactions).toBe(1);
    const row = await getConfig();
    expect(row.comptes[0].iban_masque).toBe('FR76 **** **** 0189');
    expect(row.comptes[0].solde).toBe(1234.5);
    expect(row.dernier_sync).toBeTruthy();
  });
  it('refuse la synchro sans token (non connecté)', async () => {
    const cfg = await saveConfig({ base_url: 'https://api.powens.com', client_id: 'c', client_secret: 's', redirect_uri: 'https://x/' });
    const r = await synchroniserBanque(await getConfig());
    expect(r.error).toMatch(/Non connecté/);
  });
});

describe('rapprochement Powens <-> écritures 512', () => {
  it('rapproche une transaction avec l\'écriture de même montant/date', () => {
    const comptes = [{ id: 9, numero: '512000' }];
    const ecritures = [{ id: 1, compte_id: 9, date: '2026-03-02', debit: 0, credit: 100, etat: 'valide' }];
    const r = rapprochementPowens([{ id: 't1', date: '2026-03-01', montant: -100, libelle: 'VIR' }], ecritures, comptes);
    expect(r.rapprochees).toHaveLength(1);
    expect(r.lignes_non_rapprochees).toHaveLength(0);
  });
});

describe('maskIban', () => {
  it('masque l\'IBAN', () => {
    expect(maskIban('FR7630006000011234567890189')).toBe('FR76 **** **** 0189');
    expect(maskIban('FR76')).toBe('****');
  });
});
