// Sous-section « Facture-X » (EF-35) : insertion de factures au format XML (Factur-X/UBL/CII)
// ou PDF. Le XML est parsé côté client (zéro connaissance) et découpé en écritures HT+TVA+tiers
// (IMP-7) ; le PDF passe par le bouton « OCR/LLM serveur » (proxy zéro rétention
// POST /api/banque/ocr). Toutes les lignes restent éditables (IMP-11) et les lignes
// non validées sont surlignées en rouge dans l'IHM.

import { getAll, put } from './db-local.js';
import { creerSession } from './imports.js';
import { decomposerFacture } from './superpdp.js';
import { sha256File } from './documents-store.js';

// Extraction tolérante par regex (CII ou UBL, avec ou sans namespace) — testable sans DOM.
function tag(xml, name) {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([^<]*)</`));
  return m ? m[1].trim() : '';
}

function party(xml, tradePartyName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tradePartyName}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tradePartyName}>`);
  const m = xml.match(re);
  if (!m) return { name: '', siret: '' };
  const block = m[1];
  const name = tag(block, 'Name');
  const id = tag(block, 'ID');
  return { name, siret: id.replace(/^FR/i, '') };
}

// Parse un XML Factur-X (CII ou UBL) en objet facture exploitable par decomposerFacture.
export function parseFactureXXml(xmlText) {
  if (!xmlText || !/<\?xml|</.test(xmlText)) throw new Error('XML invalide');
  const grand = Number(tag(xmlText, 'GrandTotalAmount') || 0);
  const tax = Number(tag(xmlText, 'TaxTotalAmount') || 0);
  const net = Number(tag(xmlText, 'TaxBasisTotalAmount') || 0) || (grand - tax);
  return {
    id: tag(xmlText, 'ID') || null,
    number: tag(xmlText, 'ID'),
    issue_date: (tag(xmlText, 'IssueDate') || tag(xmlText, 'DateTimeString') || '').slice(0, 10),
    seller: party(xmlText, 'SellerTradeParty'),
    buyer: party(xmlText, 'BuyerTradeParty'),
    totals: { net, tax, gross: grand || (net + tax) },
    total_amount: grand || (net + tax),
    currency_code: tag(xmlText, 'InvoiceCurrencyCode') || tag(xmlText, 'DocumentCurrencyCode') || 'EUR',
  };
}

// Importe un document Factur-X (XML parsé ou lignes OCR) : session 'pdf' + lignes groupées.
export async function importerFactureX({ nom, hash, inv, lignesOcr, typeDoc }) {
  const session = await creerSession({ type_document: typeDoc, source: 'pdf', reference: nom });
  const groupeId = `facturex:${hash || nom}`;
  let nb = 0;
  if (inv) {
    // XML Factur-X : décomposition complète HT + TVA + tiers (IMP-7)
    for (const part of decomposerFacture(inv, typeDoc)) {
      await put('releve_lignes', {
        id: Date.now() + Math.floor(Math.random() * 1e6) + nb,
        source: groupeId, date: inv.issue_date, libelle: part.libelle, montant: part.montant,
        role: part.role, compte_id: null, confiance: 0, tiers_id: null,
        statut: 'propose', ecriture_id: null, session_id: session.id,
        type_document: typeDoc, donnees_json: JSON.stringify(inv),
        piece_hash: hash, groupe_id: groupeId, created_at: new Date().toISOString(),
      });
      nb++;
    }
  }
  for (const ln of lignesOcr || []) {
    await put('releve_lignes', {
      id: Date.now() + Math.floor(Math.random() * 1e6) + nb,
      source: groupeId, date: ln.date, libelle: ln.libelle, montant: Number(ln.montant) || 0,
      role: 'ligne', compte_id: null, confiance: 0, tiers_id: null,
      statut: 'propose', ecriture_id: null, session_id: session.id,
      type_document: typeDoc, donnees_json: null,
      piece_hash: hash, groupe_id: groupeId, created_at: new Date().toISOString(),
    });
    nb++;
  }
  return { session, groupeId, nb };
}

export async function hashFichier(file) {
  return sha256File(file);
}
