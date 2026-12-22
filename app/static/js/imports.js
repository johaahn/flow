// Sessions d'import et relevés mensuels côté client (EF-32, IMP-1…IMP-11).
// Stocké en IndexedDB local (chiffré dans le blob de synchro) — zéro connaissance serveur.

import { getAll, put } from './db-local.js';
import { labelNorm, labelTokens, similariteTokens, SEUIL_FLOU } from './documents-store.js';
import { repartirEcriture } from './analytique.js';

export const TYPES_DOCUMENTS = ['releve_bancaire', 'facture_achat', 'note_frais', 'facture_vente'];
export const SOURCES = ['pdf', 'api_banque', 'api_facture'];

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

function periodeOf(dateIso) {
  return String(dateIso || '').slice(0, 7); // AAAA-MM
}

// --- Sessions d'import et relevés mensuels (IMP-1/2/5) ---

export async function creerSession({ type_document, source, reference = null, date = null }) {
  const session = {
    id: nouvelId(),
    type_document,
    source,
    reference, // nom/hash du fichier PDF ou id externe API
    date: date || new Date().toISOString().slice(0, 10),
    periode: periodeOf(date),
    statut: 'en_cours',
    created_at: new Date().toISOString(),
  };
  await put('sessions_import', session);
  await mettreAJourReleveMensuel(session);
  return session;
}

// Met à jour (ou crée) le relevé mensuel du type/période de la session (IMP-1).
export async function mettreAJourReleveMensuel(session) {
  const releves = await getAll('releves_mensuels');
  let releve = releves.find(
    (r) => r.type_document === session.type_document && r.periode === session.periode
  );
  if (!releve) {
    releve = {
      id: nouvelId(),
      type_document: session.type_document,
      periode: session.periode,
      session_id: session.id,
      nb_lignes_total: 0,
      nb_lignes_validees: 0,
      created_at: new Date().toISOString(),
    };
    await put('releves_mensuels', releve);
  } else {
    releve.session_id = session.id;
    await put('releves_mensuels', releve);
  }
  await recalculerReleveMensuel(releve.id);
  return releve;
}

// Recalcule les compteurs du relevé depuis les lignes (total / validées / restantes).
export async function recalculerReleveMensuel(releveId) {
  const releves = await getAll('releves_mensuels');
  const releve = releves.find((r) => r.id === releveId);
  if (!releve) return null;
  const lignes = await getAll('releve_lignes');
  let duReleve = lignes.filter((l) => l.session_id === releve.session_id);
  if (duReleve.length === 0) {
    duReleve = lignes.filter(
      (l) => l.type_document === releve.type_document && periodeOf(l.date) === releve.periode
    );
  }
  releve.nb_lignes_total = duReleve.length;
  releve.nb_lignes_validees = duReleve.filter((l) => l.statut === 'valide').length;
  releve.nb_lignes_restantes = releve.nb_lignes_total - releve.nb_lignes_validees;
  releve.statut = releve.nb_lignes_restantes === 0 ? 'solde' : 'en_cours';
  await put('releves_mensuels', releve);
  return releve;
}

// Liste les relevés mensuels avec leur indicateur « reste à valider » (IMP-2).
export async function listerRelevesMensuels(typeDocument = null) {
  let releves = await getAll('releves_mensuels');
  if (typeDocument) releves = releves.filter((r) => r.type_document === typeDocument);
  for (const r of releves) await recalculerReleveMensuel(r.id);
  return getAll('releves_mensuels');
}

// Groupes de lignes (groupe_id) dont la somme des montants n'est pas nulle :
// mis en évidence dans l'IHM tant que le groupe n'est pas équilibré (écriture valide).
export function groupesDesequilibres(lignes) {
  const sommes = new Map();
  for (const l of lignes || []) {
    if (!l.groupe_id) continue;
    sommes.set(l.groupe_id, (sommes.get(l.groupe_id) || 0) + (Number(l.montant) || 0));
  }
  return new Set([...sommes.entries()].filter(([, s]) => Math.abs(s) > 0.005).map(([g]) => g));
}

// Écritures liées à un groupe (facture/note) : filtre + surlignage dans la vue Écritures.
export function ecrituresDuGroupe(ecritures, groupeId) {
  if (!groupeId) return [];
  return (ecritures || []).filter((e) => e.groupe_id === groupeId);
}

// Validation d'une ligne : IMP-5 (le statut passe à 'valide', le compteur du relevé est
// recalculé par l'appelant via recalculerReleveMensuel / listerRelevesMensuels).
export async function validerLigne(ligneId) {
  const lignes = await getAll('releve_lignes');
  const ligne = lignes.find((l) => l.id === ligneId);
  if (!ligne) return { error: 'ligne introuvable' };
  ligne.statut = 'valide';
  await put('releve_lignes', ligne);
  return { ligne };
}

// --- Apprentissage 2D compte + tiers depuis le JSON d'entrée (IMP-9/10) ---

// Normalise le contenu d'entrée (JSON facture ou ligne bancaire) : libellé, sinon
// fournisseur/émetteur, sinon SIREN (chiffres uniquement).
export function contenuNorm(donnees) {
  if (!donnees || typeof donnees !== 'object') return '';
  for (const cle of ['libelle', 'label', 'fournisseur', 'emetteur', 'nom', 'tiers']) {
    if (donnees[cle]) return labelNorm(String(donnees[cle]));
  }
  const siret = String(donnees.siren || donnees.siret || '');
  return siret.replace(/\D/g, '');
}

// Proposition 2D : (contenu normalisé -> compte_id, tiers_id), fréquence = confiance.
export async function proposerCompteEtTiers(donneesJson) {
  const donnees = typeof donneesJson === 'string' ? JSON.parse(donneesJson || '{}') : (donneesJson || {});
  const norm = contenuNorm(donnees);
  const vide = { compte_id: null, confiance: 0, tiers_id: null, confiance_tiers: 0 };
  if (!norm) return vide;
  const apprentissages = await getAll('apprentissage');
  const exact = apprentissages.filter((a) => a.label_norm === norm);
  const total = exact.reduce((s, a) => s + a.nb, 0);
  if (exact.length) {
    exact.sort((a, b) => b.nb - a.nb);
    const best = exact[0];
    return {
      compte_id: best.compte_id,
      confiance: total ? best.nb / total : 0.5,
      tiers_id: best.tiers_id ?? null,
      confiance_tiers: best.tiers_id != null && total ? best.nb / total : 0,
    };
  }
  // correspondance floue par tokens (permutations, chiffres, ponctuation)
  const tokens = labelTokens(donnees.libelle || donnees.label || norm);
  if (tokens.length) {
    const scores = new Map();
    let total = 0;
    for (const a of apprentissages) {
      const sim = similariteTokens(tokens, labelTokens(a.label_norm));
      if (sim < SEUIL_FLOU) continue;
      scores.set(a.compte_id, (scores.get(a.compte_id) || 0) + a.nb * sim);
      total += a.nb;
    }
    if (scores.size) {
      const compteId = [...scores.entries()].sort((x, y) => y[1] - x[1])[0][0];
      const best = apprentissages
        .filter((a) => a.compte_id === compteId)
        .sort((x, y) => y.nb - x.nb)[0];
      const confiance = total ? Math.min(1, scores.get(compteId) / total) : 0;
      return {
        compte_id: compteId,
        confiance,
        tiers_id: best.tiers_id ?? null,
        confiance_tiers: best.tiers_id != null ? confiance : 0,
      };
    }
  }
  return vide;
}

// Correction opérateur réinjectée (IMP-10) : paire (contenu -> compte, tiers) servie
// telle quelle à la prochaine facture/ligne du même fournisseur/contenu.
export async function enregistrerApprentissage2d(libelle, compteId, tiersId = null) {
  const norm = labelNorm(libelle);
  if (!norm || !compteId) return;
  const tous = await getAll('apprentissage');
  const existant = tous.find(
    (a) => a.label_norm === norm && a.compte_id === compteId && (a.tiers_id ?? null) === tiersId
  );
  if (existant) {
    existant.nb += 1;
    existant.updated_at = new Date().toISOString();
    await put('apprentissage', existant);
  } else {
    await put('apprentissage', {
      id: nouvelId(),
      label_norm: norm, compte_id: compteId, tiers_id: tiersId, nb: 1,
      updated_at: new Date().toISOString(),
    });
  }
}

// --- EF-75 : import PDF initié par client / expert-comptable / comptable ---
// Listing de toutes les sessions d'import avec % d'écritures validées, pièces
// de chaque session, affectation d'un compte analytique par pièce et retour de
// validité de la reconnaissance OCR/LLM. Tout reste côté client (chiffré).

// Liste toutes les sessions d'import avec leurs statistiques (pièces, proposées,
// validées, % validées). Le % est visible par l'expert-comptable comme par le client.
export async function listerSessionsAvecStats() {
  const sessions = await getAll('sessions_import');
  const lignes = await getAll('releve_lignes');
  const out = [];
  for (const s of sessions) {
    const duSession = lignes.filter((l) => l.session_id === s.id);
    const nbPieces = new Set(duSession.map((l) => l.document_id).filter(Boolean)).size;
    const nbProposees = duSession.length;
    const nbValidees = duSession.filter((l) => l.statut === 'valide').length;
    out.push({
      ...s,
      nb_pieces: nbPieces,
      nb_proposees: nbProposees,
      nb_validees: nbValidees,
      pct_validees: nbProposees ? Math.round((nbValidees / nbProposees) * 100) : null,
    });
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

// Pièces (documents) d'une session, avec leurs lignes agrégées et les champs EF-75
// (compte analytique, avis sur la reconnaissance).
export async function piecesDeSession(sessionId) {
  const lignes = (await getAll('releve_lignes')).filter((l) => l.session_id === sessionId);
  const docs = await getAll('documents');
  const parDoc = new Map();
  for (const l of lignes) {
    if (!l.document_id) continue;
    if (!parDoc.has(l.document_id)) parDoc.set(l.document_id, []);
    parDoc.get(l.document_id).push(l);
  }
  const pieces = [];
  for (const [docId, lignesDoc] of parDoc) {
    const doc = docs.find((d) => d.id === docId) || { id: docId, filename: `document-${docId}`, fournisseur: '' };
    pieces.push({
      document: doc,
      nb_lignes: lignesDoc.length,
      montant_total: lignesDoc.reduce((s, l) => s + Math.abs(Number(l.montant) || 0), 0),
      fournisseur: doc.fournisseur || lignesDoc[0]?.fournisseur || '',
      section_analytique_id: doc.section_analytique_id ?? null,
      reco_statut: doc.reco_statut || null,
      reco_montant_corrige: doc.reco_montant_corrige ?? null,
      reco_fournisseur_corrige: doc.reco_fournisseur_corrige || null,
      reco_commentaire: doc.reco_commentaire || '',
    });
  }
  return pieces;
}

// Affecte un compte analytique à une pièce (liste des sections EF-74).
export async function affecterSectionAnalytiquePiece(documentId, sectionId) {
  const docs = await getAll('documents');
  const doc = docs.find((d) => d.id === documentId);
  if (!doc) return { error: 'pièce introuvable' };
  doc.section_analytique_id = sectionId || null;
  doc.updated_at = new Date().toISOString();
  await put('documents', doc);
  return { document: doc };
}

// Retour de validité de la reconnaissance (montant/fournisseur bien reconnus ou non),
// avec éventuellement une correction manuelle. statut = 'valide' | 'a_revoir'.
export async function avisReconnaissancePiece(documentId, { statut, montant_corrige = null, fournisseur_corrige = null, commentaire = '' }) {
  if (!['valide', 'a_revoir'].includes(statut)) return { error: "statut attendu : 'valide' ou 'a_revoir'" };
  const docs = await getAll('documents');
  const doc = docs.find((d) => d.id === documentId);
  if (!doc) return { error: 'pièce introuvable' };
  doc.reco_statut = statut;
  doc.reco_montant_corrige = montant_corrige;
  doc.reco_fournisseur_corrige = fournisseur_corrige || null;
  doc.reco_commentaire = String(commentaire || '');
  doc.updated_at = new Date().toISOString();
  await put('documents', doc);
  return { document: doc };
}

// Propage le compte analytique de la pièce sur l'écriture créée à la validation (EF-75 :
// la répartition de la pièce est reprise sur les écritures proposées correspondantes).
export async function repartitionPiecePourEcriture(documentId, ecritureId) {
  if (!documentId || !ecritureId) return null;
  const docs = await getAll('documents');
  const doc = docs.find((d) => d.id === documentId);
  if (!doc || !doc.section_analytique_id) return null;
  return repartirEcriture(ecritureId, [{ section_id: doc.section_analytique_id, pourcentage: 100 }]);
}
