import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = { connecteurs: [], releve_lignes: [], sessions_import: [], releves_mensuels: [], tiers: [], apprentissage: [], ecritures: [], comptes: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  SUPERPDP_DEFAULT_BASE, saveConfig, getConfig, getToken, listerFactures,
  recupererToutesFactures, factureVersLigne, directionVersTypeDoc, importerFactures,
  statutFacture, rafraichirStatutsPDP, actionStatutPDP, estIntracom, decomposerFacture,
} from '../../../app/static/js/superpdp.js';
import { tva } from '../../../app/static/js/traitements.js';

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

  it('importerFactures : session api_facture, lignes HT+TVA+tiers, tiers créé, anti-doublon', async () => {
    await saveConfig(CFG);
    const cfg = await getConfig();
    stores.comptes.push(
      { id: 10, numero: '4456', libelle: 'TVA déductible' },
      { id: 11, numero: '4457', libelle: 'TVA collectée' },
      { id: 12, numero: '401', libelle: 'Fournisseurs' },
      { id: 13, numero: '411', libelle: 'Clients' },
      { id: 14, numero: '607', libelle: 'Achats' },
    );
    const invAchat = { id: 'A1', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-1', total_amount: 120, totals: { net: 100, tax: 20, gross: 120 }, seller: { name: 'Acme SARL', siret: '12345678900012' } };
    const invVente = { id: 'V1', direction: 'outbound', issue_date: '2026-03-11', number: 'FV-1', total_amount: 240, totals: { net: 200, tax: 40, gross: 240 }, buyer: { name: 'Client Z' } };
    const f = async (url, opts = {}) => {
      if (url.includes('/oauth2/token')) return { ok: true, json: async () => ({ access_token: 't' }) };
      const u = new URL(url);
      const dir = u.searchParams.get('direction');
      const data = dir === 'inbound' ? [invAchat] : [invVente];
      return { ok: true, json: async () => ({ data, has_after: false }) };
    };
    const r1 = await importerFactures(cfg, 'inbound', f);
    // IMP-7 : une facture d'achat = 3 lignes (charge HT, TVA 4456, fournisseur 401)
    expect(r1.nb).toBe(3);
    expect(r1.session.source).toBe('api_facture');
    expect(r1.session.type_document).toBe('facture_achat');
    const lignes = stores.releve_lignes;
    expect(lignes).toHaveLength(3);
    const parRole = Object.fromEntries(lignes.map((l) => [l.role, l]));
    expect(parRole.charge.montant).toBe(100);   // débit HT
    expect(parRole.tva.montant).toBe(20);          // débit TVA déductible
    expect(parRole.tva.compte_id).toBe(10);         // 4456
    expect(parRole.tiers.montant).toBe(-120);      // crédit fournisseur TTC
    expect(parRole.tiers.compte_id).toBe(12);      // 401
    expect(lignes.every((l) => l.groupe_id === 'superpdp:A1')).toBe(true);
    expect(lignes.every((l) => l.statut === 'propose' && l.session_id === r1.session.id)).toBe(true);
    expect(lignes[0].source).toBe('superpdp:A1');
    expect(lignes[0].piece_hash).toMatch(/^[0-9a-f]{64}$/);
    // somme du groupe = 0 (écriture équilibrée)
    expect(lignes.reduce((s, l) => s + l.montant, 0)).toBe(0);
    // tiers fournisseur créé automatiquement (IMP-8)
    expect(stores.tiers).toHaveLength(1);
    expect(stores.tiers[0].type).toBe('fournisseur');
    expect(stores.tiers[0].siret).toBe('12345678900012');
    expect(lignes[0].tiers_id).toBe(stores.tiers[0].id);
    // relevé mensuel créé avec 3 lignes restantes
    expect(stores.releves_mensuels).toHaveLength(1);
    expect(stores.releves_mensuels[0].nb_lignes_restantes).toBe(3);
    // même facture réimportée -> duplicata, pas de nouvelle ligne
    const r2 = await importerFactures(cfg, 'inbound', f);
    expect(r2.nb).toBe(0);
    expect(r2.nbDuplicata).toBe(1);
    expect(stores.releve_lignes).toHaveLength(3);
    // vente : produit HT crédit, TVA 4457 crédit, client 411 débit
    const r3 = await importerFactures(cfg, 'outbound', f);
    expect(r3.nb).toBe(3);
    const lv = stores.releve_lignes.slice(3);
    const parRoleV = Object.fromEntries(lv.map((l) => [l.role, l]));
    expect(parRoleV.produit.montant).toBe(-200);
    expect(parRoleV.tva.montant).toBe(-40);
    expect(parRoleV.tva.compte_id).toBe(11);     // 4457
    expect(parRoleV.tiers.montant).toBe(240);
    expect(parRoleV.tiers.compte_id).toBe(13);    // 411
    expect(lv[0].type_document).toBe('facture_vente');
    expect(stores.tiers.some((t) => t.type === 'client' && t.nom === 'Client Z')).toBe(true);
  });

  it('importerFactures sans config -> erreur « non configuré »', async () => {
    const r = await importerFactures(null, 'inbound', async () => { throw new Error('ne doit pas être appelé'); });
    expect(r.error).toMatch(/non configuré/);
  });

  it('statut PDP : affiché à l\'import et rafraîchi via GET /invoices/{id}', async () => {
    await saveConfig(CFG);
    const cfg = await getConfig();
    const inv = { id: 'A9', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-9', total_amount: 50, totals: { net: 50, tax: 0, gross: 50 }, status: 'received', seller: { name: 'Acme' } };
    const f = async (url) => {
      if (url.includes('/oauth2/token')) return { ok: true, json: async () => ({ access_token: 't' }) };
      if (url.includes('/v1.beta/invoices/A9')) return { ok: true, json: async () => ({ id: 'A9', status: 'paid' }) };
      return { ok: true, json: async () => ({ data: [inv], has_after: false }) };
    };
    const r = await importerFactures(cfg, 'inbound', f);
    expect(r.nb).toBeGreaterThan(0);
    expect(stores.releve_lignes[0].statut_pdp).toBe('received');
    const tok = await getToken(cfg, f);
    expect(await statutFacture(cfg, tok, 'A9', f)).toBe('paid');
    const rs = await rafraichirStatutsPDP(cfg, f);
    expect(rs.nb).toBeGreaterThan(0);
    expect(stores.releve_lignes[0].statut_pdp).toBe('paid');
    expect(stores.releve_lignes[0].statut_pdp_at).toBeTruthy();
  });

  it('read-only SuperPDP + compta : facture refusée (fr:210) -> lignes et écritures en erreur', async () => {
    await saveConfig(CFG);
    const cfg = await getConfig();
    expect(actionStatutPDP('fr:210')).toBe('refusee');
    expect(actionStatutPDP('fr:213')).toBe('refusee');
    expect(actionStatutPDP('fr:212')).toBe('payee');
    expect(actionStatutPDP('received')).toBe(null);
    const inv = { id: 'A7', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-7', total_amount: 80, totals: { net: 80, tax: 0, gross: 80 }, status: 'received', seller: { name: 'Acme' } };
    let statutPDP = 'received';
    const f = async (url) => {
      if (url.includes('/oauth2/token')) return { ok: true, json: async () => ({ access_token: 't' }) };
      if (url.includes('/v1.beta/invoices/A7')) return { ok: true, json: async () => ({ id: 'A7', status: statutPDP }) };
      return { ok: true, json: async () => ({ data: [inv], has_after: false }) };
    };
    await importerFactures(cfg, 'inbound', f);
    const groupe = stores.releve_lignes[0].groupe_id;
    stores.ecritures.push(
      { id: 1, groupe_id: groupe, etat: 'brouillon' },
      { id: 2, groupe_id: groupe, etat: 'brouillon' },
    );
    statutPDP = 'fr:210'; // la facture est refusée côté PDP
    const r = await rafraichirStatutsPDP(cfg, f);
    expect(r.nbRefusees).toBe(1);
    expect(stores.releve_lignes.every((l) => l.statut === 'erreur')).toBe(true);
    expect(stores.releve_lignes[0].statut_pdp).toBe('fr:210');
    expect(stores.ecritures.every((e) => e.etat === 'erreur')).toBe(true);
  });

  it('TVA intracommunautaire (EF-41) : détection UE et autoliquidation 44552/4452', () => {
    expect(estIntracom('DE123456789')).toBe(true);
    expect(estIntracom('ESB99123456')).toBe(true);
    expect(estIntracom('FR12345678901')).toBe(false);
    expect(estIntracom('', 'BE')).toBe(true);
    expect(estIntracom('', 'FR')).toBe(false);
    // facture achat UE (vendeur DE) : HT + 44552 débit + 4452 crédit + fournisseur HT
    const inv = {
      id: 'A-UE1', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-UE-1',
      totals: { net: 1000, tax: 200, gross: 1200 }, total_amount: 1200,
      seller: { name: 'Berlin GmbH', vat_identifier: 'DE123456789' },
    };
    const parts = decomposerFacture(inv, 'facture_achat');
    expect(parts).toHaveLength(4);
    const parRole = Object.fromEntries(parts.map((p) => [p.role, p]));
    expect(parRole.charge.montant).toBe(1000);
    expect(parRole.tva.compte_numero).toBe('44552');
    expect(parRole.tva.montant).toBe(200);
    expect(parRole.tva_due.compte_numero).toBe('4452');
    expect(parRole.tva_due.montant).toBe(-200);
    expect(parRole.tiers.montant).toBe(-1000); // fournisseur soldé au HT (pas de TVA UE payée)
    expect(parts.reduce((s, p) => s + p.montant, 0)).toBe(0); // équilibré
    expect(parts.every((p) => p.intracom)).toBe(true);
    // facture achat FR : pas d'intracom, TVA 4456 classique
    const invFR = { ...inv, seller: { name: 'Acme SARL', vat_identifier: 'FR12345678901' } };
    const partsFR = decomposerFacture(invFR, 'facture_achat');
    expect(partsFR.find((p) => p.role === 'tva').compte_numero).toBe('4456');
    expect(partsFR.some((p) => p.role === 'tva_due')).toBe(false);
    expect(partsFR.every((p) => !p.intracom)).toBe(true);
  });

  it('tva() : agrège 44552 en déductible et 4452 en TVA due intracom', () => {
    const comptes = [
      { id: 1, numero: '4457' }, { id: 2, numero: '44566' }, { id: 3, numero: '44552' }, { id: 4, numero: '4452' },
    ];
    const ecritures = [
      { compte_id: 1, credit: 500, debit: 0 },   // collectée 500
      { compte_id: 2, debit: 100, credit: 0 },    // déductible FR 100
      { compte_id: 3, debit: 200, credit: 0 },    // déductible intracom 200
      { compte_id: 4, debit: 0, credit: 200 },    // TVA due intracom 200
    ];
    const r = tva(ecritures, comptes);
    expect(r.tva_collectee).toBe(500);
    expect(r.tva_deductible).toBe(300);
    expect(r.tva_due_intracom).toBe(200);
    expect(r.tva_a_payer).toBe(400); // 500 + 200 - 300
  });

  it('listerFactures : erreur API propagée', async () => {
    const f = async () => ({ ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) });
    await expect(listerFactures(CFG, 'tok', {}, f)).rejects.toThrow(/Forbidden/);
  });
});

describe('EF-51 dual-mode own/flow', () => {
  it('saveConfig mode flow requiert tokens.access_token, aucun secret', async () => {
    expect((await saveConfig({ base_url: 'https://api.superpdp.tech', mode: 'flow' })).error).toMatch(/tokens/);
    const ok = await saveConfig({
      base_url: 'https://api.superpdp.tech',
      mode: 'flow',
      tokens: { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3600e3 },
      app_client_id: 'app-flow',
    });
    expect(ok.ok).toBe(true);
    const cfg = await getConfig();
    expect(cfg.mode).toBe('flow');
    expect(cfg.client_secret).toBeUndefined();
  });

  it('getToken mode flow : token valide -> aucun appel réseau', async () => {
    await saveConfig({
      mode: 'flow',
      tokens: { access_token: 'tok-valid', refresh_token: 'r', expires_at: Date.now() + 3600e3 },
      app_client_id: 'app-flow',
    });
    const cfg = await getConfig();
    const f = async () => { throw new Error('ne doit pas être appelé'); };
    expect(await getToken(cfg, f)).toBe('tok-valid');
  });

  it('getToken mode flow : token expiré -> grant refresh_token + rotation persistée', async () => {
    await saveConfig({
      mode: 'flow',
      tokens: { access_token: 'old', refresh_token: 'r1', expires_at: Date.now() - 1000 },
      app_client_id: 'app-flow',
    });
    const cfg = await getConfig();
    const calls = [];
    const f = async (url, opts = {}) => {
      calls.push({ url, opts });
      return { ok: true, json: async () => ({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }) };
    };
    expect(await getToken(cfg, f)).toBe('new');
    expect(calls).toHaveLength(1);
    expect(calls[0].opts.body.get('grant_type')).toBe('refresh_token');
    expect(calls[0].opts.body.get('refresh_token')).toBe('r1');
    expect(calls[0].opts.body.get('client_id')).toBe('app-flow');
    const cfg2 = await getConfig();
    expect(cfg2.tokens.access_token).toBe('new');
    expect(cfg2.tokens.refresh_token).toBe('r2');
  });

  it('rétrocompat : config sans mode = own (client_credentials)', async () => {
    await saveConfig(CFG);
    const cfg = await getConfig();
    expect(cfg.mode).toBe('own');
    const f = fakeFetch([]);
    expect(await getToken(cfg, f)).toBe('tok123');
  });
});
