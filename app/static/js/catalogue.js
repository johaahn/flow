// MVP rôle client (EF-53, EF-63) — catalogue produits/services (modèle Pennylane :
// type service/marchandise, prix HT, taux TVA, unité, compte ; marchandises avec
// stock suivi en quantité). 100 % local (chiffré dans le blob de synchro).

import { getAll, put, del } from './db-local.js';
import { labelNorm } from './documents-store.js';

export const TYPES_PRODUIT = ['service', 'marchandise'];

const nouvelId = () => Date.now() + Math.floor(Math.random() * 1e6);

// --- CRUD (V-CAT-1) ---

export async function creerProduit({ type, nom, description = '', prix_ht = 0, prix_achat = null, tva_taux = 20, unite = 'unité', devise = 'EUR', compte_id = null, stock_qty = null, stock_alerte = null }) {
  if (!TYPES_PRODUIT.includes(type)) return { error: `type invalide : ${type}` };
  nom = String(nom || '').trim();
  if (!nom) return { error: 'nom vide' };
  const tous = await getAll('catalogue');
  const norm = labelNorm(nom);
  const existant = tous.find((p) => p.nom_norm === norm && !p.archive);
  if (existant) return { error: 'un produit actif porte déjà ce nom', produit: existant };
  const produit = {
    id: nouvelId(),
    type, nom, nom_norm: norm,
    description,
    prix_ht: Number(prix_ht) || 0,
    prix_achat: prix_achat === null ? null : (Number(prix_achat) || 0),
    tva_taux: Number(tva_taux),
    unite, devise,
    compte_id: compte_id || null,
    // le stock n'a de sens que pour les marchandises (EF-63)
    stock_qty: type === 'marchandise' ? (Number(stock_qty) || 0) : null,
    stock_alerte: type === 'marchandise' ? (stock_alerte === null ? null : Number(stock_alerte)) : null,
    archive: false,
    created_at: new Date().toISOString(),
  };
  await put('catalogue', produit);
  return { produit, created: true };
}

export async function modifierProduit(id, patch) {
  const tous = await getAll('catalogue');
  const p = tous.find((x) => x.id === id);
  if (!p) return { error: 'produit introuvable' };
  if (patch.nom !== undefined) {
    const nom = String(patch.nom || '').trim();
    if (!nom) return { error: 'nom vide' };
    p.nom = nom;
    p.nom_norm = labelNorm(nom);
  }
  for (const k of ['description', 'prix_ht', 'prix_achat', 'tva_taux', 'unite', 'devise', 'compte_id', 'stock_qty', 'stock_alerte', 'type']) {
    if (patch[k] !== undefined) p[k] = patch[k];
  }
  if (p.type !== 'marchandise') { p.stock_qty = null; p.stock_alerte = null; }
  await put('catalogue', p);
  return { produit: p };
}

// V-CAT-2 : un produit déjà utilisé dans un document ne peut pas être supprimé,
// seulement archivé (règle Pennylane).
export async function supprimerProduit(id) {
  const tous = await getAll('catalogue');
  if (!tous.find((p) => p.id === id)) return { error: 'produit introuvable' };
  const docs = await getAll('doc_commerciaux');
  const utilise = docs.some((d) => (d.lignes || []).some((l) => l.catalogue_id === id));
  if (utilise) return { error: 'produit utilisé dans un document : archiver plutôt que supprimer' };
  await del('catalogue', id);
  return { ok: true };
}

export async function archiverProduit(id) {
  const tous = await getAll('catalogue');
  const p = tous.find((x) => x.id === id);
  if (!p) return { error: 'produit introuvable' };
  p.archive = true;
  await put('catalogue', p);
  return { produit: p };
}

export async function listerProduits({ type = null, inclureArchives = false } = {}) {
  const tous = await getAll('catalogue');
  return tous
    .filter((p) => (!type || p.type === type) && (inclureArchives || !p.archive))
    .sort((a, b) => a.nom.localeCompare(b.nom));
}

// V-STK-2 : marchandises sous le seuil d'alerte (dashboard).
export async function alertesStock() {
  const tous = await getAll('catalogue');
  return tous.filter((p) =>
    !p.archive && p.type === 'marchandise' &&
    p.stock_alerte !== null && p.stock_alerte !== undefined &&
    (Number(p.stock_qty) || 0) <= p.stock_alerte);
}
