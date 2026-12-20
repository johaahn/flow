// EF-18 : merge des actions serveur dans l'état local (protocole client/serveur).
// Règles simples : modification -> dernière (LWW par ts) ; double suppression -> no-op ;
// double ajout -> on insère (deux clients ayant ajouté la même chose = deux lignes).
//
// EF-32 : détection des conflits de merge en local. Une action distante qui entre en
// conflit avec une opération locale non encore synchronisée (bloc présent dans
// `pendingBlocks`) ne écrase pas silencieusement l'état local : l'écriture locale est
// conservée, marquée `etat='conflit'` + `merge_error=<type>`, et déplacée sur le compte
// d'attente 471 (`compteAttenteId`). Le conflit est remonté dans `conflicts`.

export function canonicalEcriture(e) {
  return [
    e.date, e.journal_id, e.compte_id, e.libelle,
    Number(e.debit), Number(e.credit),
    e.etat || 'brouillon', e.exercice_id ?? null,
  ].join('|');
}

export const MERGE_ERRORS = {
  MODIFICATION: 'conflit_modification',
  SUPPRESSION: 'conflit_suppression',
  DOUBLON: 'conflit_doublon',
};

function parseData(a) {
  try {
    return JSON.parse(a.data || '{}');
  } catch (e) {
    return {};
  }
}

// Indexe les blocs locaux en attente : par écriture id, plus la liste des inserts.
function indexPending(pendingBlocks) {
  const byEcriture = new Map();
  const inserts = [];
  for (const b of pendingBlocks || []) {
    const data = parseData(b);
    const id = data.id ?? b.ecriture_id;
    if (b.op === 'insert_ecriture') {
      inserts.push({ block: b, data, canonical: canonicalEcriture(data) });
    } else if (id != null) {
      if (!byEcriture.has(id)) byEcriture.set(id, []);
      byEcriture.get(id).push({ block: b, data, op: b.op });
    }
  }
  return { byEcriture, inserts };
}

function markConflict(ecriture, type, compteAttenteId) {
  return {
    ...ecriture,
    etat: 'conflit',
    merge_error: type,
    compte_id: compteAttenteId ?? ecriture.compte_id,
  };
}

// Applique les actions serveur avec détection de conflits contre les blocs locaux
// en attente. Retourne { ecritures, conflicts }.
// - conflit_modification : update distant sur une écriture aussi modifiée localement ;
// - conflit_suppression  : update distant sur une écriture supprimée localement (ou
//   suppression distante d'une écriture modifiée localement) ;
// - conflit_doublon      : insert distant identique à un insert local en attente.
// Toute écriture en conflit (y compris recréée depuis l'action distante pour les cas
// suppression/doublon) part en état 'conflit' sur le compte d'attente 471.
export function applyActionsWithConflicts(localEcritures, actions, pendingBlocks = [], compteAttenteId = null) {
  const out = new Map(localEcritures.map((e) => [e.id, e]));
  const { byEcriture, inserts } = indexPending(pendingBlocks);
  const conflicts = [];

  const hasPendingOp = (id, ops) => {
    const l = byEcriture.get(id);
    if (!l) return false;
    return ops.some((op) => l.some((p) => p.op === op));
  };

  for (const a of actions) {
    const data = parseData(a);
    const ts = a.ts || '';
    if (a.op === 'insert_ecriture') {
      const id = data.id ?? a.ecriture_id ?? `srv-${a.hash}`;
      const replay = [...out.values()].some(
        (e) => canonicalEcriture(e) === canonicalEcriture(data) && (e.ts || '') === ts,
      );
      // EF-32 : insert distant identique à un insert local en attente -> conflit doublon :
      // l'écriture distante est créée en état 'conflit' sur le compte d'attente 471
      const doublon = inserts.find((p) => p.canonical === canonicalEcriture(data));
      if (doublon && !replay) {
        out.set(id, markConflict({ ...data, id, ts }, MERGE_ERRORS.DOUBLON, compteAttenteId));
        conflicts.push({ ecritureId: id, type: MERGE_ERRORS.DOUBLON, op: a.op, ts });
        continue;
      }
      if (!replay && !out.has(id)) {
        out.set(id, { ...data, id, ts });
      }
    } else if (a.op === 'update_ecriture') {
      const cur = out.get(data.id);
      // EF-32 : l'écriture a été supprimée localement (plus dans l'état local) mais modifiée
      // à distance -> conflit suppression : l'écriture distante est recréée en état 'conflit'
      // sur le compte d'attente 471
      if (!cur) {
        if (hasPendingOp(data.id, ['delete_ecriture'])) {
          const id = data.id ?? a.ecriture_id;
          out.set(id, markConflict({ ...data, id, ts }, MERGE_ERRORS.SUPPRESSION, compteAttenteId));
          conflicts.push({ ecritureId: id, type: MERGE_ERRORS.SUPPRESSION, op: a.op, ts });
        }
        continue; // update d'une ligne supprimée sans conflit local : no-op
      }
      // EF-32 : même écriture modifiée des deux côtés -> conflit modification
      if (hasPendingOp(data.id, ['update_ecriture'])) {
        out.set(data.id, markConflict(cur, MERGE_ERRORS.MODIFICATION, compteAttenteId));
        conflicts.push({ ecritureId: data.id, type: MERGE_ERRORS.MODIFICATION, op: a.op, ts });
        continue;
      }
      if ((cur.ts || '') > ts) continue; // LWW : on garde la plus récente
      out.set(data.id, { ...cur, ...data, ts });
    } else if (a.op === 'delete_ecriture') {
      const cur = out.get(data.id);
      // EF-32 : écriture modifiée localement mais supprimée à distance -> conflit suppression
      if (cur && hasPendingOp(data.id, ['update_ecriture'])) {
        out.set(data.id, markConflict(cur, MERGE_ERRORS.SUPPRESSION, compteAttenteId));
        conflicts.push({ ecritureId: data.id, type: MERGE_ERRORS.SUPPRESSION, op: a.op, ts });
        continue;
      }
      out.delete(data.id); // double suppression : no-op si déjà absent
    }
  }
  return { ecritures: [...out.values()], conflicts };
}

export function applyActions(localEcritures, actions) {
  return applyActionsWithConflicts(localEcritures, actions).ecritures;
}
