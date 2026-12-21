// EF-53 : tests du module central propositions.js (dédup/obsolescence, validation expert).
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; if (v.id == null) v.id = stores[s].length + 1; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  creerProposition, validerAction, validerProposition, corrigerAction,
  listerPropositions, cleMetier, propagerObsolete,
} from '../../../app/static/js/propositions.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [{ id: 10, numero: '606000', libelle: 'Fournitures' }];
  stores.tiers = [{ id: 5, nom: 'FOURNISSEUR X', compte_aux: '401000' }];
});

const actionTiers = (siret = '12345678901234') => ({
  op: 'insert_tiers',
  data: { type: 'fournisseur', nom: 'FOURNISSEUR X', siret, adresse: { ligne1: '1 rue de Paris', cp: '75001', ville: 'Paris', pays: 'FR' } },
  justification: 'création tiers depuis facture',
});
const actionEcriture = (montant = 120) => ({
  op: 'insert_ecriture',
  data: { date: '2026-03-15', journal: 'AC', compte_id: 10, libelle: 'Fourniture', debit: montant, credit: 0, piece_ref: 'FACT001' },
  justification: 'écriture facture',
});

describe('cleMetier (dédup)', () => {
  it('même siret -> même clé', () => {
    expect(cleMetier(actionTiers('111'))).toBe(cleMetier(actionTiers('111')));
    expect(cleMetier(actionTiers('111'))).not.toBe(cleMetier(actionTiers('222')));
  });
  it('écriture : clé sur date/compte/montant/piece', () => {
    expect(cleMetier(actionEcriture(120))).toBe(cleMetier(actionEcriture(120)));
    expect(cleMetier(actionEcriture(120))).not.toBe(cleMetier(actionEcriture(121)));
  });
});

describe('creerProposition : obsolescence dans une session', () => {
  it('deux insert_tiers identiques dans la même session -> 2e obsolète avec remplace', async () => {
    const p1 = await creerProposition({ session_id: 's1', type_document: 'facture', actions: [actionTiers()] });
    const p2 = await creerProposition({ session_id: 's1', type_document: 'note_frais', actions: [actionTiers()] });
    expect(p1.actions[0].statut).toBe('propose');
    expect(p2.actions[0].statut).toBe('obsolete');
    expect(p2.actions[0].remplace).toBe(p1.actions[0].id);
  });
  it('sessions différentes -> pas de dédup', async () => {
    await creerProposition({ session_id: 's1', actions: [actionTiers()] });
    const p2 = await creerProposition({ session_id: 's2', actions: [actionTiers()] });
    expect(p2.actions[0].statut).toBe('propose');
  });
});

describe('validation expert', () => {
  it('validerAction insert_ecriture -> ecriture etat=valide + apprentissage', async () => {
    const p = await creerProposition({ session_id: 's1', actions: [actionEcriture()] });
    const res = await validerAction(p.actions[0].id);
    expect(res.ok).toBe(true);
    const ecritures = stores.ecritures || [];
    expect(ecritures).toHaveLength(1);
    expect(ecritures[0].etat).toBe('valide'); // seul endroit où etat='valide'
    expect(ecritures[0].debit).toBe(120);
    expect((stores.apprentissage || [])).toHaveLength(1);
    const props = await listerPropositions({ session_id: 's1' });
    expect(props[0].actions[0].statut).toBe('valide');
  });

  it('validerAction insert_ecriture -> commentaire local porté sur l\'écriture (hors FEC)', async () => {
    const p = await creerProposition({
      session_id: 's1',
      actions: [{ op: 'insert_ecriture', data: { date: '2026-03-15', journal: 'AC', compte_id: 10, libelle: 'Péage', commentaire: 'trajet du 23/05 et 24/05', debit: 12, credit: 0, piece_ref: 'NF1' } }],
    });
    await validerAction(p.actions[0].id);
    const ecritures = stores.ecritures || [];
    expect(ecritures[0].commentaire).toBe('trajet du 23/05 et 24/05');
    expect(ecritures[0].libelle).toBe('Péage'); // libellé = EcritureLib à l'export FEC
  });

  it('validerAction insert_tiers -> tiers créé avec tous les champs légaux', async () => {
    const p = await creerProposition({ session_id: 's1', actions: [actionTiers()] });
    await validerAction(p.actions[0].id);
    const tiers = (stores.tiers || []).find((t) => t.siret === '12345678901234');
    expect(tiers).toBeTruthy();
    expect(tiers.adresse.ville).toBe('Paris');
    expect(tiers.type).toBe('fournisseur');
  });

  it('propagerObsolete : valider le tiers rend obsolète l\'action qui le remplace', async () => {
    const p1 = await creerProposition({ session_id: 's1', actions: [actionTiers('111')] });
    const p2 = await creerProposition({ session_id: 's1', actions: [actionTiers('111')] });
    await validerAction(p1.actions[0].id);
    const props = await listerPropositions({ session_id: 's1' });
    const a2 = props.find((p) => p.id === p2.id).actions[0];
    expect(a2.statut).toBe('obsolete');
  });

  it('validerProposition : dépendances d\'abord (tiers avant écriture)', async () => {
    const p = await creerProposition({
      session_id: 's1',
      actions: [
        { ...actionEcriture(), depend_de: ['A1'] },
        { ...actionTiers(), },
      ],
    });
    // renomme l'id du tiers pour la dépendance
    p.actions[1].id = 'A1';
    const res = await validerProposition(p.id);
    expect(res.ok).toBe(true);
    expect(stores.tiers.some((t) => t.siret === '12345678901234')).toBe(true);
    expect((stores.ecritures || [])).toHaveLength(1);
  });
});

describe('corrigerAction', () => {
  it('refuse le statut valide (validation interdite hors UI)', async () => {
    const p = await creerProposition({ session_id: 's1', actions: [actionEcriture()] });
    await expect(corrigerAction(p.actions[0].id, { statut: 'valide' })).rejects.toThrow('interdite');
  });
  it('applique un patch data et passe en brouillon', async () => {
    const p = await creerProposition({ session_id: 's1', actions: [actionEcriture()] });
    const a = await corrigerAction(p.actions[0].id, { data: { libelle: 'corrigé' } });
    expect(a.data.libelle).toBe('corrigé');
    expect(a.statut).toBe('brouillon');
  });
});
