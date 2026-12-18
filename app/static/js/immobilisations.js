// Gestion des immobilisations côté client (zéro connaissance) — tout vit en
// IndexedDB local, chiffré dans le blob de synchro. Le serveur ne voit rien.
//
// Une immobilisation = un bien amortissable (classe 2) suivi individuellement :
// valeur d'origine, mode d'amortissement (linéaire/dégressif), durée, comptes
// de dotation. La cession génère l'écriture de sortie de l'immobilisation et
// la constatation du résultat de cession (775/675).

import { getAll, put, del } from './db-local.js';

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

function maintenant() {
  return new Date().toISOString();
}

export const CATEGORIES = [
  { value: 'incorporelle', label: 'Incorporelle' },
  { value: 'corporelle', label: 'Corporelle' },
  { value: 'financiere', label: 'Financière' },
];

export const MODES_AMORT = [
  { value: 'lineaire', label: 'Linéaire' },
  { value: 'degressif', label: 'Dégressif' },
];

// Coefficients dégressifs usuels (durée de vie en années -> coefficient)
const COEF_DEGRESSIF = {
  3: 1.25, 4: 1.35, 5: 1.45,
  6: 1.55, 7: 1.65, 8: 1.75, 9: 1.85, 10: 1.95,
};

export const STATUTS = [
  { value: 'active', label: 'Active' },
  { value: 'cedee', label: 'Cédée' },
];

// Crée une immobilisation.
export async function creerImmobilisation(data) {
  const {
    designation, categorie, date_acquisition, valeur_origine,
    duree_annees, mode, compte_immo, compte_amort, compte_dotation,
    exercice_id, taux_degressif,
  } = data;

  if (!designation || !String(designation).trim()) return { error: 'Désignation requise' };
  if (!date_acquisition) return { error: 'Date d\'acquisition requise' };
  const valeur = Number(valeur_origine);
  if (!isFinite(valeur) || valeur <= 0) return { error: 'Valeur d\'origine invalide' };
  const duree = parseInt(duree_annees, 10);
  if (!isFinite(duree) || duree <= 0) return { error: 'Durée d\'amortissement invalide' };
  if (!['lineaire', 'degressif'].includes(mode)) return { error: 'Mode d\'amortissement invalide' };

  const immo = {
    id: nouvelId(),
    designation: String(designation).trim(),
    categorie: categorie || 'corporelle',
    date_acquisition,
    valeur_origine: +valeur.toFixed(2),
    duree_annees: duree,
    mode,
    taux_degressif: mode === 'degressif' ? (Number(taux_degressif) || COEF_DEGRESSIF[Math.min(duree, 10)] || 1.5) : null,
    compte_immo: String(compte_immo || '').trim(),
    compte_amort: String(compte_amort || '').trim(),
    compte_dotation: String(compte_dotation || '').trim(),
    exercice_id: exercice_id || null,
    statut: 'active',
    date_cession: null,
    prix_cession: null,
    created_at: maintenant(),
  };
  await put('immobilisations', immo);
  return { immo };
}

export async function listerImmobilisations(exerciceId = null) {
  let all = await getAll('immobilisations');
  if (exerciceId !== null) all = all.filter((i) => i.exercice_id === exerciceId);
  return all.sort((a, b) => a.date_acquisition.localeCompare(b.date_acquisition));
}

export async function getImmobilisation(id) {
  const all = await getAll('immobilisations');
  return all.find((i) => i.id === id) || null;
}

export async function updateImmobilisation(id, patch) {
  const immo = await getImmobilisation(id);
  if (!immo) return { error: 'Immobilisation introuvable' };
  Object.assign(immo, patch, { updated_at: maintenant() });
  await put('immobilisations', immo);
  return { immo };
}

export async function supprimerImmobilisation(id) {
  await del('immobilisations', id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Calcul des amortissements
// ---------------------------------------------------------------------------

// Tableau d'amortissement complet d'une immobilisation.
// Retourne [{ annee, dotation, cumul, vnc }] où annee est l'année calendaire
// (ou exercice) à partir de la date d'acquisition.
export function tableauAmortissement(immo) {
  const { valeur_origine, duree_annees, mode, taux_degressif, date_acquisition } = immo;
  const dateAcq = new Date(date_acquisition + 'T00:00:00');
  const anneeAcq = dateAcq.getFullYear();
  const moisAcq = dateAcq.getMonth() + 1;
  // Premier exercice : prorata temporis (mois d'acquisition / 12)
  const prorataPremier = (13 - moisAcq) / 12;

  const tableau = [];
  let vnc = valeur_origine;
  let cumul = 0;

  if (mode === 'lineaire') {
    const annuite = valeur_origine / duree_annees;
    for (let i = 0; i < duree_annees; i++) {
      const annee = anneeAcq + i;
      let dotation = annuite;
      if (i === 0) dotation = annuite * prorataPremier;
      if (i === duree_annees - 1) dotation = vnc; // solde le dernier exercice
      dotation = Math.min(dotation, vnc);
      cumul += dotation;
      vnc = Math.max(0, valeur_origine - cumul);
      tableau.push({ annee, dotation: +dotation.toFixed(2), cumul: +cumul.toFixed(2), vnc: +vnc.toFixed(2) });
      if (vnc <= 0.01) break;
    }
  } else {
    // Dégressif : taux = taux linéaire * coefficient dégressif, sur VNC
    const tauxLineaire = 1 / duree_annees;
    const coef = taux_degressif || COEF_DEGRESSIF[Math.min(duree_annees, 10)] || 1.5;
    const tauxDeg = tauxLineaire * coef;
    // Bascule en linéaire quand le taux dégressif devient inférieur au taux linéaire
    // sur la durée restante (règle fiscale).
    let i = 0;
    while (vnc > 0.01 && i < duree_annees + 5) {
      const annee = anneeAcq + i;
      const restant = duree_annees - i;
      const tauxLinRestant = 1 / Math.max(1, restant);
      const tauxApplique = tauxDeg > tauxLinRestant ? tauxDeg : tauxLinRestant;
      let dotation = vnc * tauxApplique;
      if (i === 0) dotation = dotation * prorataPremier;
      if (restant <= 1) dotation = vnc;
      dotation = Math.min(dotation, vnc);
      cumul += dotation;
      vnc = Math.max(0, valeur_origine - cumul);
      tableau.push({ annee, dotation: +dotation.toFixed(2), cumul: +cumul.toFixed(2), vnc: +vnc.toFixed(2) });
      i++;
      if (vnc <= 0.01) break;
    }
  }
  return tableau;
}

// Dotation de l'exercice donné (année calendaire) pour une immobilisation active.
export function dotationExercice(immo, annee) {
  if (immo.statut === 'cedee' && immo.date_cession) {
    const anneeCession = new Date(immo.date_cession + 'T00:00:00').getFullYear();
    if (annee > anneeCession) return 0;
  }
  const tab = tableauAmortissement(immo);
  const ligne = tab.find((l) => l.annee === annee);
  return ligne ? ligne.dotation : 0;
}

// VNC à une date donnée.
export function vncAu(immo, annee) {
  const tab = tableauAmortissement(immo);
  const ligne = tab.find((l) => l.annee === annee);
  return ligne ? ligne.vnc : (immo.statut === 'cedee' ? 0 : immo.valeur_origine);
}

// ---------------------------------------------------------------------------
// Cession
// ---------------------------------------------------------------------------

export async function cederImmobilisation(id, { date_cession, prix_cession }) {
  const immo = await getImmobilisation(id);
  if (!immo) return { error: 'Immobilisation introuvable' };
  if (immo.statut === 'cedee') return { error: 'Immobilisation déjà cédée' };
  const prix = Number(prix_cession);
  if (!isFinite(prix) || prix < 0) return { error: 'Prix de cession invalide' };
  if (!date_cession) return { error: 'Date de cession requise' };

  const anneeCession = new Date(date_cession + 'T00:00:00').getFullYear();
  const vnc = vncAu(immo, anneeCession);
  const resultatCession = +(prix - vnc).toFixed(2);

  const updated = {
    ...immo,
    statut: 'cedee',
    date_cession,
    prix_cession: +prix.toFixed(2),
    vnc_cession: vnc,
    resultat_cession: resultatCession,
    updated_at: maintenant(),
  };
  await put('immobilisations', updated);
  return { immo: updated, vnc_cession: vnc, resultat_cession: resultatCession };
}

// ---------------------------------------------------------------------------
// Génération des écritures de dotation aux amortissements pour un exercice
// ---------------------------------------------------------------------------

// Retourne les écritures proposées (non insérées) pour toutes les immobilisations
// actives de l'exercice donné. Chaque écriture : débit compte_dotation, crédit
// compte_amort. À valider par l'opérateur avant insertion en comptabilité.
export async function proposerDotationsAmortissements(exerciceId, annee) {
  const immos = await listerImmobilisations(exerciceId);
  const lignes = [];
  for (const immo of immos) {
    const dotation = dotationExercice(immo, annee);
    if (dotation <= 0) continue;
    lignes.push({
      immo_id: immo.id,
      designation: immo.designation,
      compte_dotation: immo.compte_dotation,
      compte_amort: immo.compte_amort,
      montant: +dotation.toFixed(2),
      annee,
    });
  }
  return lignes;
}
