import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  CYCLES_DEFAUT, creerCycle, seedCyclesDefaut, listerCycles, compteDansCycle,
  comptesDuCycle, instancierCycle,
  creerFeuille, listerFeuilles, modifierFeuille, viserFeuille,
  verrouillerCycle, reouvrirCycle, ecritureAutorisee,
  CLASSES_RISQUE, SEUIL_BENEFICIAIRE_EFFECTIF, beneficiairesEffectifs, classerRisque,
  creerFicheLcb, majFicheLcb, listerFichesLcb,
  STORES_EXCLUS_FEC, enregistrerDeclaration, listerDeclarations,
  indicateursLcb,
} from '../../../app/static/js/expert.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [
    { id: 1, numero: '401001', libelle: 'Fournisseurs' },
    { id: 2, numero: '607000', libelle: 'Achats marchandises' },
    { id: 3, numero: '411001', libelle: 'Clients' },
    { id: 4, numero: '512000', libelle: 'Banque' },
  ];
  stores.ecritures = [];
  stores.exercices = [{ id: 100, cloture: false }];
});

describe('EEC-4 — cycles (EF-45)', () => {
  it('seedCyclesDefaut livre la bibliothèque et est idempotent', async () => {
    const crees = await seedCyclesDefaut();
    expect(crees).toHaveLength(CYCLES_DEFAUT.length);
    expect(await seedCyclesDefaut()).toHaveLength(0);
    expect(await listerCycles()).toHaveLength(CYCLES_DEFAUT.length);
  });

  it('creerCycle : anti-doublon sur le code, validation', async () => {
    const r = await creerCycle({ code: 'rh', nom: 'Ressources humaines', comptes: ['421'] });
    expect(r.cycle.comptes).toEqual(['421']);
    expect((await creerCycle({ code: 'rh', nom: 'Autre' })).error).toMatch(/déjà utilisé/);
    expect((await creerCycle({ code: '', nom: 'X' })).error).toMatch(/requis/);
  });

  it('compteDansCycle : filtrage par préfixe de numéro', async () => {
    const { cycle } = await creerCycle({ code: 'achats', nom: 'Achats', comptes: ['401', '60'] });
    expect(compteDansCycle({ numero: '401001' }, cycle)).toBe(true);
    expect(compteDansCycle({ numero: '607000' }, cycle)).toBe(true);
    expect(compteDansCycle({ numero: '411001' }, cycle)).toBe(false);
  });

  it('instancierCycle crée les feuilles du programme et fige l\'exercice', async () => {
    const { cycle } = await creerCycle({
      code: 'achats', nom: 'Achats', comptes: ['401', '60'],
      programme: [{ compte: '401', assertion: 'Exhaustivité des dettes' }],
    });
    const r = await instancierCycle(cycle.id, 100);
    expect(r.cycle.exercice_id).toBe(100);
    expect(r.feuilles).toHaveLength(1);
    expect(r.feuilles[0].etat).toBe('brouillon');
    expect((await instancierCycle(cycle.id, 100)).error).toMatch(/déjà instancié/);
    // Sans programme : une feuille par préfixe de compte
    const { cycle: c2 } = await creerCycle({ code: 'treso', nom: 'Trésorerie', comptes: ['5'] });
    const r2 = await instancierCycle(c2.id, 100);
    expect(r2.feuilles).toHaveLength(1);
    expect(r2.feuilles[0].assertion).toMatch(/Exhaustivité/);
  });

  it('comptesDuCycle : solde, nb écritures, feuilles liées (vue Comptes du cycle)', async () => {
    const { cycle } = await creerCycle({ code: 'achats', nom: 'Achats', comptes: ['401', '60'] });
    await instancierCycle(cycle.id, 100);
    stores.ecritures.push(
      { id: 1, compte_id: 1, exercice_id: 100, debit: 0, credit: 250, etat: 'valide' },
      { id: 2, compte_id: 1, exercice_id: 100, debit: 100, credit: 0, etat: 'brouillon' },
      { id: 3, compte_id: 1, exercice_id: 100, debit: 999, credit: 0, etat: 'erreur' },
      { id: 4, compte_id: 3, exercice_id: 100, debit: 50, credit: 0, etat: 'valide' },
    );
    const liste = await comptesDuCycle(cycle.id, 100);
    expect(liste.map((c) => c.numero)).toEqual(['401001', '607000']);
    expect(liste[0].solde).toBeCloseTo(-150); // -250 + 100, état 'erreur' exclu
    expect(liste[0].nb_ecritures).toBe(2);
    expect(liste[0].feuilles).toHaveLength(1);
    expect((await comptesDuCycle(9999)).error).toMatch(/introuvable/);
  });
});

describe('EEC-5 — feuille de révision (EF-45)', () => {
  it('création, visa, modification post-visa → retour « soumis » et visa annulé', async () => {
    const { cycle } = await creerCycle({ code: 'ventes', nom: 'Ventes', comptes: ['411'] });
    const { feuille } = await creerFeuille({ cycle_id: cycle.id, exercice_id: 100, compte: '411', assertion: 'Exhaustivité' });
    expect(feuille.etat).toBe('brouillon');
    const visee = await viserFeuille(feuille.id, 'M. Martin');
    expect(visee.feuille.etat).toBe('valide');
    expect(visee.feuille.visa.acteur).toBe('M. Martin');
    const mod = await modifierFeuille(feuille.id, { conclusion: 'solde rapproché' });
    expect(mod.feuille.etat).toBe('soumis');
    expect(mod.feuille.visa).toBeNull();
    expect(mod.feuille.conclusion).toBe('solde rapproché');
    expect((await viserFeuille(9999, 'x')).error).toMatch(/introuvable/);
  });

  it('listerFeuilles filtre par cycle et trie par compte', async () => {
    const { cycle } = await creerCycle({ code: 'c', nom: 'C', comptes: ['70', '401'] });
    await creerFeuille({ cycle_id: cycle.id, compte: '70' });
    await creerFeuille({ cycle_id: cycle.id, compte: '401' });
    const { cycle: autre } = await creerCycle({ code: 'c2', nom: 'C2', comptes: ['5'] });
    await creerFeuille({ cycle_id: autre.id, compte: '5' });
    const l = await listerFeuilles(cycle.id);
    expect(l.map((f) => f.compte)).toEqual(['401', '70']);
  });
});

describe('EEC-6 — verrouillage de cycle (EF-45)', () => {
  async function cycleAvecFeuilles(nbFeuilles = 2) {
    const { cycle } = await creerCycle({ code: 'treso', nom: 'Trésorerie', comptes: ['5', '512'] });
    await instancierCycle(cycle.id, 100);
    const feuilles = await listerFeuilles(cycle.id);
    return { cycle, feuilles };
  }

  it('verrouillage refusé tant que des feuilles ne sont pas validées', async () => {
    const { cycle, feuilles } = await cycleAvecFeuilles();
    const r1 = await verrouillerCycle(cycle.id);
    expect(r1.error).toMatch(/non validée/);
    for (const f of feuilles) await viserFeuille(f.id, 'reviseur');
    const r2 = await verrouillerCycle(cycle.id);
    expect(r2.cycle.verrouille).toBe(true);
    expect((await verrouillerCycle(cycle.id)).error).toMatch(/déjà verrouillé/);
  });

  it('verrouillage refusé sans feuille / sans exercice', async () => {
    const { cycle } = await creerCycle({ code: 'x', nom: 'X', comptes: ['5'] });
    expect((await verrouillerCycle(cycle.id)).error).toMatch(/non instancié/);
    await instancierCycle(cycle.id, 100);
    // feuilles existent (programme par défaut) → ok, on teste le cas vide via cycle sans comptes
    const { cycle: vide } = await creerCycle({ code: 'vide', nom: 'Vide', comptes: [] });
    await instancierCycle(vide.id, 100);
    expect((await verrouillerCycle(vide.id)).error).toMatch(/aucune feuille/);
  });

  it('réouverture avec motif obligatoire et tracé', async () => {
    const { cycle, feuilles } = await cycleAvecFeuilles();
    for (const f of feuilles) await viserFeuille(f.id, 'r');
    await verrouillerCycle(cycle.id);
    expect((await reouvrirCycle(cycle.id, '')).error).toMatch(/motif/);
    const r = await reouvrirCycle(cycle.id, 'erreur de lettrage détectée en contrôle qualité');
    expect(r.cycle.verrouille).toBe(false);
    expect(r.cycle.reouverture.motif).toMatch(/lettrage/);
  });

  it('ecritureAutorisee bloque un compte de cycle verrouillé sur l\'exercice', async () => {
    const { cycle, feuilles } = await cycleAvecFeuilles();
    expect((await ecritureAutorisee(4, 100)).autorisee).toBe(true);
    for (const f of feuilles) await viserFeuille(f.id, 'r');
    await verrouillerCycle(cycle.id);
    const r = await ecritureAutorisee(4, 100); // compte 512000 = banque, dans le cycle
    expect(r.autorisee).toBe(false);
    expect(r.cycle.id).toBe(cycle.id);
    // même compte, autre exercice → autorisé
    expect((await ecritureAutorisee(4, 200)).autorisee).toBe(true);
  });
});

describe('EEC-7 — fiche LCB-FT (EF-45)', () => {
  it('bénéficiaires effectifs au seuil de 25 % et classification du risque', () => {
    expect(SEUIL_BENEFICIAIRE_EFFECTIF).toBe(25);
    expect(beneficiairesEffectifs([{ nom: 'A', pct: 30 }, { nom: 'B', pct: 10 }]).map((b) => b.nom)).toEqual(['A']);
    expect(classerRisque({ pep: true })).toBe('renforcé');
    expect(classerRisque({ pays_risque: true })).toBe('renforcé');
    expect(classerRisque({ beneficiaires: [{ nom: 'A', pct: 40 }] })).toBe('normal');
    expect(classerRisque({})).toBe('allégé');
    expect(CLASSES_RISQUE).toEqual(['allégé', 'normal', 'renforcé']);
  });

  it('création avec classe calculée, anti-doublon client, maj tracée', async () => {
    const r = await creerFicheLcb({
      client_id: 42, nom_client: 'Société X',
      beneficiaires: [{ nom: 'Mme A', pct: 60 }], pep: false, pays_risque: false,
    });
    expect(r.fiche.classe_risque).toBe('normal');
    expect((await creerFicheLcb({ client_id: 42, nom_client: 'Société X' })).error).toMatch(/déjà existante/);
    expect((await creerFicheLcb({ nom_client: '' })).error).toMatch(/requis/);
    const maj = await majFicheLcb(r.fiche.id, { pep: true, detail: 'client devenu PEP' });
    expect(maj.fiche.classe_risque).toBe('renforcé');
    expect(maj.fiche.evenements).toHaveLength(1);
    expect(maj.fiche.evenements[0].detail).toMatch(/PEP/);
    expect((await majFicheLcb(9999, {})).error).toMatch(/introuvable/);
    expect((await listerFichesLcb())).toHaveLength(1);
  });
});

describe('EEC-8 — journal des déclarations (EF-45)', () => {
  it('enregistrement avec référence requise et listage trié', async () => {
    expect((await enregistrerDeclaration({ reference: '' })).error).toMatch(/référence/);
    const d1 = await enregistrerDeclaration({ reference: 'TRACFIN-2026-001', objet: 'opérations atypiques' });
    const d2 = await enregistrerDeclaration({ reference: 'TRACFIN-2026-002', objet: 'autre' });
    expect(d1.declaration.reference).toBe('TRACFIN-2026-001');
    const liste = await listerDeclarations();
    expect(liste).toHaveLength(2);
  });

  it('non-régression : le store declarations_lcb est exclu du flux FEC', () => {
    expect(STORES_EXCLUS_FEC).toContain('declarations_lcb');
    const srcFec = readFileSync(join(__dirname, '../../../app/static/js/fec.js'), 'utf8');
    expect(srcFec).not.toContain('declarations_lcb');
    expect(srcFec).not.toContain('fiches_lcb');
  });
});

describe('EEC-9 — indicateurs LCB-FT de la structure (EF-45)', () => {
  it('calcule par classe, PEP, pays à risque, fiches à jour / à réviser', async () => {
    const maintenant = new Date().toISOString();
    const vieux = new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString();
    await creerFicheLcb({ nom_client: 'A', beneficiaires: [{ nom: 'x', pct: 50 }] }); // normal, à jour
    await creerFicheLcb({ nom_client: 'B', pep: true }); // renforcé, à jour
    const { fiche: f3 } = await creerFicheLcb({ nom_client: 'C' }); // allégé
    stores.fiches_lcb.find((f) => f.id === f3.id).updated_at = vieux; // à réviser
    const viaApi = await indicateursLcb();
    expect(viaApi.total).toBe(3);
    expect(viaApi.par_classe).toEqual({ 'allégé': 1, normal: 1, 'renforcé': 1 });
    expect(viaApi.pep).toBe(1);
    expect(viaApi.pays_risque).toBe(0);
    expect(viaApi.fiches_a_jour).toBe(2);
    expect(viaApi.fiches_a_reviser).toBe(1);
    expect(maintenant).toBeTruthy();
  });
});
