// EF-53 : module central des PROPOSITIONS D'ACTIONS.
// Tout module ramenant des données externes (banque Powens, SuperPDP, fichiers
// PDF/XML uploadés, notes de frais, connecteurs Drive, import FEC N-1) produit une
// proposition = LISTE D'ACTIONS (insert_tiers / update_tiers / insert_compte /
// insert_ecriture), jamais une écriture directe. Seul l'expert valide (UI) :
// la validation est le seul endroit où une écriture passe etat='valide'.
// Le MCP expose list_propositions / corriger_proposition mais JAMAIS la validation.
//
// Obsolescence : deux actions identiques dans la même session (même clé métier :
// tiers = SIRET ou nom normalisé, compte = numéro, écriture = clé FEC) -> la seconde
// est marquée 'obsolete' avec remplace=<id action existante>. À la validation d'une
// action, toute action qui la référence (remplace / depend_de) passe 'obsolete'.

import { getAll, put } from './db-local.js';
import { labelNorm, enregistrerApprentissage } from './documents-store.js';
import { repartitionPiecePourEcriture } from './imports.js';

export const STATUTS = ['propose', 'brouillon', 'valide', 'erreur', 'obsolete', 'duplicata'];
export const OPS = ['insert_tiers', 'update_tiers', 'insert_compte', 'insert_ecriture'];

// Clé métier de déduplication d'une action dans une session.
export function cleMetier(action) {
  const d = action.data || {};
  switch (action.op) {
    case 'insert_tiers':
      return `tiers:${(d.siret || labelNorm(d.nom || '')).toLowerCase()}`;
    case 'update_tiers':
      return `upd_tiers:${d.tiers_id}`;
    case 'insert_compte':
      return `compte:${String(d.numero || '').trim()}`;
    case 'insert_ecriture': {
      const m = Number(d.debit || 0) - Number(d.credit || 0);
      return `ecriture:${d.date}|${d.compte || d.compte_id}|${m.toFixed(2)}|${d.piece_ref || ''}`;
    }
    default:
      return `${action.op}:${JSON.stringify(d)}`;
  }
}

// Crée une proposition (liste d'actions) avec déduplication/obsolescence contre
// les actions déjà proposées dans la même session.
export async function creerProposition({ session_id, groupe_id, document_id, type_document, actions, piece_hash = null, source = null }) {
  const existantes = await getAll('actions_proposees');
  const deLaSession = existantes.filter((p) => p.session_id === session_id && p.statut !== 'valide');
  const clésPrises = new Map(); // cleMetier -> action existante
  for (const p of deLaSession) {
    for (const a of p.actions || []) {
      if (a.statut === 'obsolete') continue;
      clésPrises.set(cleMetier(a), a);
    }
  }
  const mesActions = (actions || []).map((a, i) => {
    const action = {
      id: `${Date.now()}-${i}-${Math.floor(Math.random() * 1e6)}`,
      op: a.op,
      data: a.data || {},
      justification: a.justification || '',
      preuve: a.preuve || null,
      remplace: null,
      depend_de: a.depend_de || [],
      statut: 'propose',
    };
    const existante = clésPrises.get(cleMetier(action));
    if (existante) {
      action.statut = 'obsolete';
      action.remplace = existante.id;
    } else {
      clésPrises.set(cleMetier(action), action);
    }
    return action;
  });
  const proposition = {
    session_id, groupe_id, document_id: document_id || null, type_document: type_document || '',
    statut: 'propose', actions: mesActions, piece_hash, source,
    created_at: new Date().toISOString(),
  };
  proposition.id = await put('actions_proposees', proposition);
  return proposition;
}

// Propage l'obsolescence : toute action qui REMPLACE actionId (doublon) passe 'obsolete'.
// Une action qui en dépend (depend_de) reste validable : sa dépendance est satisfaite.
export async function propagerObsolete(actionId) {
  const toutes = await getAll('actions_proposees');
  let modifie = false;
  for (const p of toutes) {
    let pMod = false;
    for (const a of p.actions || []) {
      if (a.id === actionId) continue;
      if (a.statut === 'obsolete' || a.statut === 'valide') continue;
      if (a.remplace === actionId) {
        a.statut = 'obsolete';
        pMod = true;
      }
    }
    if (pMod) {
      modifie = true;
      await put('actions_proposees', p);
    }
  }
  return modifie;
}

async function appliquerAction(action) {
  const d = action.data || {};
  if (action.op === 'insert_tiers') {
    const tiers = { ...d, id: undefined, created_at: new Date().toISOString() };
    return put('tiers', tiers);
  }
  if (action.op === 'update_tiers') {
    const tous = await getAll('tiers');
    const t = tous.find((x) => x.id === d.tiers_id);
    if (!t) throw new Error(`tiers ${d.tiers_id} introuvable`);
    const { tiers_id, ...changes } = d;
    return put('tiers', { ...t, ...changes, updated_at: new Date().toISOString() });
  }
  if (action.op === 'insert_compte') {
    return put('comptes', { numero: d.numero, libelle: d.libelle || d.numero, created_at: new Date().toISOString() });
  }
  if (action.op === 'insert_ecriture') {
    const ecritureId = await put('ecritures', {
      date: d.date, journal: d.journal || '', libelle: d.libelle || '',
      debit: Number(d.debit || 0), credit: Number(d.credit || 0),
      compte_id: d.compte_id || null, tiers_id: d.tiers_id || null,
      piece_ref: d.piece_ref || '', piece_hash: d.piece_hash || null,
      document_id: d.document_id || null,
      // commentaire libre (champ local — le FEC n'a pas de champ commentaire :
      // EcritureLib en est le seul champ texte, voir EF-73)
      commentaire: d.commentaire || '',
      // note de frais attachée à l'écriture comme pièce justificative (pièces dans pieces_nf)
      note_frais_id: d.note_frais_id || null,
      etat: 'valide', // SEUL endroit où etat='valide' est posé (validation expert)
      created_at: new Date().toISOString(),
    });
    // EF-75 : compte analytique de la pièce repris sur l'écriture validée
    if (d.document_id) await repartitionPiecePourEcriture(d.document_id, ecritureId);
    return ecritureId;
  }
  throw new Error(`op inconnue : ${action.op}`);
}

// Validation expert d'une action (UI uniquement). Applique l'action, marque 'valide',
// propage l'obsolescence, enregistre l'apprentissage libellé -> compte.
export async function validerAction(actionId) {
  const toutes = await getAll('actions_proposees');
  for (const p of toutes) {
    const a = (p.actions || []).find((x) => x.id === actionId);
    if (!a) continue;
    if (a.statut === 'obsolete') throw new Error('action obsolète, non validable');
    if (a.statut === 'valide') return { ok: true, dejaValide: true };
    await appliquerAction(a);
    a.statut = 'valide';
    if (a.op === 'insert_ecriture' && a.data.compte_id && a.data.libelle) {
      await enregistrerApprentissage(a.data.libelle, a.data.compte_id);
    }
    await put('actions_proposees', p);
    await propagerObsolete(actionId);
    return { ok: true };
  }
  throw new Error(`action ${actionId} introuvable`);
}

// Valide toutes les actions non obsolètes d'une proposition, dépendances d'abord
// (insert_tiers / update_tiers / insert_compte avant insert_ecriture).
export async function validerProposition(propositionId) {
  const toutes = await getAll('actions_proposees');
  const p = toutes.find((x) => x.id === propositionId);
  if (!p) throw new Error(`proposition ${propositionId} introuvable`);
  const ordre = { insert_tiers: 0, update_tiers: 0, insert_compte: 1, insert_ecriture: 2 };
  const aValider = (p.actions || [])
    .filter((a) => a.statut !== 'obsolete' && a.statut !== 'valide')
    .sort((a, b) => (ordre[a.op] ?? 9) - (ordre[b.op] ?? 9));
  const results = [];
  for (const a of aValider) {
    results.push({ action_id: a.id, ...(await validerAction(a.id)) });
  }
  p.statut = 'valide';
  await put('actions_proposees', p);
  return { ok: true, nb: results.length, results };
}

// Correction d'une action par l'expert (ou via MCP) : JAMAIS de statut 'valide'.
export async function corrigerAction(actionId, patch) {
  if (patch.statut === 'valide') throw new Error("la validation est interdite hors UI expert");
  const toutes = await getAll('actions_proposees');
  for (const p of toutes) {
    const a = (p.actions || []).find((x) => x.id === actionId);
    if (!a) continue;
    Object.assign(a, patch, { data: { ...a.data, ...(patch.data || {}) } });
    if (a.statut === 'propose' && patch.statut === undefined) a.statut = 'brouillon';
    await put('actions_proposees', p);
    return a;
  }
  throw new Error(`action ${actionId} introuvable`);
}

export async function listerPropositions(filtres = {}) {
  const toutes = await getAll('actions_proposees');
  return toutes.filter((p) =>
    (!filtres.session_id || p.session_id === filtres.session_id) &&
    (!filtres.statut || p.statut === filtres.statut) &&
    (!filtres.type_document || p.type_document === filtres.type_document) &&
    (!filtres.groupe_id || p.groupe_id === filtres.groupe_id)
  );
}
