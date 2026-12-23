// USER STORIES (EF-34 connecteur SuperPDP, EF-39 statut PDP, EF-35 Facture-X) :
// « En tant que comptable, je configure SuperPDP (credentials locaux), je récupère
//  mes factures via l'API appelée directement par le navigateur (fetch mocké),
//  je lis le statut PDP d'une facture, et j'importe une facture Factur-X XML. »
// EF couverts : EF-34, EF-35, EF-39 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-pdp-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `pdp-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

const XML_CII = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">
  <rsm:ExchangedDocument>
    <ram:ID>FA-2026-042</ram:ID>
    <ram:IssueDateTime><udt:DateTimeString>2026-03-10</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:SellerTradeParty><ram:Name>Acme SARL</ram:Name><ram:ID>12345678900012</ram:ID></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Ma Societe SAS</ram:Name><ram:ID>98765432100023</ram:ID></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeSettlement>
    <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
      <ram:TaxBasisTotalAmount>1000.00</ram:TaxBasisTotalAmount>
      <ram:TaxTotalAmount>200.00</ram:TaxTotalAmount>
      <ram:GrandTotalAmount>1200.00</ram:GrandTotalAmount>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
    </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

// EF-34 : credentials stockés localement (store connecteurs), token + liste via fetch mocké.
test('US-PDP-1 : config SuperPDP locale + récupération factures via API (fetch mocké) (EF-34)', async ({ page }) => {
  await login(page, 'pdp');
  const res = await page.evaluate(async () => {
    const pdp = await import('/static/js/superpdp.js');
    await pdp.saveConfig({ base_url: 'https://pdp.example', client_id: 'cid', client_secret: 'csec', mode: 'own' });
    const cfg = await pdp.getConfig();
    const fetchToken = async () => ({ ok: true, json: async () => ({ access_token: 'tok-123' }) });
    const token = await pdp.getToken(cfg, fetchToken);
    const fetchFactures = async () => ({
      ok: true,
      json: async () => ({ data: [{ id: 'f1', externe_id: 'EXT-1' }, { id: 'f2', externe_id: 'EXT-2' }] }),
    });
    const factures = await pdp.listerFactures(cfg, token, {}, fetchFactures);
    return { mode: cfg.mode, base: cfg.base_url, token, nb: (factures.data || []).length };
  });
  expect(res.mode).toBe('own');
  expect(res.base).toBe('https://pdp.example');
  expect(res.token).toBe('tok-123');
  expect(res.nb).toBe(2);
});

// EF-39 : le statut PDP lu côté plateforme est classé (refusé fr:210 / payée fr:212).
test('US-PDP-STATUT-1 : classification des statuts PDP (fr:210 refusé, fr:212 payée) (EF-39)', async ({ page }) => {
  await login(page, 'statut');
  const res = await page.evaluate(async () => {
    const pdp = await import('/static/js/superpdp.js');
    await pdp.saveConfig({ base_url: 'https://pdp.example', client_id: 'cid', client_secret: 'csec', mode: 'own' });
    const cfg = await pdp.getConfig();
    const fetchRefus = async () => ({ ok: true, json: async () => ({ status: 'fr:210' }) });
    const fetchPayee = async () => ({ ok: true, json: async () => ({ status: 'fr:212' }) });
    const s1 = await pdp.statutFacture(cfg, 'tok', 'EXT-1', fetchRefus);
    const s2 = await pdp.statutFacture(cfg, 'tok', 'EXT-2', fetchPayee);
    return { s1, s2, refus: pdp.STATUTS_PDP_REFUS, payee: pdp.STATUTS_PDP_PAYEE };
  });
  expect(res.refus).toContain(res.s1);
  expect(res.payee).toContain(res.s2);
});

// EF-35 : une facture Factur-X XML est parsée localement puis importée en lignes proposées.
test('US-FX-1 : import Factur-X XML -> lignes proposées en base (EF-35)', async ({ page }) => {
  await login(page, 'fx');
  const res = await page.evaluate(async (xml) => {
    const fx = await import('/static/js/facturex.js');
    const pipeline = await import('/static/js/import-pipeline.js');
    const db = await import('/static/js/db-local.js');
    const inv = fx.parseFactureXXml(xml);
    await fx.importerFactureX({ nom: 'facture-x.xml', hash: 'hash-fx-1', inv, typeDoc: 'facture_achat' });
    const lignes = await db.getAll('releve_lignes');
    return { number: inv.number, seller: inv.seller.name, net: inv.totals.net, n: lignes.length, statuts: lignes.map((l) => l.statut) };
  }, XML_CII);
  expect(res.number).toBe('FA-2026-042');
  expect(res.seller).toBe('Acme SARL');
  expect(res.net).toBe(1000);
  expect(res.n).toBeGreaterThan(0);
  expect(res.statuts).toContain('propose');
});
