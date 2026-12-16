// Lettrage banque <-> facture (EF-42) — appairage d'ÉCRITURES, bidirectionnel.
// Le lettrage est porté par les lignes/écritures elles-mêmes (champs lettre_avec,
// lettre_montant, lettre_statut, lettre_type) : aucun store dédié.
// - facture arrivée AVANT le relevé : à l'import du groupe facture, on cherche les
//   lignes bancaires (écritures BQ) existantes du même tiers qui soldent le solde ;
// - relevé arrivé AVANT la facture : à l'import d'une ligne bancaire, on cherche
//   les factures ouvertes (groupes) du même tiers.
// La validation d'une ligne valide l'écriture ET le lettrage proposé (les deux en un geste).

import { getAll, put } from './db-local.js';

export const TOLERANCE = 0.01;
export const FENETRE_JOURS = 90;

function joursEntre(a, b) {
  return Math.abs((new Date(a) - new Date(b)) / 86400000);
}

function estGroupeBanque(groupeId) {
  return String(groupeId || '').startsWith('pdf:');
}

// Solde restant d'une facture (groupe) = |crédit ligne tiers| - lettrages validés.
export function soldeRestantGroupe(groupeId, lignes) {
  const groupe = (lignes || []).filter((l) => l.groupe_id === groupeId);
  const tiers = groupe.find((l) => l.role === 'tiers');
  const ttc = tiers ? Math.abs(Number(tiers.montant) || 0) : 0;
  const lette = (lignes || [])
    .filter((l) => l.lettre_avec === groupeId && l.lettre_statut === 'valide')
    .reduce((s, l) => s + Math.abs(Number(l.lettre_montant) || 0), 0);
  return +(ttc - lette).toFixed(2);
}

function combinaisonSomme(items, cible, maxN = 5) {
  const out = [];
  const rec = (start, acc, sum) => {
    if (Math.abs(sum - cible) <= TOLERANCE && acc.length > 0) { out.push(...acc); return true; }
    if (acc.length >= maxN || sum > cible + TOLERANCE) return false;
    for (let i = start; i < items.length; i++) {
      if (rec(i + 1, [...acc, items[i]], sum + items[i].m)) return true;
    }
    return false;
  };
  rec(0, [], 0);
  return out;
}

// --- Facture arrivée avant le relevé : lignes bancaires candidates ---
export function propositionsPourGroupe(groupeId, lignes) {
  if (estGroupeBanque(groupeId)) return [];
  const groupe = (lignes || []).filter((l) => l.groupe_id === groupeId);
  const tiersLigne = groupe.find((l) => l.role === 'tiers');
  if (!tiersLigne) return [];
  const solde = soldeRestantGroupe(groupeId, lignes);
  if (solde <= 0) return [];
  const deja = new Set((lignes || []).filter((l) => l.lettre_avec === groupeId && l.lettre_statut).map((l) => l.id));
  const candidates = (lignes || []).filter((l) =>
    estGroupeBanque(l.groupe_id) && l.role === 'ligne' &&
    l.tiers_id === tiersLigne.tiers_id && !deja.has(l.id) &&
    Number(l.montant) < 0 && joursEntre(l.date, tiersLigne.date) <= FENETRE_JOURS
  );
  const props = [];
  const exact = candidates.find((l) => Math.abs(Math.abs(l.montant) - solde) <= TOLERANCE);
  if (exact) {
    props.push({ releve_ligne_id: exact.id, groupe_id: groupeId, montant: solde, type: 'exact' });
  } else if (candidates.length) {
    const partiel = candidates.find((l) => Math.abs(l.montant) < solde);
    if (partiel) props.push({ releve_ligne_id: partiel.id, groupe_id: groupeId, montant: Math.abs(partiel.montant), type: 'partiel' });
    const combi = combinaisonSomme(candidates.map((l) => ({ id: l.id, m: Math.abs(l.montant) })), solde);
    if (combi.length > 1) {
      props.push({ releve_ligne_id: combi.map((c) => c.id).join(','), groupe_id: groupeId, montant: solde, type: 'multiple' });
    }
  }
  return props;
}

// --- Relevé arrivé avant la facture : factures ouvertes candidates ---
export function propositionsPourLigneBanque(ligne, lignes) {
  if (!ligne || !estGroupeBanque(ligne.groupe_id) || Number(ligne.montant) >= 0) return [];
  if (ligne.lettre_statut) return []; // déjà lettrée (proposé ou validé)
  const m = Math.abs(Number(ligne.montant));
  const groupesFactures = [...new Set((lignes || [])
    .filter((l) => l.role === 'tiers' && l.groupe_id && !estGroupeBanque(l.groupe_id))
    .map((l) => l.groupe_id))];
  const props = [];
  for (const g of groupesFactures) {
    const gr = (lignes || []).filter((l) => l.groupe_id === g);
    const tiers = gr.find((l) => l.role === 'tiers');
    if (!tiers || tiers.tiers_id !== ligne.tiers_id) continue;
    const solde = soldeRestantGroupe(g, lignes);
    if (solde <= 0 || joursEntre(ligne.date, tiers.date) > FENETRE_JOURS) continue;
    if (Math.abs(m - solde) <= TOLERANCE) props.push({ releve_ligne_id: ligne.id, groupe_id: g, montant: solde, type: 'exact' });
    else if (m < solde) props.push({ releve_ligne_id: ligne.id, groupe_id: g, montant: m, type: 'partiel' });
  }
  return props;
}

// Pose les propositions sur les lignes bancaires (statut 'propose').
export async function appliquerPropositions(props) {
  const lignes = await getAll('releve_lignes');
  let nb = 0;
  for (const p of props) {
    for (const id of String(p.releve_ligne_id).split(',')) {
      const l = lignes.find((x) => x.id === Number(id));
      if (!l || l.lettre_statut) continue;
      l.lettre_avec = p.groupe_id;
      l.lettre_montant = p.type === 'multiple' ? Math.abs(Number(l.montant) || 0) : p.montant;
      l.lettre_statut = 'propose';
      l.lettre_type = p.type;
      l.lettre_auto = true;
      await put('releve_lignes', l);
      nb++;
    }
  }
  return nb;
}

// Validation d'un lettrage (appelée avec la validation de la ligne relevé).
export async function validerLettrageDeLigne(ligneId) {
  const lignes = await getAll('releve_lignes');
  const l = lignes.find((x) => x.id === ligneId);
  if (l && l.lettre_statut === 'propose') {
    l.lettre_statut = 'valide';
    await put('releve_lignes', l);
  }
  return l || null;
}

export async function refuserLettrageDeLigne(ligneId) {
  const lignes = await getAll('releve_lignes');
  const l = lignes.find((x) => x.id === ligneId);
  if (l && l.lettre_statut) {
    l.lettre_statut = 'refuse';
    await put('releve_lignes', l);
  }
  return l || null;
}

// Si la facture est refusée (fr:210/213) : ses lettrages repassent à 'refuse'.
export async function refuserLettragesDuGroupe(groupeId) {
  const lignes = await getAll('releve_lignes');
  let nb = 0;
  for (const l of lignes) {
    if (l.lettre_avec === groupeId && l.lettre_statut && l.lettre_statut !== 'refuse') {
      l.lettre_statut = 'refuse';
      await put('releve_lignes', l);
      nb++;
    }
  }
  return nb;
}
