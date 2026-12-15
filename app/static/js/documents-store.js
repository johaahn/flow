// Pipeline pièces jointes côté client (EF-20/21/22, zéro connaissance) :
// - hash SHA-256 du fichier PDF -> détection DUPLICATA (même pièce remise)
// - date + montant + fournisseur identiques -> DOUBLON (écriture régénérée)
// - apprentissage libellé normalisé -> compte (proposition avec confiance)
// Tout vit en local (IndexedDB), donc chiffré dans le blob de synchro.

import { getAll, put } from './db-local.js';

export async function sha256File(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function labelNorm(s) {
  return (s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// --- Détection ---

export function findDuplicata(pieceHash, ecritures) {
  return ecritures.some((e) => e.piece_hash && e.piece_hash === pieceHash);
}

export function findDoublon(date, montant, fournisseur, ecritures) {
  const f = labelNorm(fournisseur);
  return ecritures.some((e) =>
    e.date === date &&
    Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0) - Math.abs(montant)) < 0.005 &&
    (labelNorm(e.fournisseur || '') === f || labelNorm(e.libelle || '').includes(f))
  );
}

// --- Apprentissage libellé -> compte ---

export async function proposerCompte(libelle, compteIdActuel = null) {
  const apprentissages = await getAll('apprentissage');
  const norm = labelNorm(libelle);
  const exact = apprentissages.filter((a) => a.label_norm === norm);
  const total = exact.reduce((s, a) => s + a.nb, 0);
  if (exact.length) {
    exact.sort((a, b) => b.nb - a.nb);
    return { compte_id: exact[0].compte_id, confiance: total ? exact[0].nb / total : 0.5 };
  }
  // correspondance floue (sous-chaîne)
  const flou = apprentissages.filter((a) => norm.includes(a.label_norm) || a.label_norm.includes(norm));
  if (flou.length) {
    flou.sort((a, b) => b.nb - a.nb);
    return { compte_id: flou[0].compte_id, confiance: 0.3 };
  }
  return { compte_id: compteIdActuel, confiance: 0 };
}

export async function enregistrerApprentissage(libelle, compteId) {
  if (!compteId) return;
  const norm = labelNorm(libelle);
  if (!norm) return;
  const tous = await getAll('apprentissage');
  const existant = tous.find((a) => a.label_norm === norm && a.compte_id === compteId);
  if (existant) {
    existant.nb += 1;
    existant.updated_at = new Date().toISOString();
    await put('apprentissage', existant);
  } else {
    await put('apprentissage', {
      id: Date.now() + Math.floor(Math.random() * 1e6),
      label_norm: norm, compte_id: compteId, nb: 1,
      updated_at: new Date().toISOString(),
    });
  }
}

// --- Documents ---

export async function ajouterDocument({ filename, fournisseur, hash, contenu }) {
  const docs = await getAll('documents');
  const existant = docs.find((d) => d.hash === hash);
  if (existant) return { document: existant, dejaConnu: true };
  const doc = {
    id: Date.now() + Math.floor(Math.random() * 1e6),
    filename, fournisseur: fournisseur || '', hash,
    contenu: contenu || null,
    created_at: new Date().toISOString(),
  };
  await put('documents', doc);
  return { document: doc, dejaConnu: false };
}

export async function documentsDuFournisseur(fournisseur) {
  const docs = await getAll('documents');
  const f = labelNorm(fournisseur);
  return docs.filter((d) => labelNorm(d.fournisseur || d.filename || '') === f || labelNorm(d.filename || '').includes(f));
}

export async function ecrituresLiees(compteId) {
  const ecritures = await getAll('ecritures');
  return ecritures.filter((e) => e.compte_id === compteId && e.document_id);
}
