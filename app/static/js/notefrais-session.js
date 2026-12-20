// Notes de frais « session » du salarié (rôle « salarie ») — workflow :
//   brouillon : le salarié dépose ses justificatifs (PDF/PNG/JPEG conservés dans
//               pieces_nf, accessibles tout au long de la vie de la note), édite
//               le HT/TTC de chaque ligne, ajoute une indication (ex. « trajet du
//               23/05 et 24/05 ») et un compte analytique, ou ajoute des frais
//               forfaitaires (indemnités kilométriques, panier repas) calculés selon
//               le barème/forfaits configurés par le client ou l'expert (config_nf).
//   -> « Valider » : la session passe « soumis » et une proposition d'écriture est
//      lancée PAR LIGNE (insert_ecriture 6xx + TVA 4456 au débit, crédit 421/455),
//      en prenant en compte l'indication (libellé) et le compte analytique.
//   -> le client approuve : « approuve » = visible de la compta (propositions
//      validables par l'expert-comptable dans l'onglet Propositions).
//   -> l'expert valide les écritures : la session passe « traite ».
// Le salarié ne voit JAMAIS l'écriture comptable (rôle sans onglet Écritures).
// Zéro connaissance serveur : tout vit en IndexedDB local, chiffré dans le blob.

import { getAll, put, del } from './db-local.js';
import { sha256File, enregistrerApprentissage } from './documents-store.js';
import { creerProposition } from './propositions.js';

export const STATUTS_SESSION = ['brouillon', 'soumis', 'approuve', 'refuse', 'traite'];
export const TYPES_LIGNE = ['justificatif', 'km', 'panier'];
export const CATEGORIES = ['peage', 'restaurant', 'escota', 'hebergement', 'transport', 'autre'];

// Compte de charge PCG par catégorie (déplacements 6251, repas 6254, repli 625).
const COMPTE_CHARGE_PAR_CATEGORIE = {
  peage: '6251', escota: '6251', transport: '6251', hebergement: '6251',
  restaurant: '6254', panier: '6254', km: '6251', autre: '625',
};

const nouvelId = () => Date.now() + Math.floor(Math.random() * 1e6);
const maintenant = () => new Date().toISOString();
const arrondi = (v) => Math.round(Number(v) * 100) / 100;

// ---------------------------------------------------------------------------
// Configuration des forfaits / barème kilométrique (configurable client/expert)
// ---------------------------------------------------------------------------

export const CONFIG_NF_DEFAUT = {
  id: 'config',
  // Barème kilométrique : taux €/km par puissance fiscale (configurable).
  bareme_km: [
    { cv: '3 CV', eur_km: 0.60 },
    { cv: '4 CV', eur_km: 0.65 },
    { cv: '5 CV', eur_km: 0.70 },
    { cv: '6 CV', eur_km: 0.75 },
    { cv: '7 CV et +', eur_km: 0.80 },
  ],
  // Panier repas : montant unitaire HT et taux de TVA (configurables).
  panier_repas_ht: 15.0,
  panier_repas_tva: 10,
  updated_at: null,
};

export async function getConfigNF() {
  const tous = await getAll('config_nf');
  const cfg = tous.find((c) => c.id === 'config');
  return cfg || { ...CONFIG_NF_DEFAUT };
}

export async function saveConfigNF(cfg) {
  const propre = { ...CONFIG_NF_DEFAUT, ...cfg, id: 'config', updated_at: maintenant() };
  propre.bareme_km = (propre.bareme_km || [])
    .filter((b) => b.cv)
    .map((b) => ({ cv: String(b.cv), eur_km: Number(b.eur_km) || 0 }));
  propre.panier_repas_ht = Number(propre.panier_repas_ht) || 0;
  propre.panier_repas_tva = Number(propre.panier_repas_tva) || 0;
  await put('config_nf', propre);
  return { ok: true, config: propre };
}

// Calcule HT/TTC d'une ligne forfaitaire selon la config (barème/forfaits).
export function calculerForfait(type, { km = 0, cv = '', nb = 0 }, config) {
  if (type === 'km') {
    const ligne = (config.bareme_km || []).find((b) => b.cv === cv)
      || (config.bareme_km || [])[0] || { eur_km: 0 };
    const ht = arrondi(Number(km) * ligne.eur_km);
    return { montant_ht: ht, montant_ttc: ht, tva_taux: 0, bareme_km: ligne.eur_km, cv };
  }
  if (type === 'panier') {
    const ht = arrondi(Number(nb) * Number(config.panier_repas_ht || 0));
    const taux = Number(config.panier_repas_tva ?? 10);
    const ttc = arrondi(ht * (1 + taux / 100));
    return { montant_ht: ht, montant_ttc: ttc, tva_taux: taux, nb: Number(nb) || 0 };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sessions de notes de frais
// ---------------------------------------------------------------------------

export async function creerSession({ user_id, tiers_id = null, titre = '' }) {
  if (!user_id) return { error: 'utilisateur requis' };
  const session = {
    id: nouvelId(),
    user_id,
    tiers_id,
    titre: String(titre || '').trim() || `Note de frais ${new Date().toISOString().slice(0, 10)}`,
    statut: 'brouillon',
    lignes: [],
    total_ht: 0, total_tva: 0, total_ttc: 0,
    proposition_ids: [],
    approuve_par: null, approuve_at: null, traite_at: null, refuse_motif: null,
    created_at: maintenant(),
    updated_at: maintenant(),
  };
  await put('sessions_nf', session);
  return { session };
}

export async function getSession(id) {
  const toutes = await getAll('sessions_nf');
  return toutes.find((s) => s.id === id) || null;
}

// Uniquement les notes de frais DU salarié connecté.
export async function listerSessionsSalarie(user_id) {
  const toutes = await getAll('sessions_nf');
  return toutes
    .filter((s) => s.user_id === user_id)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

// Toutes les sessions (vue client pour approbation / vue compta).
export async function listerSessions({ statut = null } = {}) {
  const toutes = await getAll('sessions_nf');
  return toutes
    .filter((s) => !statut || s.statut === statut)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export function totauxSession(session) {
  const ht = arrondi((session.lignes || []).reduce((s, l) => s + (Number(l.montant_ht) || 0), 0));
  const ttc = arrondi((session.lignes || []).reduce((s, l) => s + (Number(l.montant_ttc) || 0), 0));
  return { total_ht: ht, total_tva: arrondi(ttc - ht), total_ttc: ttc };
}

async function majSession(session) {
  Object.assign(session, totauxSession(session), { updated_at: maintenant() });
  await put('sessions_nf', session);
  return session;
}

// ---------------------------------------------------------------------------
// Lignes (brouillon uniquement éditable)
// ---------------------------------------------------------------------------

export function nouvelleLigne(patch = {}) {
  return {
    id: nouvelId(),
    type: patch.type || 'justificatif',
    categorie: patch.categorie || 'autre',
    date: patch.date || new Date().toISOString().slice(0, 10),
    montant_ht: Number(patch.montant_ht) || 0,
    montant_ttc: Number(patch.montant_ttc) || 0,
    tva_taux: Number(patch.tva_taux ?? 20),
    km: patch.km ?? null,
    cv: patch.cv || '',
    bareme_km: patch.bareme_km ?? null,
    nb: patch.nb ?? null,
    indication: String(patch.indication || ''),
    section_analytique_id: patch.section_analytique_id ?? null,
    piece_id: patch.piece_id ?? null,
    photo_hash: patch.photo_hash ?? null,
  };
}

export async function ajouterLigne(sessionId, ligne) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'brouillon') return { error: 'session non modifiable (déjà soumise)' };
  if (!TYPES_LIGNE.includes(ligne.type)) return { error: 'type de ligne invalide' };
  session.lignes.push(nouvelleLigne(ligne));
  await majSession(session);
  return { session, ligne: session.lignes[session.lignes.length - 1] };
}

// Le salarié peut modifier HT/TTC, l'indication, le compte analytique...
export async function modifierLigne(sessionId, ligneId, patch) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'brouillon') return { error: 'session non modifiable (déjà soumise)' };
  const ligne = (session.lignes || []).find((l) => l.id === ligneId);
  if (!ligne) return { error: 'ligne introuvable' };
  const interdit = ['id', 'type', 'piece_id', 'photo_hash'];
  for (const k of Object.keys(patch)) {
    if (interdit.includes(k)) continue;
    ligne[k] = patch[k];
  }
  if (patch.montant_ht !== undefined) ligne.montant_ht = Number(patch.montant_ht) || 0;
  if (patch.montant_ttc !== undefined) ligne.montant_ttc = Number(patch.montant_ttc) || 0;
  if (patch.tva_taux !== undefined) ligne.tva_taux = Number(patch.tva_taux) || 0;
  if (patch.indication !== undefined) ligne.indication = String(patch.indication);
  if (patch.section_analytique_id !== undefined) ligne.section_analytique_id = patch.section_analytique_id || null;
  await majSession(session);
  return { session, ligne };
}

export async function supprimerLigne(sessionId, ligneId) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'brouillon') return { error: 'session non modifiable (déjà soumise)' };
  const ligne = (session.lignes || []).find((l) => l.id === ligneId);
  if (ligne && ligne.piece_id) await del('pieces_nf', ligne.piece_id).catch(() => {});
  session.lignes = (session.lignes || []).filter((l) => l.id !== ligneId);
  await majSession(session);
  return { session };
}

// ---------------------------------------------------------------------------
// Pièces justificatives : PDF/PNG/JPEG conservées (bytes en IndexedDB local,
// chiffré dans le blob de synchro) et accessibles tout au long de la note.
// ---------------------------------------------------------------------------

const TYPES_PIECE_OK = ['application/pdf', 'image/png', 'image/jpeg'];

export async function joindrePiece(sessionId, ligneId, file) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'brouillon') return { error: 'session non modifiable (déjà soumise)' };
  const ligne = (session.lignes || []).find((l) => l.id === ligneId);
  if (!ligne) return { error: 'ligne introuvable' };
  let type = file.type || '';
  if (!type) {
    const n = (file.name || '').toLowerCase();
    if (n.endsWith('.pdf')) type = 'application/pdf';
    else if (n.endsWith('.png')) type = 'image/png';
    else if (n.endsWith('.jpg') || n.endsWith('.jpeg')) type = 'image/jpeg';
  }
  if (!TYPES_PIECE_OK.includes(type)) return { error: 'format non pris en charge (PDF, PNG, JPEG uniquement)' };
  const bytes = await file.arrayBuffer();
  const hash = await sha256File(file);
  const toutes = await getAll('pieces_nf');
  if (toutes.some((p) => p.hash === hash)) {
    return { error: 'pièce justificative déjà jointe (doublon)', piece: toutes.find((p) => p.hash === hash) };
  }
  const piece = {
    id: nouvelId(), session_id: sessionId, ligne_id: ligneId,
    nom: file.name || 'justificatif', type, taille: bytes.byteLength,
    bytes, hash, created_at: maintenant(),
  };
  await put('pieces_nf', piece);
  ligne.piece_id = piece.id;
  ligne.photo_hash = hash;
  await majSession(session);
  return { session, ligne, piece };
}

export async function getPiece(pieceId) {
  const toutes = await getAll('pieces_nf');
  return toutes.find((p) => p.id === pieceId) || null;
}

export async function listerPiecesSession(sessionId) {
  const toutes = await getAll('pieces_nf');
  return toutes.filter((p) => p.session_id === sessionId);
}

// ---------------------------------------------------------------------------
// Workflow : soumission -> propositions d'écriture PAR LIGNE (indication prise
// en compte dans le libellé, compte analytique porté par l'action).
// ---------------------------------------------------------------------------

async function compteParNumero(comptes, prefix) {
  const c = comptes.find((x) => String(x.numero || '') === prefix)
    || comptes.find((x) => String(x.numero || '').startsWith(prefix));
  return c ? c.id : null;
}

export async function soumettreSession(sessionId) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'brouillon') return { error: 'session déjà soumise' };
  if (!(session.lignes || []).length) return { error: 'aucune ligne à soumettre' };
  const sansMontant = (session.lignes || []).filter((l) => !(Number(l.montant_ttc) > 0));
  if (sansMontant.length) return { error: `montant TTC requis sur ${sansMontant.length} ligne(s)` };
  const [comptes, journaux, tiersList] = await Promise.all([
    getAll('comptes'), getAll('journaux'), getAll('tiers'),
  ]);
  const journal = journaux.find((j) => j.code === 'ACH') || journaux[0] || null;
  const tiers = tiersList.find((t) => t.id === session.tiers_id) || null;
  const compteTiers = (tiers && tiers.compte_aux)
    ? (await compteParNumero(comptes, String(tiers.compte_aux).slice(0, 3))) || await compteParNumero(comptes, '421')
    : await compteParNumero(comptes, '421');
  const propositionIds = [];
  for (const ligne of session.lignes) {
    const ht = Number(ligne.montant_ht) || 0;
    const ttc = Number(ligne.montant_ttc) || 0;
    const taux = Number(ligne.tva_taux) || 0;
    const tva = arrondi(ttc - ht);
    const prefix = COMPTE_CHARGE_PAR_CATEGORIE[ligne.categorie] || '625';
    const compteCharge = await compteParNumero(comptes, prefix);
    const libelleBase = `${ligne.categorie || 'frais'} ${ligne.date || ''}`;
    const libelle = ligne.indication ? `${libelleBase} — ${ligne.indication}` : libelleBase;
    const pieceRef = `nf:${session.id}:${ligne.id}`;
    const actions = [
      { op: 'insert_ecriture', data: { date: ligne.date, journal: journal ? journal.code : '', libelle, commentaire: ligne.indication || '', debit: ht, credit: 0, compte_id: compteCharge, tiers_id: session.tiers_id, piece_ref: pieceRef, piece_hash: ligne.photo_hash || null, note_frais_id: session.id, section_analytique_id: ligne.section_analytique_id || null, indication: ligne.indication || '' }, justification: `Note de frais salarié — ligne ${ligne.categorie}${ligne.indication ? ` (${ligne.indication})` : ''}` },
    ];
    if (tva > 0) {
      actions.push({ op: 'insert_ecriture', data: { date: ligne.date, journal: journal ? journal.code : '', libelle: `${libelle} — TVA ${taux} %`, commentaire: ligne.indication || '', debit: tva, credit: 0, compte_id: await compteParNumero(comptes, '4456'), tiers_id: session.tiers_id, piece_ref: pieceRef, piece_hash: ligne.photo_hash || null, note_frais_id: session.id, section_analytique_id: ligne.section_analytique_id || null }, justification: 'TVA récupérable sur note de frais' });
    }
    actions.push({ op: 'insert_ecriture', data: { date: ligne.date, journal: journal ? journal.code : '', libelle: `${libelle} — Remboursement salarié`, commentaire: ligne.indication || '', debit: 0, credit: ttc, compte_id: compteTiers, tiers_id: session.tiers_id, piece_ref: pieceRef, piece_hash: ligne.photo_hash || null, note_frais_id: session.id, section_analytique_id: ligne.section_analytique_id || null }, justification: 'Remboursement du salarié (421/455)' });
    const prop = await creerProposition({
      session_id: `nf:${session.id}`,
      groupe_id: pieceRef,
      type_document: 'note_frais',
      source: 'notefrais-session',
      actions,
      piece_hash: ligne.photo_hash || null,
    });
    propositionIds.push(prop.id);
  }
  session.statut = 'soumis';
  session.proposition_ids = propositionIds;
  session.soumis_at = maintenant();
  await majSession(session);
  return { session, nbPropositions: propositionIds.length };
}

// Injecte les lignes de la note dans l'apprentissage libellé -> compte : l'outil
// de prédiction d'écriture (proposerCompte + historique FEC du LLM) retrouve alors
// les comptes habituels des notes de frais (péage -> 6251, restaurant -> 6254...).
export async function injecterSessionDansApprentissage(sessionId) {
  const toutes = await getAll('actions_proposees');
  const props = toutes.filter((p) => p.session_id === `nf:${sessionId}`);
  let nb = 0;
  for (const p of props) {
    for (const a of (p.actions || [])) {
      if (a.op !== 'insert_ecriture') continue;
      const d = a.data || {};
      if (!(Number(d.debit) > 0) || !d.compte_id || !d.libelle) continue;
      await enregistrerApprentissage(d.libelle, d.compte_id);
      nb += 1;
    }
  }
  return { nb };
}

// Le client approuve : la note devient visible de la compta (propositions
// validables par l'expert-comptable dans l'onglet Propositions) et ses lignes
// sont injectées dans l'outil de prédiction d'écriture.
export async function approuverSession(sessionId, { user = null } = {}) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'soumis') return { error: 'seule une note soumise peut être approuvée' };
  session.statut = 'approuve';
  session.approuve_par = user;
  session.approuve_at = maintenant();
  await majSession(session);
  const injection = await injecterSessionDansApprentissage(sessionId);
  return { session, injecte: injection.nb };
}

export async function refuserSession(sessionId, motif = '') {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'soumis') return { error: 'seule une note soumise peut être refusée' };
  session.statut = 'refuse';
  session.refuse_motif = String(motif || '');
  await majSession(session);
  return { session };
}

// Appelé quand l'expert-comptable a validé les écritures de la note.
export async function marquerTraitee(sessionId) {
  const session = await getSession(sessionId);
  if (!session) return { error: 'session introuvable' };
  if (session.statut !== 'approuve') return { error: 'la note doit être approuvée avant traitement' };
  session.statut = 'traite';
  session.traite_at = maintenant();
  await majSession(session);
  return { session };
}
