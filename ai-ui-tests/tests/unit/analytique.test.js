import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  creerSection, listerSections, getSection, updateSection,
  desactiverSection, supprimerSection, repartirEcriture,
  repartitionsDeEcriture, balanceAnalytique, compteResultatAnalytique,
} from '../../../app/static/js/analytique.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [
    { id: 1, numero: '607000', libelle: 'Achats' },
    { id: 2, numero: '707000', libelle: 'Ventes' },
  ];
  stores.ecritures = [];
  stores.exercices = [{ id: 100 }];
});

describe('Analytique — sections', () => {
  it('creerSection valide et anti-doublon', async () => {
    const r = await creerSection({ code: 'PROJ1', libelle: 'Projet Alpha', type: 'projet' });
    expect(r.section.code).toBe('PROJ1');
    expect((await creerSection({ code: 'PROJ1', libelle: 'Autre' })).error).toMatch(/déjà utilisé/);
    expect((await creerSection({ code: '', libelle: 'X' })).error).toMatch(/requis/);
  });

  it('lister / desactiver / supprimer', async () => {
    const { section } = await creerSection({ code: 'DEP1', libelle: 'Département Nord', type: 'departement' });
    expect(await listerSections()).toHaveLength(1);
    expect(await listerSections(false)).toHaveLength(1);
    await desactiverSection(section.id);
    expect(await listerSections()).toHaveLength(0); // inactive filtrée
    expect(await listerSections(false)).toHaveLength(1);
    await supprimerSection(section.id);
    expect(await listerSections(false)).toHaveLength(0);
  });

  it('supprimerSection supprime aussi les répartitions', async () => {
    const { section } = await creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' });
    stores.ecritures = [{ id: 1, compte_id: 1, debit: 100, credit: 0, etat: 'valide', exercice_id: 100 }];
    await repartirEcriture(1, [{ section_id: section.id, pourcentage: 100 }], 'pourcentage');
    expect(stores.repartitions_analytiques).toHaveLength(1);
    await supprimerSection(section.id);
    expect(stores.repartitions_analytiques).toHaveLength(0);
  });
});

describe('Analytique — répartitions', () => {
  it('repartirEcriture en pourcentage valide la somme à 100', async () => {
    const { section: s1 } = await creerSection({ code: 'A', libelle: 'Section A', type: 'projet' });
    const { section: s2 } = await creerSection({ code: 'B', libelle: 'Section B', type: 'projet' });
    const r = await repartirEcriture(1, [
      { section_id: s1.id, pourcentage: 60 },
      { section_id: s2.id, pourcentage: 40 },
    ], 'pourcentage');
    expect(r.repartitions).toHaveLength(2);
    expect((await repartirEcriture(1, [{ section_id: s1.id, pourcentage: 50 }], 'pourcentage')).error).toMatch(/100/);
  });

  it('remplace les répartitions existantes', async () => {
    const { section: s1 } = await creerSection({ code: 'A', libelle: 'A', type: 'projet' });
    await repartirEcriture(1, [{ section_id: s1.id, pourcentage: 100 }], 'pourcentage');
    const { section: s2 } = await creerSection({ code: 'B', libelle: 'B', type: 'projet' });
    await repartirEcriture(1, [{ section_id: s2.id, pourcentage: 100 }], 'pourcentage');
    const reps = await repartitionsDeEcriture(1);
    expect(reps).toHaveLength(1);
    expect(reps[0].section_id).toBe(s2.id);
  });
});

describe('Analytique — balance et CR analytique', () => {
  it('balanceAnalytique agrège par section', async () => {
    const { section } = await creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' });
    stores.ecritures = [
      { id: 1, compte_id: 1, debit: 1000, credit: 0, etat: 'valide', exercice_id: 100 },
      { id: 2, compte_id: 1, debit: 500, credit: 0, etat: 'valide', exercice_id: 100 },
    ];
    await repartirEcriture(1, [{ section_id: section.id, pourcentage: 100 }], 'pourcentage');
    await repartirEcriture(2, [{ section_id: section.id, pourcentage: 100 }], 'pourcentage');
    const balance = await balanceAnalytique(100);
    expect(balance).toHaveLength(1);
    expect(balance[0].total_debit).toBe(1500); // 1000 + 500
    expect(balance[0].nb_ecritures).toBe(2);
  });

  it('compteResultatAnalytique sépare produits et charges', async () => {
    const { section } = await creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' });
    stores.ecritures = [
      { id: 1, compte_id: 2, debit: 0, credit: 5000, etat: 'valide', exercice_id: 100 }, // produit
      { id: 2, compte_id: 1, debit: 2000, credit: 0, etat: 'valide', exercice_id: 100 },  // charge
    ];
    await repartirEcriture(1, [{ section_id: section.id, pourcentage: 100 }], 'pourcentage');
    await repartirEcriture(2, [{ section_id: section.id, pourcentage: 100 }], 'pourcentage');
    const cr = await compteResultatAnalytique(100);
    expect(cr).toHaveLength(1);
    expect(cr[0].produits).toBe(5000);
    expect(cr[0].charges).toBe(2000);
    expect(cr[0].resultat).toBe(3000);
  });
});
