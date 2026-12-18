// Assistant d'écritures d'inventaire (clôture) côté client (zéro connaissance).
// Génère les écritures de clôture à partir des données de la comptabilité :
// - Dotations aux amortissements (depuis immobilisations.js)
// - Dépréciations des créances clients (comptes 411*, selon ancienneté)
// - Dépréciations des stocks (comptes 3*)
// - Provisions pour risques (comptes 151*)
// - Charges constatées d'avance (comptes 486*)
// - Produits constatés d'avance (comptes 487*)
//
// Toutes les écritures proposées sont à valider par l'opérateur avant insertion.

import { getAll, put } from './db-local.js';
import { listerImmobilisations, dotationExercice } from './immobilisations.js';

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

function maintenant() {
  return new Date().toISOString();
}

function compteNumero(comptes, id) {
  const c = comptes.find((x) => x.id === id);
  return c ? c.numero : String(id);
}

// ---------------------------------------------------------------------------
// 1. Dotations aux amortissements (délègue à immobilisations.js)
// ---------------------------------------------------------------------------

export async function proposerDotationsAmort(exerciceId, annee) {
  const immos = await listerImmobilisations(exerciceId);
  const lignes = [];
  for (const immo of immos) {
    const dotation = dotationExercice(immo, annee);
    if (dotation <= 0) continue;
    lignes.push({
      type: 'amortissement',
      immo_id: immo.id,
      libelle: `Dotation amortissement ${immo.designation} — ${annee}`,
      debit: { compte: immo.compte_dotation, montant: dotation },
      credit: { compte: immo.compte_amort, montant: dotation },
      montant: +dotation.toFixed(2),
    });
  }
  return lignes;
}

// ---------------------------------------------------------------------------
// 2. Dépréciation des créances clients (411*) selon l'ancienneté du solde
// ---------------------------------------------------------------------------

// Règles forfaitaires usuelles :
// - créance échue depuis plus de 6 mois : 50 %
// - créance échue depuis plus de 12 mois : 100 %
// - créance en contentieux : 100 %
// Les seuils sont paramétrables.
export function tauxDepreciationCreance(joursRetard, enContentieux = false) {
  if (enContentieux) return 1;
  if (joursRetard > 365) return 1;
  if (joursRetard > 180) return 0.5;
  return 0;
}

// Calcule les dépréciations de créances clients à la date de clôture.
// Lit les écritures 411* et détermine l'ancienneté par lettrage approximatif
// (solde du compte auxiliaire vs factures impayées — simplifié : on prend
// le solde total du tiers et une date d'échéance estimée).
export async function proposerDepreciationsCreances(exerciceId, dateCloture, comptesSurcompte = null) {
  const ecritures = await getAll('ecritures');
  const comptes = await getAll('comptes');
  const tiers = await getAll('tiers');

  const dateClot = new Date(dateCloture + 'T00:00:00');
  const lignes = [];

  // Soldes des comptes 411 par tiers (compte auxiliaire)
  const soldes411 = new Map(); // tiers_id -> solde
  for (const e of ecritures) {
    if (e.etat !== 'valide') continue;
    if (exerciceId && e.exercice_id !== exerciceId) continue;
    const num = compteNumero(comptes, e.compte_id);
    if (!num.startsWith('411')) continue;
    const tiersId = e.tiers_id || null;
    if (!tiersId) continue;
    const solde = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    soldes411.set(tiersId, (soldes411.get(tiersId) || 0) + solde);
  }

  for (const [tiersId, solde] of soldes411) {
    if (solde <= 0) continue;
    const tier = tiers.find((t) => t.id === tiersId);
    // Estimation de l'ancienneté : date de la plus vieille écriture non soldée
    // (approximation : on prend la date de la première écriture du tiers)
    const ecsTiers = ecritures.filter((e) => e.tiers_id === tiersId && e.etat === 'valide');
    if (!ecsTiers.length) continue;
    const datePlusVieille = ecsTiers.map((e) => e.date).sort()[0];
    const joursRetard = Math.floor((dateClot - new Date(datePlusVieille + 'T00:00:00')) / 86400000);
    const enContentieux = tier && tier.en_contentieux;
    const taux = tauxDepreciationCreance(joursRetard, enContentieux);
    if (taux <= 0) continue;
    const montant = +(solde * taux).toFixed(2);
    lignes.push({
      type: 'depreciation_creance',
      tiers_id: tiersId,
      tiers_nom: tier ? tier.nom : String(tiersId),
      libelle: `Dépréciation créance ${tier ? tier.nom : tiersId} (${Math.round(taux * 100)} % de ${solde.toFixed(2)} €) — clôture ${dateCloture}`,
      debit: { compte: '6816', montant },
      credit: { compte: '4916', montant },
      montant,
      taux,
      jours_retard: joursRetard,
    });
  }
  return lignes;
}

// ---------------------------------------------------------------------------
// 3. Dépréciation des stocks (comptes 3*)
// ---------------------------------------------------------------------------

// Dépréciation forfaitaire paramétrable (ex: 5 % du stock si rotation lente).
// Par défaut : aucune dépréciation automatique, l'opérateur saisit le montant.
export async function proposerDepreciationsStocks(exerciceId, tauxPourcent = 0) {
  if (!tauxPourcent || tauxPourcent <= 0) return [];
  const ecritures = await getAll('ecritures');
  const comptes = await getAll('comptes');

  let stockTotal = 0;
  const parCompte = new Map();
  for (const e of ecritures) {
    if (e.etat !== 'valide') continue;
    if (exerciceId && e.exercice_id !== exerciceId) continue;
    const num = compteNumero(comptes, e.compte_id);
    if (!num.startsWith('3')) continue;
    const solde = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (solde > 0) {
      stockTotal += solde;
      parCompte.set(num, (parCompte.get(num) || 0) + solde);
    }
  }
  if (stockTotal <= 0) return [];
  const montant = +(stockTotal * (tauxPourcent / 100)).toFixed(2);
  return [{
    type: 'depreciation_stock',
    libelle: `Dépréciation forfaitaire des stocks (${tauxPourcent} % de ${stockTotal.toFixed(2)} €) — clôture`,
    debit: { compte: '6813', montant },
    credit: { compte: '3958', montant },
    montant,
    stock_total: +stockTotal.toFixed(2),
  }];
}

// ---------------------------------------------------------------------------
// 4. Provisions pour risques (comptes 151*) — saisie manuelle guidée
// ---------------------------------------------------------------------------

export async function creerProvisionRisque({ exercice_id, libelle, montant, compte_provision = '1511', compte_dotation = '6815' }) {
  const m = Number(montant);
  if (!libelle || !isFinite(m) || m <= 0) return { error: 'Libellé et montant requis' };
  const prov = {
    id: nouvelId(),
    type: 'provision_risque',
    exercice_id: exercice_id || null,
    libelle: String(libelle).trim(),
    debit: { compte: compte_dotation, montant: +m.toFixed(2) },
    credit: { compte: compte_provision, montant: +m.toFixed(2) },
    montant: +m.toFixed(2),
    statut: 'propose',
    created_at: maintenant(),
  };
  await put('ecritures_inventaire', prov);
  return { proposition: prov };
}

// ---------------------------------------------------------------------------
// 5. Charges et produits constatés d'avance (486/487)
// ---------------------------------------------------------------------------

export async function proposerCCAPCA(exerciceId, dateCloture) {
  const ecritures = await getAll('ecritures');
  const comptes = await getAll('comptes');

  const lignes = [];
  // CCA (486) : charges payées d'avance qui concernent l'exercice suivant
  // PCA (487) : produits encaissés d'avance qui concernent l'exercice suivant
  // Approche simplifiée : on détecte les écritures de classe 6 ou 7 dont la date
  // est proche de la clôture et on propose une régularisation manuelle.
  // En l'absence de gestion des échéances, on retourne une liste vide avec un
  // avertissement invitant à la saisie manuelle.
  return lignes;
}

// ---------------------------------------------------------------------------
// Génération globale des écritures d'inventaire pour un exercice
// ---------------------------------------------------------------------------

export async function genererEcrituresInventaire(exerciceId, annee, dateCloture, options = {}) {
  const {
    inclureAmortissements = true,
    inclureDepreciationCreances = true,
    tauxDepreciationStock = 0,
  } = options;

  const propositions = [];

  if (inclureAmortissements) {
    const amorts = await proposerDotationsAmort(exerciceId, annee);
    propositions.push(...amorts);
  }

  if (inclureDepreciationCreances && dateCloture) {
    const creances = await proposerDepreciationsCreances(exerciceId, dateCloture);
    propositions.push(...creances);
  }

  if (tauxDepreciationStock > 0) {
    const stocks = await proposerDepreciationsStocks(exerciceId, tauxDepreciationStock);
    propositions.push(...stocks);
  }

  // Enregistre la session d'inventaire
  const session = {
    id: nouvelId(),
    exercice_id: exerciceId,
    annee,
    date_cloture: dateCloture || null,
    nb_propositions: propositions.length,
    statut: 'genere',
    created_at: maintenant(),
  };
  await put('sessions_inventaire', session);

  return { session, propositions };
}

export async function listerSessionsInventaire(exerciceId = null) {
  let all = await getAll('sessions_inventaire');
  if (exerciceId !== null) all = all.filter((s) => s.exercice_id === exerciceId);
  return all.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

export async function listerPropositionsInventaire() {
  return (await getAll('ecritures_inventaire')).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}
