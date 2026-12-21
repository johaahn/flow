import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = { releve_lignes: [], ecritures: [] };
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
}));

import {
  propositionsPourGroupe, propositionsPourLigneBanque, appliquerPropositions,
  soldeRestantGroupe, validerLettrageDeLigne, refuserLettrageDeLigne, refuserLettragesDuGroupe,
  peutValiderLettrage, referencesDuGroupe, libelleContientReference,
} from '../../../app/static/js/lettrages.js';

beforeEach(() => { stores.releve_lignes = []; stores.ecritures = []; });

function ligneBanque(id, montant, date = '2026-03-20', tiersId = 7) {
  return { id, groupe_id: 'pdf:h' + id, role: 'ligne', montant, date, tiers_id: tiersId, libelle: 'VIR', statut: 'propose' };
}
function groupeFacture(groupeId, ttc, date = '2026-03-10', tiersId = 7) {
  return [
    { id: groupeId + '-c', groupe_id: groupeId, role: 'charge', montant: ttc, date, tiers_id: tiersId, statut: 'propose' },
    { id: groupeId + '-t', groupe_id: groupeId, role: 'tiers', montant: -ttc, date, tiers_id: tiersId, statut: 'propose' },
  ];
}

describe('lettrage banque <-> facture (EF-42)', () => {
  it('facture arrivée AVANT le relevé : proposition exact depuis les lignes bancaires', async () => {
    stores.releve_lignes.push(ligneBanque(1, -120, '2026-03-15'), ...groupeFacture('facturex:h9', 120));
    const props = propositionsPourGroupe('facturex:h9', stores.releve_lignes);
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ releve_ligne_id: 1, montant: 120, type: 'exact' });
    await appliquerPropositions(props);
    const l = stores.releve_lignes.find((x) => x.id === 1);
    expect(l.lettre_avec).toBe('facturex:h9');
    expect(l.lettre_statut).toBe('propose');
    expect(soldeRestantGroupe('facturex:h9', stores.releve_lignes)).toBe(120); // pas encore validé
    // garde-fou : tant que l'écriture associée n'est pas validée, le lettrage ne peut pas l'être
    const l1 = stores.releve_lignes.find((x) => x.id === 1);
    expect(peutValiderLettrage(l1, null)).toBe(false);
    await validerLettrageDeLigne(1);
    expect(stores.releve_lignes.find((x) => x.id === 1).lettre_statut).toBe('propose');
    // écriture créée mais encore brouillon -> toujours verrouillé
    l1.ecriture_id = 99;
    stores.ecritures.push({ id: 99, etat: 'brouillon' });
    expect(peutValiderLettrage(l1, stores.ecritures.find((e) => e.id === 99))).toBe(false);
    await validerLettrageDeLigne(1);
    expect(stores.releve_lignes.find((x) => x.id === 1).lettre_statut).toBe('propose');
    // écriture passée à 'valide' (comme la colonne État) -> le lettrage devient validable
    stores.ecritures[0].etat = 'valide';
    expect(peutValiderLettrage(l1, stores.ecritures.find((e) => e.id === 99))).toBe(true);
    await validerLettrageDeLigne(1);
    expect(stores.releve_lignes.find((x) => x.id === 1).lettre_statut).toBe('valide');
    expect(soldeRestantGroupe('facturex:h9', stores.releve_lignes)).toBe(0);
  });

  it('relevé arrivé AVANT la facture : proposition depuis la ligne bancaire vers la facture ouverte', async () => {
    stores.releve_lignes.push(ligneBanque(5, -200, '2026-04-01'));
    // la facture arrive ensuite
    stores.releve_lignes.push(...groupeFacture('superpdp:A1', 200, '2026-04-05'));
    const l = stores.releve_lignes.find((x) => x.id === 5);
    const props = propositionsPourLigneBanque(l, stores.releve_lignes);
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ releve_ligne_id: 5, groupe_id: 'superpdp:A1', montant: 200, type: 'exact' });
  });

  it('paiement partiel + combinaison multiple', () => {
    stores.releve_lignes.push(
      ligneBanque(1, -50, '2026-03-11'),
      ligneBanque(2, -70, '2026-03-12'),
      ...groupeFacture('facturex:h2', 120, '2026-03-10'),
    );
    const props = propositionsPourGroupe('facturex:h2', stores.releve_lignes);
    const multiple = props.find((p) => p.type === 'multiple');
    expect(multiple).toBeTruthy();
    expect(multiple.montant).toBe(120);
  });

  it('hors fenêtre de dates ou tiers différent : aucune proposition', () => {
    stores.releve_lignes.push(ligneBanque(1, -120, '2027-01-01'), ...groupeFacture('facturex:h3', 120, '2026-03-10'));
    expect(propositionsPourGroupe('facturex:h3', stores.releve_lignes)).toEqual([]);
    stores.releve_lignes.push(ligneBanque(2, -120, '2026-03-11', 99), ...groupeFacture('facturex:h4', 120, '2026-03-10', 7));
    expect(propositionsPourGroupe('facturex:h4', stores.releve_lignes)).toEqual([]);
  });

  it('refus de lettrage + refus en cascade si la facture est refusée (fr:210)', async () => {
    stores.releve_lignes.push(ligneBanque(1, -120, '2026-03-11'), ...groupeFacture('facturex:h5', 120));
    await appliquerPropositions(propositionsPourGroupe('facturex:h5', stores.releve_lignes));
    await refuserLettrageDeLigne(1);
    expect(stores.releve_lignes.find((x) => x.id === 1).lettre_statut).toBe('refuse');
    // cascade : nouveau lettrage proposé puis facture refusée
    stores.releve_lignes.push(ligneBanque(2, -120, '2026-03-12'));
    await appliquerPropositions(propositionsPourGroupe('facturex:h5', stores.releve_lignes));
    const nb = await refuserLettragesDuGroupe('facturex:h5');
    expect(nb).toBe(1);
    expect(stores.releve_lignes.find((x) => x.id === 2).lettre_statut).toBe('refuse');
  });

  it('PRIORITÉ référence : le libellé bancaire contenant la réf. facture prime sur le montant exact', () => {
    // ligne sans correspondance de montant, mais avec la référence dans le libellé
    const l = ligneBanque(1, -120, '2026-03-15');
    l.libelle = 'VIR FACT-2026-042 ACME';
    const g = groupeFacture('facturex:h6', 120, '2026-03-10');
    g[1].donnees_json = JSON.stringify({ number: 'FACT-2026-042' });
    stores.releve_lignes.push(l, ...g);
    const props = propositionsPourGroupe('facturex:h6', stores.releve_lignes);
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ releve_ligne_id: 1, montant: 120, type: 'reference' });
    // sens inverse : banque -> facture, la référence dans le libellé prime aussi
    const l2 = ligneBanque(2, -90, '2026-04-02');
    l2.libelle = 'PRLV SEPA REF FA-77';
    const g2 = groupeFacture('superpdp:B2', 90, '2026-04-05');
    g2[1].donnees_json = JSON.stringify({ number: 'FA-77' });
    stores.releve_lignes.push(l2, ...g2);
    const props2 = propositionsPourLigneBanque(l2, stores.releve_lignes);
    expect(props2.some((p) => p.type === 'reference' && p.groupe_id === 'superpdp:B2')).toBe(true);
    expect(libelleContientReference('virement fa-77 urgent', referencesDuGroupe(g2))).toBe(true);
    expect(libelleContientReference('VIR ACME', ['FA-77'])).toBe(false);
  });
});
