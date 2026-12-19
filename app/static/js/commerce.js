// MVP rôle client (EF-52..EF-56, EF-62) — documents commerciaux (devis / factures
// in / out) : 100 % côté client (IndexedDB, chiffré dans le blob de synchro).
// Le serveur ne voit que le blob chiffré ; aucune logique métier côté serveur.

import { getAll, put, del } from './db-local.js';
import { labelNorm } from './documents-store.js';

export const TYPES_DOC = ['devis', 'facture'];
export const SENS_DOC = ['out', 'in'];
export const STATUTS_OUT = ['brouillon', 'envoye', 'paye', 'en_retard', 'converti'];
export const STATUTS_IN = ['recu', 'a_payer', 'paye'];

export const TAUX_TVA = [0, 5.5, 10, 20];

const nouvelId = () => Date.now() + Math.floor(Math.random() * 1e6);

// --- Totaux (V-FACT-1) : remise en % par ligne, TVA par ligne, arrondi 2 déc. ---

export function calculerTotaux(lignes) {
  let ht = 0;
  let tva = 0;
  for (const l of lignes || []) {
    const qty = Number(l.qty) || 0;
    const prix = Number(l.prix_ht) || 0;
    const remise = Number(l.remise) || 0; // pourcentage
    const taux = Number(l.tva_taux ?? 20);
    const htLigne = qty * prix * (1 - remise / 100);
    ht += htLigne;
    tva += htLigne * (taux / 100);
  }
  ht = Math.round(ht * 100) / 100;
  tva = Math.round(tva * 100) / 100;
  return { ht, tva, ttc: Math.round((ht + tva) * 100) / 100 };
}

// --- Numérotation (préfixe + année + séquence sur les docs existants) ---

export function numeroSuivant(prefix, docs) {
  const annee = new Date().getFullYear();
  const re = new RegExp(`^${prefix}-${annee}-(\\d+)$`);
  let max = 0;
  for (const d of docs || []) {
    const m = re.exec(d.numero || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${annee}-${String(max + 1).padStart(4, '0')}`;
}

// --- Échéance depuis le délai de paiement du tiers (V-TIER-2) ---

export function echeanceDepuisTiers(dateIso, tiers) {
  const jours = Number((tiers && tiers.delai_paiement_jours) || 30);
  const d = new Date(`${dateIso}T00:00:00`);
  d.setDate(d.getDate() + jours);
  return d.toISOString().slice(0, 10);
}

// --- CRUD documents ---

export async function creerDocument({ type, sens, tiers_id, date, lignes = [], echeance = null, devis_id = null }) {
  if (!TYPES_DOC.includes(type)) return { error: `type invalide : ${type}` };
  if (!SENS_DOC.includes(sens)) return { error: `sens invalide : ${sens}` };
  if (type === 'facture' && !tiers_id) return { error: 'tiers requis pour une facture' };
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date invalide (AAAA-MM-JJ)' };
  const docs = await getAll('doc_commerciaux');
  const prefix = type === 'devis' ? 'DEV' : (sens === 'out' ? 'FA' : 'FRI');
  const tiersList = await getAll('tiers');
  const tiers = tiersList.find((t) => t.id === tiers_id) || null;
  const doc = {
    id: nouvelId(),
    type, sens,
    numero: numeroSuivant(prefix, docs),
    tiers_id: tiers_id || null,
    date,
    echeance: echeance || (tiers ? echeanceDepuisTiers(date, tiers) : date),
    devis_id: devis_id || null,
    lignes: (lignes || []).map((l) => ({
      catalogue_id: l.catalogue_id ?? null,
      description: String(l.description || ''),
      qty: Number(l.qty) || 0,
      prix_ht: Number(l.prix_ht) || 0,
      tva_taux: Number(l.tva_taux ?? 20),
      remise: Number(l.remise) || 0,
    })),
    totaux: calculerTotaux(lignes),
    statut: type === 'devis' ? 'brouillon' : (sens === 'out' ? 'brouillon' : 'recu'),
    pdf_ref: null,
    paiement: null,
    source: 'manuel',
    created_at: new Date().toISOString(),
  };
  await put('doc_commerciaux', doc);
  return { doc };
}

export async function modifierDocument(id, patch) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === id);
  if (!doc) return { error: 'document introuvable' };
  if (doc.statut === 'converti') return { error: 'un devis converti n\'est plus modifiable' };
  if (patch.lignes) {
    doc.lignes = patch.lignes;
    doc.totaux = calculerTotaux(patch.lignes);
  }
  for (const k of ['tiers_id', 'date', 'echeance', 'statut']) {
    if (patch[k] !== undefined) doc[k] = patch[k];
  }
  await put('doc_commerciaux', doc);
  return { doc };
}

// Suppression réservée aux brouillons non référencés (V-CNV-3 : un devis converti
// ne peut plus être supprimé, seulement consulté).
export async function supprimerDocument(id) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === id);
  if (!doc) return { error: 'document introuvable' };
  if (doc.statut !== 'brouillon') return { error: 'seul un brouillon peut être supprimé' };
  const autres = docs.filter((d) => d.devis_id === id);
  if (autres.length) return { error: 'document référencé par une facture' };
  await del('doc_commerciaux', id);
  return { ok: true };
}

export async function listerDocuments({ sens = null, type = null, statut = null, tiers_id = null } = {}) {
  const docs = await getAll('doc_commerciaux');
  return docs
    .filter((d) =>
      (!sens || d.sens === sens) &&
      (!type || d.type === type) &&
      (!statut || d.statut === statut) &&
      (!tiers_id || d.tiers_id === tiers_id))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// --- EF-62 : conversion devis -> facture out (V-CNV-1/2/3) ---

export async function convertirDevisEnFacture(devisId) {
  const docs = await getAll('doc_commerciaux');
  const devis = docs.find((d) => d.id === devisId);
  if (!devis || devis.type !== 'devis') return { error: 'devis introuvable' };
  if (devis.statut === 'converti') return { error: 'devis déjà converti' }; // V-CNV-3
  if (docs.some((d) => d.devis_id === devisId)) return { error: 'devis déjà converti' };
  const { doc } = await creerDocument({
    type: 'facture',
    sens: 'out',
    tiers_id: devis.tiers_id,
    date: new Date().toISOString().slice(0, 10),
    lignes: devis.lignes.map((l) => ({ ...l })),
    devis_id: devisId,
  });
  if (doc && doc.error) return doc;
  devis.statut = 'converti'; // V-CNV-2 : aucune écriture à ce stade
  await put('doc_commerciaux', devis);
  return { facture: doc, devis };
}

// --- Compta : helpers ---

async function compteParNumero(comptes, prefix) {
  const c = comptes.find((x) => String(x.numero || '') === prefix)
    || comptes.find((x) => String(x.numero || '').startsWith(prefix));
  return c ? c.id : null;
}

async function journalParCode(journaux, code) {
  const j = journaux.find((x) => x.code === code);
  return j ? j.id : null;
}

function exerciceActif(exercices, dateIso) {
  return (exercices || []).find((e) => e.date_debut <= dateIso && dateIso <= e.date_fin) || null;
}

async function ajouterEcriture(ecritures, base) {
  const e = { id: nouvelId(), etat: 'valide', tiers_id: null, ...base };
  await put('ecritures', e);
  ecritures.push(e);
  return e;
}

// --- EF-54 : validation d'une facture out -> écritures + stock (marchandises) ---

export async function validerFactureOut(docId) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === docId);
  if (!doc || doc.type !== 'facture' || doc.sens !== 'out') return { error: 'facture out introuvable' };
  if (doc.statut !== 'brouillon') return { error: 'facture déjà validée' };
  const [comptes, journaux, exercices, ecritures, catalogue] = await Promise.all([
    getAll('comptes'), getAll('journaux'), getAll('exercices'), getAll('ecritures'), getAll('catalogue'),
  ]);
  const journalId = await journalParCode(journaux, 'VTE');
  const exercice = exerciceActif(exercices, doc.date);
  const groupe = `doc:${doc.id}`;
  const compteTiers = await compteParNumero(comptes, '411');
  const compteTva = await compteParNumero(comptes, '4457');
  // une ligne de facture = produit HT au crédit sur le compte du catalogue (ou 707 par défaut)
  for (const l of doc.lignes) {
    const htLigne = Math.round((Number(l.qty) || 0) * (Number(l.prix_ht) || 0) * (1 - (Number(l.remise) || 0) / 100) * 100) / 100;
    const compteProduit = l.catalogue_id
      ? ((catalogue.find((c) => c.id === l.catalogue_id) || {}).compte_id || await compteParNumero(comptes, '707'))
      : await compteParNumero(comptes, '707');
    await ajouterEcriture(ecritures, {
      date: doc.date, journal_id: journalId, compte_id: compteProduit,
      libelle: `${doc.numero} — ${l.description}`, debit: 0, credit: htLigne,
      exercice_id: exercice ? exercice.id : null, tiers_id: doc.tiers_id,
      groupe_id: groupe, document_id: doc.id,
    });
  }
  const tva = doc.totaux.tva;
  if (tva > 0) {
    await ajouterEcriture(ecritures, {
      date: doc.date, journal_id: journalId, compte_id: compteTva,
      libelle: `${doc.numero} — TVA`, debit: 0, credit: tva,
      exercice_id: exercice ? exercice.id : null, tiers_id: doc.tiers_id,
      groupe_id: groupe, document_id: doc.id,
    });
  }
  await ajouterEcriture(ecritures, {
    date: doc.date, journal_id: journalId, compte_id: compteTiers,
    libelle: `${doc.numero} — Client`, debit: doc.totaux.ttc, credit: 0,
    exercice_id: exercice ? exercice.id : null, tiers_id: doc.tiers_id,
    groupe_id: groupe, document_id: doc.id,
  });
  doc.statut = 'envoye';
  await put('doc_commerciaux', doc);
  await decrementerStock(doc.lignes, catalogue);
  return { doc, nbEcritures: doc.lignes.length + (tva > 0 ? 2 : 1) };
}

// --- EF-63 : stock marchandises ---

export async function decrementerStock(lignes, catalogue) {
  for (const l of lignes || []) {
    if (!l.catalogue_id) continue;
    const p = (catalogue || await getAll('catalogue')).find((c) => c.id === l.catalogue_id);
    if (p && p.type === 'marchandise') {
      p.stock_qty = Math.max(0, (Number(p.stock_qty) || 0) - (Number(l.qty) || 0));
      await put('catalogue', p);
    }
  }
}

export async function incrementerStock(lignes, catalogue) {
  for (const l of lignes || []) {
    if (!l.catalogue_id) continue;
    const p = (catalogue || await getAll('catalogue')).find((c) => c.id === l.catalogue_id);
    if (p && p.type === 'marchandise') {
      p.stock_qty = (Number(p.stock_qty) || 0) + (Number(l.qty) || 0);
      await put('catalogue', p);
    }
  }
}

// --- EF-56 : paiement d'une facture in (virement SEPA préparé localement) ---

// Génère un pain.001 simplifié (virement SEPA credit transfer) — V-PAY-1.
// Le fichier est soumis via le propre canal de paiement de la banque du client ;
// Flow ne pousse AUCUN paiement via Powens (scope AIS-only, voir banque-powens.js).
export function genererPain001({ facture, tiers, compteBanque, reference }) {
  const montant = facture.totaux.ttc.toFixed(2);
  const iban = String((tiers && tiers.iban) || '').replace(/\s+/g, '');
  if (!/^\w{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) {
    return { error: 'IBAN du tiers invalide ou absent' };
  }
  const now = new Date().toISOString().slice(0, 19);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${reference || facture.numero}</MsgId>
      <CreDtTm>${now}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${reference || facture.numero}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <Cdtr>
        <Nm>${(tiers && tiers.nom) || 'Fournisseur'}</Nm>
        <PstlAdr><Ctry>FR</Ctry></PstlAdr>
      </Cdtr>
      <CdtrAcct><IBAN>${iban}</IBAN></CdtrAcct>
      <CdtrAgt><FinInstnId><BIC>${(tiers && tiers.bic) || ''}</BIC></FinInstnId></CdtrAgt>
      <CdtTrfTxInf>
        <PmtId><EndToEndId>${facture.numero}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">${montant}</InstdAmt></Amt>
        <RmtInf>${facture.numero} — ${compteBanque || ''}</RmtInf>
      </CdtTrfTxInf>
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>`;
  return { xml, montant: Number(montant) };
}

// Après confirmation de la banque : facture payée + écriture de règlement (401/512).
export async function enregistrerPaiementIn(docId, { date, montant, banqueRef = null }) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === docId);
  if (!doc || doc.type !== 'facture' || doc.sens !== 'in') return { error: 'facture in introuvable' };
  if (doc.statut === 'paye') return { error: 'facture déjà payée' };
  const [comptes, journaux, exercices, ecritures, catalogue] = await Promise.all([
    getAll('comptes'), getAll('journaux'), getAll('exercices'), getAll('ecritures'), getAll('catalogue'),
  ]);
  const journalId = await journalParCode(journaux, 'BQ');
  const exercice = exerciceActif(exercices, date);
  const compteFourn = await compteParNumero(comptes, '401');
  const compteBanque = await compteParNumero(comptes, '512');
  await ajouterEcriture(ecritures, {
    date, journal_id: journalId, compte_id: compteFourn,
    libelle: `Règlement ${doc.numero}`, debit: montant, credit: 0,
    exercice_id: exercice ? exercice.id : null, tiers_id: doc.tiers_id,
    groupe_id: `doc:${doc.id}`, document_id: doc.id,
  });
  await ajouterEcriture(ecritures, {
    date, journal_id: journalId, compte_id: compteBanque,
    libelle: `Règlement ${doc.numero}`, debit: 0, credit: montant,
    exercice_id: exercice ? exercice.id : null, tiers_id: doc.tiers_id,
    groupe_id: `doc:${doc.id}`, document_id: doc.id,
  });
  doc.statut = 'paye';
  doc.paiement = { date, montant, banque_ref: banqueRef };
  await put('doc_commerciaux', doc);
  await incrementerStock(doc.lignes, catalogue); // réception fournisseur
  return { doc };
}

// --- Relances (V-FACT-3) : échéance dépassée -> en_retard ; relances J+7 / J+15 ---

export function statutRelance(doc, todayIso) {
  if (doc.type !== 'facture' || doc.sens !== 'out') return doc.statut;
  if (doc.statut === 'paye' || doc.statut === 'brouillon') return doc.statut;
  const today = todayIso || new Date().toISOString().slice(0, 10);
  if (doc.echeance && doc.echeance < today) return 'en_retard';
  return doc.statut;
}

export function relancesDues(doc, todayIso) {
  const today = todayIso || new Date().toISOString().slice(0, 10);
  if (statutRelance(doc, today) !== 'en_retard') return [];
  const rel = (doc.relances || []);
  const dues = [];
  const e = new Date(`${doc.echeance}T00:00:00`);
  for (const delai of [7, 15]) {
    const d = new Date(e);
    d.setDate(d.getDate() + delai);
    const iso = d.toISOString().slice(0, 10);
    if (iso <= today && !rel.some((r) => r.delai === delai)) dues.push({ delai, date: iso });
  }
  return dues;
}

export async function enregistrerRelance(docId, { delai, date }) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === docId);
  if (!doc) return { error: 'document introuvable' };
  doc.relances = [...(doc.relances || []), { delai, date }];
  await put('doc_commerciaux', doc);
  return { doc };
}

// --- Rendu PDF (devis / facture) via le mini-générateur local ---

function ligneDoc(l) {
  const ht = (Number(l.qty) || 0) * (Number(l.prix_ht) || 0) * (1 - (Number(l.remise) || 0) / 100);
  return `${l.description} — Qté ${l.qty} × ${l.prix_ht.toFixed(2)} € HT (-${l.remise || 0} %) = ${ht.toFixed(2)} € HT (TVA ${l.tva_taux ?? 20} %)`;
}

export function documentVersPdfLines(doc, tiers, emetteur) {
  const titre = doc.type === 'devis' ? `Devis ${doc.numero}` : `Facture ${doc.numero}`;
  const lines = [
    { text: `Émetteur : ${emetteur || ''}`, bold: true },
    { text: `Tiers : ${(tiers && tiers.nom) || ''} ${(tiers && tiers.siret) || ''}` },
    { text: `Date : ${doc.date} — Échéance : ${doc.echeance || '—'}` },
    { text: '' },
    ...doc.lignes.map((l) => ({ text: ligneDoc(l) })),
    { text: '' },
    { text: `Total HT : ${doc.totaux.ht.toFixed(2)} €` },
    { text: `TVA : ${doc.totaux.tva.toFixed(2)} €` },
    { text: `Total TTC : ${doc.totaux.ttc.toFixed(2)} €`, bold: true },
  ];
  if (doc.devis_id) {
    const devis = (doc.devis_numero || null);
    lines.push({ text: '' });
    lines.push({ text: `Facture établie sur la base du devis ${devis || doc.devis_id}.` });
  }
  lines.push({ text: '' });
  lines.push({ text: 'Mentions légales : TVA non applicable, art. 293 B du CGI si franchise en base ; pénalités de retard au taux légal en vigueur.' });
  return { titre, lines };
}

export { labelNorm };
