// UN SEUL pipeline d'import de documents -> lignes proposées -> écritures (EF-32/34/35/36).
// Sources : relevé bancaire PDF, Facture-X (XML/PDF), notes de frais (PDF),
// SuperPDP (API, via lignesDepuisFactureJson). Zéro connaissance serveur : le PDF part
// uniquement vers le proxy OCR/LLM zéro rétention /api/banque/ocr.
// - le document (fichier) est TOUJOURS attaché (store documents + document_id sur
//   chaque ligne, recopié sur l'écriture à la validation -> lien PJ) ;
// - l'affectation (compte/tiers) est faite PAR LIGNE du relevé, pas par groupe.

import { getAll, put } from './db-local.js';
import { sha256File, ajouterDocument, findDuplicata } from './documents-store.js';
import { estImage, estPdf, normaliserPiecePourStockage, normaliserPourLlm } from './image-norm.js';
import { creerSession, recalculerReleveMensuel, proposerCompteEtTiers } from './imports.js';
import { lignesDepuisFactureJson } from './superpdp.js';
import { creerProposition } from './propositions.js';
import { propositionsPourGroupe, propositionsPourLigneBanque, appliquerPropositions } from './lettrages.js';

function nextId(nb) {
  return Date.now() + Math.floor(Math.random() * 1e6) + nb;
}

// --- Parse XML Factur-X (CII/UBL, tolérant, sans DOM) ---

function tag(xml, name) {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([^<]*)</`));
  return m ? m[1].trim() : '';
}

function party(xml, tradePartyName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tradePartyName}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tradePartyName}>`);
  const m = xml.match(re);
  if (!m) return { name: '', siret: '' };
  return { name: tag(m[1], 'Name'), siret: tag(m[1], 'ID').replace(/^FR/i, '') };
}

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

// --- Cœur du pipeline : un document (fichier ou JSON API) -> lignes proposées ---

export async function importerDocument({
  nom, hash, contenu = null, inv = null, lignesOcr = null,
  typeDoc, source = 'pdf', tiers = null, sessionId = null,
  type_mime = null, width = null, height = null, reduit = false,
}) {
  if (!sessionId) {
    const s = await creerSession({ type_document: typeDoc, source, reference: nom });
    sessionId = s.id;
  }
  const fournisseur = tiers?.nom || inv?.seller?.name || nom.replace(/\.(pdf|xml|png|jpe?g|webp)$/i, '');
  // Le document est attaché (store documents) et référencé par chaque ligne.
  const { document } = await ajouterDocument({ filename: nom, fournisseur, hash, contenu, type_mime, width, height, reduit });
  const groupeId = `${source}:${hash || nom}`;
  const ecritures = await getAll('ecritures');
  const duplicata = hash ? findDuplicata(hash, ecritures) : false;
  const comptes = await getAll('comptes');
  const compteByNumero = (num) => {
    const c = comptes.find((x) => x.numero === num || String(x.numero || '').startsWith(num));
    return c ? c.id : null;
  };
  let nb = 0;
  const lignesCreees = []; // EF-53 : pour la double écriture en proposition d'actions
  const idsCrees = []; // EF-42 : lettrage par ligne
  const base = {
    source: groupeId, statut: duplicata ? 'duplicata' : 'propose', ecriture_id: null,
    session_id: sessionId, type_document: typeDoc, piece_hash: hash, groupe_id: groupeId,
    document_id: document.id, fournisseur,
    tiers_id: tiers ? tiers.id : null,
    donnees_json: inv ? JSON.stringify(inv) : (lignesOcr ? JSON.stringify({ fichier: nom, lignes: lignesOcr }) : null),
  };
  if (inv) {
    // Facture JSON (XML Factur-X ou API SuperPDP) -> HT + TVA + tiers, affectation par ligne
    const parts = await lignesDepuisFactureJson(inv, {
      typeDoc, source: groupeId, groupeId, hash, sessionId, documentId: document.id,
    });
    for (const p of parts) {
      const ligne = { id: nextId(nb), ...p, statut: duplicata ? 'duplicata' : p.statut, ...base, donnees_json: base.donnees_json, created_at: new Date().toISOString() };
      await put('releve_lignes', ligne);
      lignesCreees.push(ligne);
      idsCrees.push(ligne.id);
      nb++;
    }
  } else {
    // Lignes OCR. Deux cas :
    // - note de frais : affectation au niveau du GROUPE (document) comme une facture ;
    // - relevé bancaire : affectation PAR LIGNE du relevé (chaque ligne = une écriture).
    const lignes = lignesOcr || [];
    const total = lignes.reduce((s, l) => s + Math.abs(Number(l.montant) || 0), 0);
    const propGroupe = typeDoc === 'note_frais'
      ? await proposerCompteEtTiers({ libelle: nom, fournisseur })
      : null;
    for (const ln of lignes) {
      const prop = typeDoc === 'note_frais'
        ? propGroupe
        : await proposerCompteEtTiers({ libelle: ln.libelle, fournisseur });
      const ligne = {
        id: nextId(nb), ...base,
        date: ln.date, libelle: ln.libelle,
        montant: typeDoc === 'note_frais' ? Math.abs(Number(ln.montant) || 0) : Number(ln.montant) || 0,
        role: typeDoc === 'note_frais' ? 'charge' : 'ligne',
        compte_id: prop.compte_id, confiance: prop.confiance,
        created_at: new Date().toISOString(),
      };
      await put('releve_lignes', ligne);
      lignesCreees.push(ligne);
      idsCrees.push(ligne.id);
      nb++;
    }
    if (typeDoc === 'note_frais' && total > 0) {
      // Ligne de remboursement du salarié/gérant/associé (crédit 421, ou 455 via compte_aux)
      let compteRemb = compteByNumero(tiers?.compte_aux || '421') || compteByNumero('455');
      const ligne = {
        id: nextId(nb), ...base,
        date: lignes[0]?.date || '', libelle: `Remboursement — ${fournisseur}`,
        montant: -total, role: 'tiers', compte_id: compteRemb, confiance: 0,
        created_at: new Date().toISOString(),
      };
      await put('releve_lignes', ligne);
      lignesCreees.push(ligne);
      nb++;
    }
  }
  // EF-53 : double écriture — les lignes importées sont aussi proposées comme
  // liste d'actions (validation expert via la vue Propositions).
  if (lignesCreees.length && !duplicata) {
    const actions = lignesCreees.map((l) => {
      const m = Number(l.montant) || 0;
      return {
        op: 'insert_ecriture',
        data: {
          date: l.date || '', journal: typeDoc === 'note_frais' ? 'OD' : (typeDoc === 'releve' ? 'BQ' : 'AC'),
          compte_id: l.compte_id || null, tiers_id: l.tiers_id || tiers?.id || null,
          libelle: l.libelle || '', debit: m >= 0 ? m : 0, credit: m < 0 ? -m : 0,
          piece_ref: nom, document_id: document.id,
        },
        justification: `Proposition d'écriture (import ${typeDoc}) — à valider par l'expert`,
        depend_de: [],
      };
    });
    await creerProposition({
      session_id: sessionId, groupe_id: groupeId, document_id: document.id,
      type_document: typeDoc, actions, piece_hash: hash, source,
    });
  }
  // EF-42 : lettrage bidirectionnel — facture avant relevé (groupe) ou relevé avant facture (ligne)
  const toutes = await getAll('releve_lignes');
  if (inv) {
    await appliquerPropositions(propositionsPourGroupe(groupeId, toutes));
  } else {
    for (const id of idsCrees) {
      const l = toutes.find((x) => x.id === id);
      if (l) await appliquerPropositions(propositionsPourLigneBanque(l, toutes));
    }
  }
  const sessions = await getAll('sessions_import');
  const session = sessions.find((s) => s.id === sessionId) || null;
  return { session, sessionId, groupeId, document, nb, duplicata };
}

// --- Pipeline fichiers (UI) : XML parsé local, PDF via OCR/LLM serveur ---

export async function importerFichiers(files, { typeDoc, source = 'pdf', tiers = null, ocr = true, fetchImpl = fetch }) {
  // EF-67 : accepte PDF, XML Factur-X et images (PNG/JPG/WebP) comme pièces justificatives.
  const liste = [...files].filter((f) => /\.(xml|pdf|png|jpe?g|webp)$/i.test(f.name));
  if (!liste.length) return { session: null, nb: 0, nbDuplicata: 0 };
  const session = await creerSession({ type_document: typeDoc, source, reference: `${liste.length} fichier(s)` });
  let nb = 0, nbDuplicata = 0;
  for (const f of liste) {
    const hash = await sha256File(f);
    if (/\.xml$/i.test(f.name)) {
      const contenu = await f.arrayBuffer();
      const inv = parseFactureXXml(await f.text());
      inv.id = inv.id || hash.slice(0, 16);
      const r = await importerDocument({ nom: f.name, hash, contenu, inv, typeDoc, source, sessionId: session.id });
      nb += r.nb;
      if (r.duplicata) nbDuplicata++;
    } else if (ocr && (estPdf(f.name, f.type) || estImage(f.name, f.type))) {
      // EF-67 : normalisation avant stockage (A4 max à 150 dpi, plafond d'octets,
      // image réduite si besoin) puis avant injection OCR/LLM (limite d'octets LLM).
      const norm = await normaliserPiecePourStockage(f);
      const contenu = await norm.blob.arrayBuffer();
      const pourLlm = await normaliserPourLlm(norm.blob, norm.typeMime);
      const fd = new FormData();
      fd.append('files', new File([pourLlm], f.name, { type: pourLlm.type || norm.typeMime }));
      fd.append('type_document', typeDoc);
      const res = await fetchImpl('/api/banque/ocr', { method: 'POST', body: fd });
      const body = await res.json();
      if (!body.ok) continue;
      const lignesOcr = (body.lignes || [])
        .filter((l) => l.source === f.name && !l.erreur)
        .map((l) => ({ date: l.date, libelle: l.libelle, montant: l.montant }));
      const r = await importerDocument({
        nom: f.name, hash, contenu, lignesOcr, typeDoc, source, tiers, sessionId: session.id,
        type_mime: norm.typeMime, width: norm.width, height: norm.height, reduit: norm.reduit,
      });
      nb += r.nb;
      if (r.duplicata) nbDuplicata++;
    }
  }
  const releves = await getAll('releves_mensuels');
  const releve = releves.find((r) => r.session_id === session.id);
  if (releve) await recalculerReleveMensuel(releve.id);
  return { session, nb, nbDuplicata };
}
