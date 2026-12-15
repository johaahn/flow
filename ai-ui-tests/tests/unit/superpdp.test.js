import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = { connecteurs: [], releve_lignes: [], sessions_import: [], releves_mensuels: [], tiers: [], apprentissage: [], ecritures: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  SUPERPDP_DEFAULT_BASE, saveConfig, getConfig, getToken, listerFactures,
  recupererToutesFactures, factureVersLigne, directionVersTypeDoc, importerFactures,
} from '../../../app/static/js/superpdp.js';

const CFG = { base_url: 'https://api.superpdp.tech', client_id: 'cid', client_secret: 'sec' };

function fakeFetch(pages) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.includes('/oauth2/token')) {
      return { ok: true, json: async () => ({ access_token: 'tok123' }) };
    }
    if (url.includes('/v1.beta/invoices')) {
      const u = new URL(url);
      const after = u.searchParams.get('starting_after_id');
      const page = after ? pages[1] : pages[0];
      return { ok: true, json: async () => page };
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  };
  f.calls = calls;
  return f;
}

beforeEach(() => {
  for (const k of Object.keys(stores)) stores[k] = [];
});

describe('connecteur SuperPDP (EF-34)', () => {
  it('saveConfig/getConfig + validation', async () => {
    expect((await saveConfig({ base_url: '', client_id: 'a', client_secret: 'b' })).error).toMatch(/requis/);
    expect((await saveConfig({ ...CFG, base_url: 'https://api.superpdp.tech/' })).ok).toBe(true);
    const cfg = await getConfig();
    expect(cfg.base_url).toBe(SUPERPDP_DEFAULT_BASE);
    expect(cfg.client_id).toBe('cid');
  });

  it('getToken : client_credentials puis Bearer', async () => {
    const f = fakeFetch([]);
    const tok = await getToken(CFG, f);
    expect(tok).toBe('tok123');
    expect(f.calls[0].url).toBe('https://api.superpdp.tech/oauth2/token');
    expect(f.calls[0].opts.body.get('grant_type')).toBe('client_credentials');
  });

  it('pagination has_after / starting_after_id', async () => {
    const f = fakeFetch([
      { data: [{ id: 'inv1' }, { id: 'inv2' }], has_after: true },
      { data: [{ id: 'inv3' }], has_after: false },
    ]);
    const toutes = await recupererToutesFactures(CFG, 'inbound', f);
    expect(toutes.map((x) => x.id)).toEqual(['inv1', 'inv2', 'inv3']);
    const listCalls = f.calls.filter((c) => c.url.includes('/invoices'));
    expect(listCalls).toHaveLength(2);
    expect(listCalls[0].opts.headers.Authorization).toBe('Bearer tok123');
    expect(listCalls[0].url).toContain('direction=inbound');
    expect(listCalls[1].url).toContain('starting_after_id=inv2');
  });

  it('factureVersLigne : achat (inbound) vs vente (outbound), montant signé à l\'import', () => {
    expect(directionVersTypeDoc('inbound')).toBe('facture_achat');
    expect(directionVersTypeDoc('outbound')).toBe('facture_vente');
    const inv = { id: 'F1', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-2026-01', total_amount: 120.5, seller: { name: 'Acme SARL', siret: '12345678900012' } };
    const lg = factureVersLigne(inv, 'facture_achat');
    expect(lg.externe_id).toBe('F1');
    expect(lg.date).toBe('2026-03-10');
    expect(lg.libelle).toBe('FA-2026-01');
    expect(lg.montant).toBe(120.5);
    expect(lg.contrepartie_nom).toBe('Acme SARL');
    expect(lg.donnees_json).toBe(inv);
  });

  it('importerFactures : session api_facture, lignes proposées, tiers créé, anti-doublon', async () => {
    await saveConfig(CFG);
    const cfg = await getConfig();
    const invAchat = { id: 'A1', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-1', total_amount: 100, seller: { name: 'Acme SARL', siret: '12345678900012' } };
    const invVente = { id: 'V1', direction: 'outbound', issue_date: '2026-03-11', number: 'FV-1', total_amount: 200, buyer: { name: 'Client Z' } };
    const f = async (url, opts = {}) => {
      if (url.includes('/oauth2/token')) return { ok: true, json: async () => ({ access_token: 't' }) };
      const u = new URL(url);
      const dir = u.searchParams.get('direction');
      const data = dir === 'inbound' ? [invAchat] : [invVente];
      return { ok: true, json: async () => ({ data, has_after: false }) };
    };
    const r1 = await importerFactures(cfg, 'inbound', f);
    expect(r1.nb).toBe(1);
    expect(r1.session.source).toBe('api_facture');
    expect(r1.session.type_document).toBe('facture_achat');
    const lignes = stores.releve_lignes;
    expect(lignes).toHaveLength(1);
    expect(lignes[0].montant).toBe(-100); // achat = montant négatif
    expect(lignes[0].statut).toBe('propose');
    expect(lignes[0].session_id).toBe(r1.session.id);
    expect(lignes[0].source).toBe('superpdp:A1');
    expect(lignes[0].piece_hash).toMatch(/^[0-9a-f]{64}$/);
    // tiers fournisseur créé automatiquement (IMP-8)
    expect(stores.tiers).toHaveLength(1);
    expect(stores.tiers[0].type).toBe('fournisseur');
    expect(stores.tiers[0].siret).toBe('12345678900012');
    expect(lignes[0].tiers_id).toBe(stores.tiers[0].id);
    // relevé mensuel créé
    expect(stores.releves_mensuels).toHaveLength(1);
    expect(stores.releves_mensuels[0].nb_lignes_restantes).toBe(1);
    // même facture réimportée -> duplicata, pas de nouvelle ligne
    const r2 = await importerFactures(cfg, 'inbound', f);
    expect(r2.nb).toBe(0);
    expect(r2.nbDuplicata).toBe(1);
    expect(stores.releve_lignes).toHaveLength(1);
    // vente : type facture_vente, montant positif, tiers client
    const r3 = await importerFactures(cfg, 'outbound', f);
    expect(r3.nb).toBe(1);
    expect(stores.releve_lignes[1].montant).toBe(200);
    expect(stores.releve_lignes[1].type_document).toBe('facture_vente');
    expect(stores.tiers.some((t) => t.type === 'client' && t.nom === 'Client Z')).toBe(true);
  });

  it('importerFactures sans config -> erreur « non configuré »', async () => {
    const r = await importerFactures(null, 'inbound', async () => { throw new Error('ne doit pas être appelé'); });
    expect(r.error).toMatch(/non configuré/);
  });

  it('listerFactures : erreur API propagée', async () => {
    const f = async () => ({ ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) });
    await expect(listerFactures(CFG, 'tok', {}, f)).rejects.toThrow(/Forbidden/);
  });
});
