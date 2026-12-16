import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = { connecteurs: [], releve_lignes: [], sessions_import: [], releves_mensuels: [], tiers: [], apprentissage: [], ecritures: [], comptes: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
}));

import { parseFactureXXml, importerFactureX } from '../../../app/static/js/facturex.js';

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
    </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

beforeEach(() => { for (const k of Object.keys(stores)) stores[k] = []; });

describe('Facture-X (EF-35)', () => {
  it('parseFactureXXml : CII avec namespaces -> objet facture', () => {
    const inv = parseFactureXXml(XML_CII);
    expect(inv.number).toBe('FA-2026-042');
    expect(inv.issue_date).toBe('2026-03-10');
    expect(inv.seller).toEqual({ name: 'Acme SARL', siret: '12345678900012' });
    expect(inv.buyer.name).toBe('Ma Societe SAS');
    expect(inv.totals).toEqual({ net: 1000, tax: 200, gross: 1200 });
    expect(inv.total_amount).toBe(1200);
    expect(() => parseFactureXXml('pas du xml')).toThrow(/invalide/);
  });

  it('importerFactureX : une facture XML achat = 3 lignes équilibrées (HT + TVA + tiers)', async () => {
    const inv = parseFactureXXml(XML_CII);
    const r = await importerFactureX({ nom: 'fa.pdf', hash: 'h1', inv, typeDoc: 'facture_achat' });
    expect(r.nb).toBe(3);
    expect(r.session.source).toBe('facturex');
    expect(r.groupeId).toBe('facturex:h1');
    const lignes = stores.releve_lignes;
    const parRole = Object.fromEntries(lignes.map((l) => [l.role, l]));
    expect(parRole.charge.montant).toBe(1000);
    expect(parRole.tva.montant).toBe(200);
    expect(parRole.tiers.montant).toBe(-1200);
    expect(lignes.reduce((s, l) => s + l.montant, 0)).toBe(0);
    expect(lignes.every((l) => l.statut === 'propose' && l.groupe_id === 'facturex:h1')).toBe(true);
    expect(lignes[0].donnees_json).toContain('FA-2026-042');
  });

  it('importerFactureX : lignes OCR (PDF) groupées, une ligne par ligne reconnue', async () => {
    const r = await importerFactureX({
      nom: 'scan.pdf', hash: 'h2', typeDoc: 'facture_achat',
      lignesOcr: [{ date: '2026-03-11', libelle: 'Frais', montant: -50 }, { date: '2026-03-11', libelle: 'Achat', montant: 100 }],
    });
    expect(r.nb).toBe(2);
    expect(stores.releve_lignes.every((l) => l.groupe_id === 'facturex:h2')).toBe(true);
  });
});
