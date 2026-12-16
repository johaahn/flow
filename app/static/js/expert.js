// Espace expert-comptable côté client (EF-45) — EEC-4 à EEC-9 implémentées,
// EEC-1..3 et EEC-10..17 en standby.
// Tout vit en IndexedDB local (chiffré dans le blob de synchro) — le serveur ne voit rien.

import { getAll, put, del } from './db-local.js';

function nouvelId() {
  return Date.now() + Math.floor(Math.random() * 1e6);
}

function maintenant() {
  return new Date().toISOString();
}

const ETATS_COMPTABLES = ['brouillon', 'valide'];
const ETATS_FEuille = ['brouillon', 'soumis', 'valide'];
export const ETATS_FEuille_REVISION = ETATS_FEuille;

// ---------------------------------------------------------------------------
// EEC-4 — Cycles comptables configurables
// ---------------------------------------------------------------------------

// Bibliothèque de cycles livrée par défaut (préfixes de comptes PCG).
export const CYCLES_DEFAUT = [
  { code: 'achats', nom: 'Achats / fournisseurs', comptes: ['401', '60'] },
  { code: 'ventes', nom: 'Ventes / clients', comptes: ['411', '70'] },
  { code: 'stocks', nom: 'Stocks', comptes: ['3'] },
  { code: 'immobilisations', nom: 'Immobilisations', comptes: ['2'] },
  { code: 'tresorerie', nom: 'Trésorerie', comptes: ['5'] },
  { code: 'capitaux_propres', nom: 'Capitaux propres', comptes: ['10', '11', '12', '13', '16'] },
  { code: 'paie', nom: 'Paie et charges sociales', comptes: ['421', '437', '64'] },
  { code: 'fiscal', nom: 'Fiscal (TVA, impôts)', comptes: ['44'] },
];

export async function creerCycle({ code, nom, comptes = [], programme = [] }) {
  code = String(code || '').trim();
  nom = String(nom || '').trim();
  if (!code || !nom) return { error: 'code et nom requis' };
  const tous = await getAll('cycles');
  if (tous.some((c) => c.code === code)) return { error: `code déjà utilisé : ${code}` };
  const cycle = {
    id: nouvelId(), code, nom,
    comptes: comptes.map((c) => String(c).trim()).filter(Boolean),
    programme, // [{ compte, assertion }] — feuilles de révision types
    exercice_id: null, verrouille: false, reouverture: null,
    created_at: maintenant(),
  };
  await put('cycles', cycle);
  return { cycle };
}

export async function seedCyclesDefaut() {
  const existants = await getAll('cycles');
  const codes = new Set(existants.map((c) => c.code));
  const crees = [];
  for (const c of CYCLES_DEFAUT) {
    if (codes.has(c.code)) continue;
    const r = await creerCycle(c);
    if (r.cycle) crees.push(r.cycle);
  }
  return crees;
}

export async function listerCycles() {
  return (await getAll('cycles')).sort((a, b) => a.nom.localeCompare(b.nom));
}

// Le périmètre d'un cycle = comptes dont le numéro commence par un préfixe du cycle.
export function compteDansCycle(compte, cycle) {
  const num = String(compte.numero || compte || '');
  return (cycle.comptes || []).some((p) => num.startsWith(p));
}

// Vue « Comptes du cycle » : comptes du périmètre avec solde, nb écritures,
// et feuilles de révision associées (EEC-4/EEC-5).
export async function comptesDuCycle(cycleId, exerciceId = null) {
  const cycles = await getAll('cycles');
  const cycle = cycles.find((c) => c.id === cycleId);
  if (!cycle) return { error: 'cycle introuvable' };
  const comptes = await getAll('comptes');
  const ecritures = await getAll('ecritures');
  const feuilles = await getAll('feuilles_revision');
  return comptes
    .filter((c) => compteDansCycle(c, cycle))
    .map((c) => {
      const ecs = ecritures.filter(
        (e) => e.compte_id === c.id && ETATS_COMPTABLES.includes(e.etat) &&
          (exerciceId === null || e.exercice_id === exerciceId)
      );
      return {
        ...c,
        solde: ecs.reduce((s, e) => s + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0),
        nb_ecritures: ecs.length,
        feuilles: feuilles.filter((f) => f.cycle_id === cycleId && String(c.numero).startsWith(String(f.compte))),
      };
    });
}

// Instanciation sur un exercice : fige le cycle sur l'exercice et crée les
// feuilles de révision du programme de travail (une par entrée ; à défaut,
// une feuille par compte du périmètre).
export async function instancierCycle(cycleId, exerciceId) {
  const cycles = await getAll('cycles');
  const cycle = cycles.find((c) => c.id === cycleId);
  if (!cycle) return { error: 'cycle introuvable' };
  if (cycle.exercice_id) return { error: 'cycle déjà instancié sur un exercice' };
  cycle.exercice_id = exerciceId;
  cycle.verrouille = false;
  await put('cycles', cycle);
  const programme = (cycle.programme && cycle.programme.length)
    ? cycle.programme
    : (cycle.comptes || []).map((compte) => ({ compte, assertion: 'Exhaustivité / exactitude' }));
  const feuilles = [];
  for (const p of programme) {
    const r = await creerFeuille({
      cycle_id: cycleId, exercice_id: exerciceId,
      compte: p.compte, assertion: p.assertion || 'Exhaustivité / exactitude', pieces: [],
    });
    if (r.feuille) feuilles.push(r.feuille);
  }
  return { cycle, feuilles };
}

// ---------------------------------------------------------------------------
// EEC-5 — Feuille de révision
// ---------------------------------------------------------------------------

export async function creerFeuille({ cycle_id, exercice_id, compte, assertion = '', pieces = [] }) {
  if (!cycle_id) return { error: 'cycle_id requis' };
  if (!compte) return { error: 'compte requis' };
  const feuille = {
    id: nouvelId(), cycle_id, exercice_id: exercice_id ?? null,
    compte: String(compte), assertion, pieces: [...pieces],
    conclusion: '', visa: null, etat: 'brouillon',
    created_at: maintenant(), updated_at: maintenant(),
  };
  await put('feuilles_revision', feuille);
  return { feuille };
}

export async function listerFeuilles(cycleId) {
  const feuilles = await getAll('feuilles_revision');
  return feuilles
    .filter((f) => f.cycle_id === cycleId)
    .sort((a, b) => String(a.compte).localeCompare(String(b.compte)));
}

// Après visa, toute modification repasse la feuille à « soumis » et annule le visa.
export async function modifierFeuille(id, { conclusion = null, pieces = null }) {
  const feuilles = await getAll('feuilles_revision');
  const f = feuilles.find((x) => x.id === id);
  if (!f) return { error: 'feuille introuvable' };
  if (conclusion !== null) f.conclusion = conclusion;
  if (pieces !== null) f.pieces = [...pieces];
  if (f.etat === 'valide') {
    f.etat = 'soumis';
    f.visa = null;
  }
  f.updated_at = maintenant();
  await put('feuilles_revision', f);
  return { feuille: f };
}

export async function viserFeuille(id, acteur) {
  const feuilles = await getAll('feuilles_revision');
  const f = feuilles.find((x) => x.id === id);
  if (!f) return { error: 'feuille introuvable' };
  f.etat = 'valide';
  f.visa = { acteur: acteur || 'réviseur', ts: maintenant() };
  f.updated_at = maintenant();
  await put('feuilles_revision', f);
  return { feuille: f };
}

// ---------------------------------------------------------------------------
// EEC-6 — Verrouillage de cycle puis d'exercice
// ---------------------------------------------------------------------------

// Verrouillage refusé tant que toutes les feuilles du cycle ne sont pas validées.
export async function verrouillerCycle(cycleId) {
  const cycles = await getAll('cycles');
  const cycle = cycles.find((c) => c.id === cycleId);
  if (!cycle) return { error: 'cycle introuvable' };
  if (!cycle.exercice_id) return { error: 'cycle non instancié sur un exercice' };
  if (cycle.verrouille) return { error: 'cycle déjà verrouillé' };
  const feuilles = await listerFeuilles(cycleId);
  if (!feuilles.length) return { error: 'aucune feuille de révision sur le cycle' };
  const nonValidees = feuilles.filter((f) => f.etat !== 'valide');
  if (nonValidees.length) {
    return { error: `${nonValidees.length} feuille(s) non validée(s)`, feuilles: nonValidees };
  }
  cycle.verrouille = true;
  cycle.verrouille_ts = maintenant();
  await put('cycles', cycle);
  return { cycle };
}

// Réouverture réservée au responsable : motif obligatoire, tracé sur le cycle.
export async function reouvrirCycle(cycleId, motif) {
  if (!motif || !String(motif).trim()) return { error: 'motif de réouverture requis' };
  const cycles = await getAll('cycles');
  const cycle = cycles.find((c) => c.id === cycleId);
  if (!cycle) return { error: 'cycle introuvable' };
  if (!cycle.verrouille) return { error: 'cycle non verrouillé' };
  cycle.verrouille = false;
  cycle.reouverture = { motif: String(motif).trim(), ts: maintenant() };
  await put('cycles', cycle);
  return { cycle };
}

// Garde-fou de saisie : une écriture sur un compte d'un cycle verrouillé de
// l'exercice est refusée.
export async function ecritureAutorisee(compteId, exerciceId) {
  const comptes = await getAll('comptes');
  const compte = comptes.find((c) => c.id === compteId);
  if (!compte) return { autorisee: true };
  const cycles = await getAll('cycles');
  const bloque = cycles.find(
    (c) => c.verrouille && c.exercice_id === exerciceId && compteDansCycle(compte, c)
  );
  if (bloque) return { autorisee: false, cycle: bloque, error: `cycle « ${bloque.nom} » verrouillé` };
  return { autorisee: true };
}

// ---------------------------------------------------------------------------
// EEC-7 — Fiche client LCB-FT
// ---------------------------------------------------------------------------

export const CLASSES_RISQUE = ['allégé', 'normal', 'renforcé'];
export const SEUIL_BENEFICIAIRE_EFFECTIF = 25; // % de détention (art. L. 561-2-2 CMF)

export function beneficiairesEffectifs(beneficiaires = []) {
  return beneficiaires.filter((b) => (Number(b.pct) || 0) >= SEUIL_BENEFICIAIRE_EFFECTIF);
}

// Classification déterministe : renforcé si PEP ou pays liste GAFI, normal si
// bénéficiaire effectif ≥ 25 %, allégé sinon.
export function classerRisque({ pep = false, pays_risque = false, beneficiaires = [] }) {
  if (pep || pays_risque) return 'renforcé';
  if (beneficiairesEffectifs(beneficiaires).length) return 'normal';
  return 'allégé';
}

export async function creerFicheLcb({ client_id = null, nom_client, beneficiaires = [], pep = false, pays_risque = false }) {
  nom_client = String(nom_client || '').trim();
  if (!nom_client && !client_id) return { error: 'nom_client ou client_id requis' };
  const toutes = await getAll('fiches_lcb');
  if (client_id && toutes.some((f) => f.client_id === client_id)) {
    return { error: 'fiche LCB-FT déjà existante pour ce client' };
  }
  const fiche = {
    id: nouvelId(), client_id, nom_client,
    beneficiaires: beneficiaires.map((b) => ({ nom: String(b.nom || ''), pct: Number(b.pct) || 0 })),
    pep: !!pep, pays_risque: !!pays_risque,
    classe_risque: classerRisque({ pep, pays_risque, beneficiaires }),
    evenements: [],
    created_at: maintenant(), updated_at: maintenant(),
  };
  await put('fiches_lcb', fiche);
  return { fiche };
}

export async function majFicheLcb(id, modifs = {}) {
  const toutes = await getAll('fiches_lcb');
  const f = toutes.find((x) => x.id === id);
  if (!f) return { error: 'fiche introuvable' };
  if (modifs.beneficiaires) f.beneficiaires = modifs.beneficiaires.map((b) => ({ nom: String(b.nom || ''), pct: Number(b.pct) || 0 }));
  if (modifs.pep !== undefined) f.pep = !!modifs.pep;
  if (modifs.pays_risque !== undefined) f.pays_risque = !!modifs.pays_risque;
  f.classe_risque = classerRisque(f);
  f.evenements.push({ ts: maintenant(), detail: modifs.detail || 'mise à jour' });
  f.updated_at = maintenant();
  await put('fiches_lcb', f);
  return { fiche: f };
}

export async function listerFichesLcb() {
  return (await getAll('fiches_lcb')).sort((a, b) => a.nom_client.localeCompare(b.nom_client));
}

// ---------------------------------------------------------------------------
// EEC-8 — Journal des déclarations de soupçon
// ---------------------------------------------------------------------------

// Store volontairement tenu à l'écart de tout export FEC / export client.
export const STORES_EXCLUS_FEC = ['declarations_lcb'];

export async function enregistrerDeclaration({ reference, objet }) {
  reference = String(reference || '').trim();
  if (!reference) return { error: 'référence Tracfin requise' };
  const d = { id: nouvelId(), ts: maintenant(), reference, objet: String(objet || '') };
  await put('declarations_lcb', d);
  return { declaration: d };
}

export async function listerDeclarations() {
  return (await getAll('declarations_lcb')).sort((a, b) => a.ts.localeCompare(b.ts));
}

// ---------------------------------------------------------------------------
// EEC-9 — Tableau de bord vigilance de la structure (indicateurs NPLAB)
// ---------------------------------------------------------------------------

export async function indicateursLcb(dateRef = null) {
  const fiches = await listerFichesLcb();
  const ref = dateRef ? new Date(dateRef) : new Date();
  const anneeMs = 365 * 24 * 3600 * 1000;
  const parClasse = { 'allégé': 0, normal: 0, 'renforcé': 0 };
  let pep = 0, paysRisque = 0, aJour = 0, aReviser = 0;
  for (const f of fiches) {
    parClasse[f.classe_risque] = (parClasse[f.classe_risque] || 0) + 1;
    if (f.pep) pep++;
    if (f.pays_risque) paysRisque++;
    if (ref - new Date(f.updated_at) <= anneeMs) aJour++; else aReviser++;
  }
  return {
    total: fiches.length,
    par_classe: parClasse,
    pep,
    pays_risque: paysRisque,
    fiches_a_jour: aJour,
    fiches_a_reviser: aReviser,
  };
}
