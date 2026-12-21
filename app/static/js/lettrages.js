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

// --- Référence facture : extraite du JSON de la pièce (number/document_number/...)
// ou du libellé, puis recherchée dans le libellé de la ligne bancaire. ---

export function referencesDuGroupe(groupe) {
  const refs = new Set();
  for (const l of groupe || []) {
    if (l.donnees_json) {
      try {
        const inv = JSON.parse(l.donnees_json);
        for (const k of ['number', 'document_number', 'invoice_number', 'reference', 'id']) {
          if (inv && inv[k] && String(inv[k]).trim().length >= 3) refs.add(String(inv[k]).trim());
        }
      } catch (e) { /* JSON invalide : on ignore */ }
    }
    if (l.libelle) {
      const m = String(l.libelle).match(/\b([A-Za-z0-9][A-Za-z0-9\-\/]{2,})\b/);
      if (m) refs.add(m[1]);
    }
  }
  return [...refs];
}

function normaliseRef(s) {
  return String(s || '').toUpperCase().replace(/[\s\-_\/.]+/g, '');
}

export function libelleContientReference(libelle, refs) {
  const n = normaliseRef(libelle);
  return (refs || []).some((r) => n.includes(normaliseRef(r)));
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
  // PRIORITÉ : si le libellé bancaire contient la référence de la facture,
  // c'est la proposition retenue (les autres critères — tiers, date, débit — sont déjà ok).
  const refs = referencesDuGroupe(groupe);
  const parRef = candidates.filter((l) => libelleContientReference(l.libelle, refs));
  if (parRef.length) {
    const exactRef = parRef.find((l) => Math.abs(Math.abs(Number(l.montant) || 0) - solde) <= TOLERANCE);
    if (exactRef) {
      props.push({ releve_ligne_id: exactRef.id, groupe_id: groupeId, montant: solde, type: 'reference' });
      return props;
    }
    const combi = combinaisonSomme(parRef.map((l) => ({ id: l.id, m: Math.abs(Number(l.montant) || 0) })), solde);
    if (combi.length > 1) {
      props.push({ releve_ligne_id: combi.map((c) => c.id).join(','), groupe_id: groupeId, montant: solde, type: 'reference' });
      return props;
    }
    props.push({ releve_ligne_id: parRef[0].id, groupe_id: groupeId, montant: Math.abs(Number(parRef[0].montant) || 0), type: 'reference' });
    return props;
  }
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
  const refProps = [];
  for (const g of groupesFactures) {
    const gr = (lignes || []).filter((l) => l.groupe_id === g);
    const tiers = gr.find((l) => l.role === 'tiers');
    if (!tiers || tiers.tiers_id !== ligne.tiers_id) continue;
    const solde = soldeRestantGroupe(g, lignes);
    if (solde <= 0 || joursEntre(ligne.date, tiers.date) > FENETRE_JOURS) continue;
    // PRIORITÉ : la référence de la facture présente dans le libellé bancaire
    if (libelleContientReference(ligne.libelle, referencesDuGroupe(gr))) {
      refProps.push({ releve_ligne_id: ligne.id, groupe_id: g, montant: Math.min(m, solde), type: 'reference' });
      continue;
    }
    if (Math.abs(m - solde) <= TOLERANCE) props.push({ releve_ligne_id: ligne.id, groupe_id: g, montant: solde, type: 'exact' });
    else if (m < solde) props.push({ releve_ligne_id: ligne.id, groupe_id: g, montant: m, type: 'partiel' });
  }
  return refProps.length ? refProps : props;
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

// Un lettrage ne peut être validé que si l'écriture associée à la ligne bancaire
// a été validée une première fois SANS lettrage (ecriture_id posé + etat 'valide').
export function peutValiderLettrage(ligne, ecriture) {
  return !!(ligne && ligne.lettre_statut === 'propose' && ligne.ecriture_id
    && ecriture && ecriture.id === ligne.ecriture_id && ecriture.etat === 'valide');
}

// Validation d'un lettrage, UNIQUEMENT après validation de l'écriture de la ligne.
export async function validerLettrageDeLigne(ligneId) {
  const lignes = await getAll('releve_lignes');
  const l = lignes.find((x) => x.id === ligneId);
  const ecriture = l && l.ecriture_id ? (await getAll('ecritures')).find((e) => e.id === l.ecriture_id) : null;
  if (l && peutValiderLettrage(l, ecriture)) {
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
