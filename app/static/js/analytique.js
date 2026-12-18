// Comptabilité analytique côté client (zéro connaissance) — tout vit en
// IndexedDB local, chiffré dans le blob de synchro.
//
// Modèle : des sections analytiques (projets, départements, activités) et des
// répartitions qui associent chaque écriture (ou ligne d'écriture) à une ou
// plusieurs sections, en pourcentage ou en montant.

import { getAll, put, del } from './db-local.js';

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

function maintenant() {
  return new Date().toISOString();
}

export const TYPES_SECTION = [
  { value: 'projet', label: 'Projet' },
  { value: 'departement', label: 'Département' },
  { value: 'activite', label: 'Activité' },
  { value: 'autre', label: 'Autre' },
];

// ---------------------------------------------------------------------------
// Sections analytiques
// ---------------------------------------------------------------------------

export async function creerSection({ code, libelle, type = 'autre', description = '' }) {
  code = String(code || '').trim();
  libelle = String(libelle || '').trim();
  if (!code || !libelle) return { error: 'Code et libellé requis' };
  const toutes = await getAll('sections_analytiques');
  if (toutes.some((s) => s.code === code)) return { error: `Code déjà utilisé : ${code}` };
  const section = {
    id: nouvelId(), code, libelle, type,
    description: String(description || '').trim(),
    active: true,
    created_at: maintenant(),
  };
  await put('sections_analytiques', section);
  return { section };
}

export async function listerSections(activesSeules = true) {
  let all = await getAll('sections_analytiques');
  if (activesSeules) all = all.filter((s) => s.active !== false);
  return all.sort((a, b) => a.code.localeCompare(b.code));
}

export async function getSection(id) {
  const all = await getAll('sections_analytiques');
  return all.find((s) => s.id === id) || null;
}

export async function updateSection(id, patch) {
  const s = await getSection(id);
  if (!s) return { error: 'Section introuvable' };
  Object.assign(s, patch, { updated_at: maintenant() });
  await put('sections_analytiques', s);
  return { section: s };
}

export async function desactiverSection(id) {
  return updateSection(id, { active: false });
}

export async function supprimerSection(id) {
  // Supprime aussi les répartitions liées
  const reps = await getAll('repartitions_analytiques');
  for (const r of reps.filter((r) => r.section_id === id)) {
    await del('repartitions_analytiques', r.id);
  }
  await del('sections_analytiques', id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Répartitions analytiques
// ---------------------------------------------------------------------------

// Répartit une écriture sur une ou plusieurs sections.
// repartitions = [{ section_id, pourcentage }] ou [{ section_id, montant }]
// mode = 'pourcentage' | 'montant'
export async function repartirEcriture(ecritureId, repartitions, mode = 'pourcentage') {
  if (!Array.isArray(repartitions) || !repartitions.length) return { error: 'Aucune répartition fournie' };

  if (mode === 'pourcentage') {
    const total = repartitions.reduce((s, r) => s + (Number(r.pourcentage) || 0), 0);
    if (Math.abs(total - 100) > 0.01) return { error: `La somme des pourcentages doit faire 100 % (actuel : ${total} %)` };
  }

  // Supprime les répartitions existantes de cette écriture
  const existantes = await getAll('repartitions_analytiques');
  for (const r of existantes.filter((r) => r.ecriture_id === ecritureId)) {
    await del('repartitions_analytiques', r.id);
  }

  const crees = [];
  for (const r of repartitions) {
    const section = await getSection(r.section_id);
    if (!section) continue;
    const rep = {
      id: nouvelId(),
      ecriture_id: ecritureId,
      section_id: r.section_id,
      section_code: section.code,
      mode,
      pourcentage: mode === 'pourcentage' ? +(Number(r.pourcentage) || 0).toFixed(2) : null,
      montant: mode === 'montant' ? +(Number(r.montant) || 0).toFixed(2) : null,
      created_at: maintenant(),
    };
    await put('repartitions_analytiques', rep);
    crees.push(rep);
  }
  return { repartitions: crees };
}

export async function repartitionsDeEcriture(ecritureId) {
  const all = await getAll('repartitions_analytiques');
  return all.filter((r) => r.ecriture_id === ecritureId);
}

export async function toutesRepartitions() {
  return getAll('repartitions_analytiques');
}

// ---------------------------------------------------------------------------
// Balance analytique : agrège les écritures par section
// ---------------------------------------------------------------------------

// Retourne pour chaque section : { section, total_debit, total_credit, solde, nb_ecritures }
// en appliquant les répartitions (pourcentage ou montant) sur les écritures.
export async function balanceAnalytique(exerciceId = null) {
  const sections = await listerSections(false);
  const ecritures = await getAll('ecritures');
  const reps = await getAll('repartitions_analytiques');

  const parSection = new Map();
  for (const s of sections) {
    parSection.set(s.id, {
      section: s, total_debit: 0, total_credit: 0, nb_ecritures: 0,
    });
  }

  for (const e of ecritures) {
    if (e.etat !== 'valide') continue;
    if (exerciceId !== null && e.exercice_id !== exerciceId) continue;
    const debit = Number(e.debit) || 0;
    const credit = Number(e.credit) || 0;
    const montant = Math.max(debit, credit);
    const repsE = reps.filter((r) => r.ecriture_id === e.id);

    if (!repsE.length) continue; // pas de répartition analytique

    for (const r of repsE) {
      const s = parSection.get(r.section_id);
      if (!s) continue;
      let part;
      if (r.mode === 'montant') {
        part = r.montant;
      } else {
        part = montant * (r.pourcentage / 100);
      }
      if (debit >= credit) s.total_debit += part;
      else s.total_credit += part;
      s.nb_ecritures += 1;
    }
  }

  return Array.from(parSection.values())
    .map((s) => ({
      ...s,
      solde: +(s.total_debit - s.total_credit).toFixed(2),
      total_debit: +s.total_debit.toFixed(2),
      total_credit: +s.total_credit.toFixed(2),
    }))
    .sort((a, b) => a.section.code.localeCompare(b.section.code));
}

// Compte de résultat analytique par section (classes 6 et 7 uniquement).
export async function compteResultatAnalytique(exerciceId = null) {
  const sections = await listerSections(false);
  const ecritures = await getAll('ecritures');
  const comptes = await getAll('comptes');
  const reps = await getAll('repartitions_analytiques');

  const compteNumero = (id) => {
    const c = comptes.find((x) => x.id === id);
    return c ? c.numero : String(id);
  };

  const parSection = new Map();
  for (const s of sections) {
    parSection.set(s.id, {
      section: s, produits: 0, charges: 0, resultat: 0, detail: [],
    });
  }

  for (const e of ecritures) {
    if (e.etat !== 'valide') continue;
    if (exerciceId !== null && e.exercice_id !== exerciceId) continue;
    const num = compteNumero(e.compte_id);
    const cls = num.charAt(0);
    if (cls !== '6' && cls !== '7') continue;
    const montant = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    const repsE = reps.filter((r) => r.ecriture_id === e.id);
    if (!repsE.length) continue;

    for (const r of repsE) {
      const s = parSection.get(r.section_id);
      if (!s) continue;
      const part = r.mode === 'montant' ? r.montant : Math.abs(montant) * (r.pourcentage / 100);
      if (cls === '7') s.produits += part;
      else s.charges += part;
    }
  }

  return Array.from(parSection.values())
    .map((s) => ({
      ...s,
      produits: +s.produits.toFixed(2),
      charges: +s.charges.toFixed(2),
      resultat: +(s.produits - s.charges).toFixed(2),
    }))
    .sort((a, b) => a.section.code.localeCompare(b.section.code));
}
