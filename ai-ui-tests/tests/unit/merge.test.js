import { describe, it, expect } from 'vitest';
import { applyActions, canonicalEcriture } from '../../../app/static/js/merge.js';

const e = (id, ts, libelle = 'L') => ({
  id, date: '2026-03-15', journal_id: 1, compte_id: 1,
  libelle, debit: 10, credit: 0, etat: 'brouillon', ts,
});

describe('applyActions (EF-18)', () => {
  it('insert : ajoute une nouvelle écriture serveur', () => {
    const out = applyActions([], [{
      op: 'insert_ecriture', ts: '2026-12-13T10:00:00+00:00', hash: 'h1',
      data: JSON.stringify({ id: 42, date: '2026-03-15', journal_id: 1, compte_id: 1, libelle: 'A', debit: 5, credit: 0 }),
    }]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe(42);
  });

  it('insert : rejoue de sa propre action (même contenu + ts) non dupliqué ; double ajout de deux clients inséré deux fois', () => {
    const local = [e(1, '2026-12-13T10:00:00+00:00', 'A')];
    const action = {
      op: 'insert_ecriture', ts: '2026-12-13T10:00:00+00:00', hash: 'h1',
      data: JSON.stringify({ id: 1, date: '2026-03-15', journal_id: 1, compte_id: 1, libelle: 'A', debit: 10, credit: 0 }),
    };
    expect(applyActions(local, [action])).toHaveLength(1); // rejoue
    const autreClient = { ...action, ts: '2026-12-13T10:05:00+00:00', hash: 'h2', data: JSON.stringify({ id: 99, date: '2026-03-15', journal_id: 1, compte_id: 1, libelle: 'A', debit: 10, credit: 0 }) };
    expect(applyActions(local, [autreClient])).toHaveLength(2); // double ajout
  });

  it('update : LWW, la plus récente gagne', () => {
    const local = [e(1, '2026-12-13T09:00:00+00:00', 'ancien')];
    const rec = { op: 'update_ecriture', ts: '2026-12-13T12:00:00+00:00', data: JSON.stringify({ id: 1, libelle: 'récent' }) };
    expect(applyActions(local, [rec])[0].libelle).toBe('récent');
    const old = { op: 'update_ecriture', ts: '2026-12-13T08:00:00+00:00', data: JSON.stringify({ id: 1, libelle: 'vieux' }) };
    expect(applyActions([e(1, '2026-12-13T12:00:00+00:00', 'récent')], [old])[0].libelle).toBe('récent');
  });

  it('delete : supprime ; double suppression = no-op', () => {
    const local = [e(1, 't1')];
    const del = { op: 'delete_ecriture', ts: 't2', data: JSON.stringify({ id: 1 }) };
    expect(applyActions(local, [del])).toHaveLength(0);
    expect(applyActions([], [del])).toHaveLength(0); // déjà absent : no-op
  });

  it('canonicalEcriture ignore la casse des montants', () => {
    expect(canonicalEcriture(e(1, 't', 'A'))).toBe(canonicalEcriture({ ...e(2, 'x', 'A'), debit: '10' }));
  });
});
