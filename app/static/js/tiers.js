// Tiers côté client (EF-33) : fournisseurs, clients, salariés, actionnaires.
// Tout vit en IndexedDB local (chiffré dans le blob de synchro) — le serveur ne voit rien.

import { getAll, put, del } from './db-local.js';
import { labelNorm } from './documents-store.js';

export const TYPES_TIERS = ['fournisseur', 'client', 'salarie', 'actionnaire'];

const ETATS_COMPTABLES = ['brouillon', 'valide'];

export function siretNorm(siret) {
  return String(siret || '').replace(/\D/g, '') || null;
}

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

// --- CRUD ---

// EF-61 (MVP client) : compte auxiliaire automatique — 411xxx pour les clients,
// 401xxx pour les fournisseurs (préfixe + id numérique du tiers).
export function compteAutoTiers(type, id) {
  const base = type === 'client' ? '411' : type === 'fournisseur' ? '401' : null;
  if (!base) return null;
  return `${base}${String(id).slice(-6).padStart(6, '0')}`;
}

// Champs « fiche tiers » du MVP client (EF-61) : coordonnées complètes, IBAN/BIC
// pour le paiement des factures in, délai de paiement par défaut.
export const CHAMPS_TIERS_CLIENT = ['email', 'telephone', 'adresse', 'cp', 'ville', 'pays', 'iban', 'bic', 'delai_paiement_jours'];

// Anti-doublon (V-TRS-5) : même nom normalisé + même type -> tiers existant renvoyé.
export async function creerTiers({ type, nom, siret = null, compte_aux = null, ...extra }) {
  if (!TYPES_TIERS.includes(type)) return { error: `type invalide : ${type}` };
  nom = String(nom || '').trim();
  if (!nom) return { error: 'nom vide' };
  const norm = labelNorm(nom);
  const tous = await getAll('tiers');
  const existant = tous.find((t) => t.nom_norm === norm && t.type === type);
  if (existant) return { tiers: existant, created: false };
  const tiers = {
    id: nouvelId(), type, nom, nom_norm: norm,
    siret: siretNorm(siret), compte_aux: null,
    archive: false,
    created_at: new Date().toISOString(),
  };
  for (const k of CHAMPS_TIERS_CLIENT) {
    if (extra[k] !== undefined) tiers[k] = k === 'delai_paiement_jours' ? Number(extra[k]) || 30 : extra[k];
  }
  tiers.compte_aux = compte_aux || compteAutoTiers(type, tiers.id);
  await put('tiers', tiers);
  return { tiers, created: true };
}

export async function modifierTiers(id, { nom = null, siret = null, compte_aux = null, ...extra }) {
  const tous = await getAll('tiers');
  const t = tous.find((x) => x.id === id);
  if (!t) return { error: 'tiers introuvable' };
  if (nom !== null) {
    nom = String(nom).trim();
    if (!nom) return { error: 'nom vide' };
    t.nom = nom;
    t.nom_norm = labelNorm(nom);
  }
  if (siret !== null) t.siret = siretNorm(siret);
  if (compte_aux !== null) t.compte_aux = compte_aux;
  for (const k of CHAMPS_TIERS_CLIENT) {
    if (extra[k] !== undefined) t[k] = k === 'delai_paiement_jours' ? Number(extra[k]) || 30 : extra[k];
  }
  await put('tiers', t);
  return { tiers: t };
}

// EF-61 (V-TIER-3) : un tiers utilisé dans un document commercial ne peut pas
// être supprimé, seulement archivé (même règle que le catalogue, comme Pennylane).
export async function archiverTiers(id) {
  const tous = await getAll('tiers');
  const t = tous.find((x) => x.id === id);
  if (!t) return { error: 'tiers introuvable' };
  t.archive = true;
  await put('tiers', t);
  return { tiers: t };
}

// Garde-fou (V-TRS-4) : suppression refusée si référencé par des écritures ou des lignes.
export async function supprimerTiers(id) {
  const tous = await getAll('tiers');
  if (!tous.find((t) => t.id === id)) return { error: 'tiers introuvable' };
  const ecritures = await getAll('ecritures');
  const lignes = await getAll('releve_lignes');
  const docs = await getAll('doc_commerciaux');
  if (ecritures.some((e) => e.tiers_id === id) || lignes.some((l) => l.tiers_id === id)
    || docs.some((d) => d.tiers_id === id)) {
    return { error: 'tiers référencé par des écritures, des lignes de relevé ou des documents' };
  }
  await del('tiers', id);
  return { ok: true };
}

export async function rechercherTiers(q, type = null) {
  const norm = labelNorm(q);
  if (!norm) return [];
  const tous = await getAll('tiers');
  return tous
    .filter((t) => t.nom_norm.includes(norm) && (!type || t.type === type))
    .sort((a, b) => a.nom.localeCompare(b.nom));
}

// --- Solde et nombre d'écritures (V-TRS-1/2) ---

export function soldeTiers(ecritures, tiersId) {
  return ecritures
    .filter((e) => e.tiers_id === tiersId && ETATS_COMPTABLES.includes(e.etat))
    .reduce((s, e) => s + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0);
}

export async function listerTiers(type) {
  if (!TYPES_TIERS.includes(type)) return [];
  const tous = await getAll('tiers');
  const ecritures = await getAll('ecritures');
  return tous
    .filter((t) => t.type === type && !t.archive)
    .sort((a, b) => a.nom.localeCompare(b.nom))
    .map((t) => ({
      ...t,
      solde: soldeTiers(ecritures, t.id),
      nb_ecritures: ecritures.filter(
        (e) => e.tiers_id === t.id && ETATS_COMPTABLES.includes(e.etat)
      ).length,
    }));
}
