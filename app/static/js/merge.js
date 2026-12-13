// EF-18 : merge des actions serveur dans l'état local (protocole client/serveur).
// Règles simples : modification -> dernière (LWW par ts) ; double suppression -> no-op ;
// double ajout -> on insère (deux clients ayant ajouté la même chose = deux lignes).

export function canonicalEcriture(e) {
  return [
    e.date, e.journal_id, e.compte_id, e.libelle,
    Number(e.debit), Number(e.credit),
    e.etat || 'brouillon', e.exercice_id ?? null,
  ].join('|');
}

export function applyActions(localEcritures, actions) {
  const out = new Map(localEcritures.map((e) => [e.id, e]));
  for (const a of actions) {
    let data = {};
    try {
      data = JSON.parse(a.data || '{}');
    } catch (e) {
      continue;
    }
    const ts = a.ts || '';
    if (a.op === 'insert_ecriture') {
      const id = data.id ?? a.ecriture_id ?? `srv-${a.hash}`;
      // rejoue de sa propre action (même contenu + même ts) : on ne duplique pas
      const replay = [...out.values()].some(
        (e) => canonicalEcriture(e) === canonicalEcriture(data) && (e.ts || '') === ts,
      );
      if (!replay && !out.has(id)) {
        out.set(id, { ...data, id, ts });
      }
    } else if (a.op === 'update_ecriture') {
      const cur = out.get(data.id);
      if (!cur) continue; // update d'une ligne supprimée : no-op
      if ((cur.ts || '') > ts) continue; // LWW : on garde la plus récente
      out.set(data.id, { ...cur, ...data, ts });
    } else if (a.op === 'delete_ecriture') {
      out.delete(data.id); // double suppression : no-op si déjà absent
    }
  }
  return [...out.values()];
}
