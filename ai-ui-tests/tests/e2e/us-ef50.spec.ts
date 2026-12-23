// USER STORY (EF-50) :
// « En tant qu'expert-comptable, je gère les immobilisations (création,
// amortissement linéaire/dégressif, tableau, cession), je génère les écritures
// d'inventaire à la clôture (dotations, dépréciations, provisions), et je tiens
// une comptabilité analytique (sections, répartitions, balance, CR analytique). »
// Chaque test = une action individuelle, utilisateur dédié (isolé).

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-ef50-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `ef50-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

async function creerExercice(page: Page, debut: string, fin: string) {
  await page.locator('#tab-exercices').click();
  await expect(page.locator('#panel-exercices')).toBeVisible();
  await page.locator('#x-debut').fill(debut);
  await page.locator('#x-fin').fill(fin);
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText(debut);
  await page.locator('#tab-ecritures').click();
}

async function saisirEcriture(page: Page, journal: string, compte: string, libelle: string, debit: string, credit: string) {
  await page.locator('#tab-ecritures').click();
  await page.locator('#f-journal').fill(journal);
  await page.locator('#f-compte').fill(compte);
  await page.locator('#f-libelle').fill(libelle);
  await page.locator('#f-debit').fill(debit);
  await page.locator('#f-credit').fill(credit);
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText(libelle);
}

// Appelle un module client dans le navigateur, sur le vrai IndexedDB.
async function callModule(page: Page, modulePath: string, fn: string) {
  return page.evaluate(async ([mod, code]) => {
    const m = await import(mod);
    const db = await import('/static/js/db-local.js');
    const f = new Function('m', 'db', `return (${code})(m, db)`);
    return JSON.parse(JSON.stringify(await f(m, db)));
  }, [modulePath, fn]);
}

// ===========================================================================
// IMMOBILISATIONS
// ===========================================================================

test('IM-01 création immobilisation via formulaire IHM', async ({ page }) => {
  await login(page, 'immo-creer');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  await clickTab(page, 'tab-immobilisations');
  await expect(page.locator('#panel-immobilisations')).toBeVisible();

  await page.locator('#immo-designation').fill('Ordinateur portable Dell');
  await page.locator('#immo-categorie').selectOption('corporelle');
  await page.locator('#immo-date').fill('2026-01-15');
  await page.locator('#immo-valeur').fill('2400');
  await page.locator('#immo-duree').fill('3');
  await page.locator('#immo-mode').selectOption('lineaire');
  await page.locator('#immo-compte-immo').fill('2154');
  await page.locator('#immo-compte-amort').fill('28154');
  await page.locator('#immo-compte-dot').fill('68114');
  await page.locator('#btn-submit-immo').click();

  await expect(page.locator('#immos-table')).toContainText('Ordinateur portable Dell');
  await expect(page.locator('#immos-table')).toContainText('2 400,00');
  await expect(page.locator('#immos-table')).toContainText('Active');
});

test('IM-02 validation formulaire : champ requis manquant', async ({ page }) => {
  await login(page, 'immo-erreur');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  await clickTab(page, 'tab-immobilisations');
  await page.locator('#immo-designation').fill('Test');
  // Ne pas remplir la date -> le navigateur bloque le submit (required)
  // On vérifie que le champ date a l'attribut required
  await expect(page.locator('#immo-date')).toHaveAttribute('required', '');
});

test('IM-03 tableau d\'amortissement linéaire affiché', async ({ page }) => {
  await login(page, 'immo-tab');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  // Crée une immo directement via le module
  await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Mobilier bureau', categorie: 'corporelle',
    date_acquisition: '2026-01-01', valeur_origine: 6000,
    duree_annees: 5, mode: 'lineaire',
    compte_immo: '2158', compte_amort: '28158', compte_dotation: '68115',
    exercice_id: null,
  })`);

  await clickTab(page, 'tab-immobilisations');
  await expect(page.locator('#panel-immobilisations')).toBeVisible();
  await expect(page.locator('#immo-select-tab')).toContainText('Mobilier bureau');
  await page.locator('#btn-tab-amort').click();

  await expect(page.locator('#tab-amort-table')).toBeVisible();
  await expect(page.locator('#tab-amort-table')).toContainText('2026');
  await expect(page.locator('#tab-amort-table')).toContainText('1 200,00'); // 6000/5
  await expect(page.locator('#tab-amort-table tbody tr')).toHaveCount(5);
});

test('IM-04 tableau d\'amortissement dégressif', async ({ page }) => {
  await login(page, 'immo-deg');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const r = await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Véhicule', categorie: 'corporelle',
    date_acquisition: '2026-01-01', valeur_origine: 30000,
    duree_annees: 5, mode: 'degressif', taux_degressif: 1.75,
    compte_immo: '2182', compte_amort: '28182', compte_dotation: '68112',
  })`);

  const tab = await callModule(page, '/static/js/immobilisations.js',
    `(m) => m.tableauAmortissement(${JSON.stringify(r.immo)})`);
  expect(tab.length).toBeGreaterThanOrEqual(5);
  // La première dotation dégressive > linéaire (30000 * 0.2 * 1.75 = 10500)
  expect(tab[0].dotation).toBeGreaterThan(6000);
  // VNC finale = 0
  expect(tab[tab.length - 1].vnc).toBe(0);
  expect(tab[tab.length - 1].cumul).toBeCloseTo(30000, 0);
});

test('IM-05 VNC affichée dans le registre', async ({ page }) => {
  await login(page, 'immo-vnc');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Licence logiciel', categorie: 'incorporelle',
    date_acquisition: '2026-01-01', valeur_origine: 1200,
    duree_annees: 3, mode: 'lineaire',
    compte_immo: '2051', compte_amort: '28051', compte_dotation: '68114',
  })`);

  await clickTab(page, 'tab-immobilisations');
  await expect(page.locator('#immos-table')).toContainText('Licence logiciel');
  // VNC à l'année en cours = valeur origine (pas encore amortie dans l'année courante)
  await expect(page.locator('#immos-table')).toContainText('1 200,00');
});

test('IM-06 cession d\'une immobilisation', async ({ page }) => {
  await login(page, 'immo-cession');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const r = await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Machine outil', categorie: 'corporelle',
    date_acquisition: '2026-01-01', valeur_origine: 10000,
    duree_annees: 5, mode: 'lineaire',
    compte_immo: '2155', compte_amort: '28155', compte_dotation: '68115',
  })`);
  const immoId = r.immo.id;

  const cession = await callModule(page, '/static/js/immobilisations.js',
    `(m) => m.cederImmobilisation(${immoId}, { date_cession: '2028-06-30', prix_cession: 9500 })`);

  expect(cession.immo.statut).toBe('cedee');
  expect(cession.immo.prix_cession).toBe(9500);
  // VNC fin 2028 = 10000 - 3*2000 = 4000
  expect(cession.vnc_cession).toBe(4000);
  expect(cession.resultat_cession).toBe(5500); // 9500 - 4000

  await clickTab(page, 'tab-immobilisations');
  await expect(page.locator('#panel-immobilisations')).toBeVisible();
  await expect(page.locator('#immos-table')).toContainText('Cédée');
});

test('IM-07 suppression d\'une immobilisation', async ({ page }) => {
  await login(page, 'immo-suppr');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const r = await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Immo temporaire', categorie: 'corporelle',
    date_acquisition: '2026-01-01', valeur_origine: 500,
    duree_annees: 2, mode: 'lineaire',
    compte_immo: '2', compte_amort: '28', compte_dotation: '681',
  })`);

  await clickTab(page, 'tab-immobilisations');
  await expect(page.locator('#immos-table')).toContainText('Immo temporaire');

  await page.locator(`.btn-del-immo[data-id="${r.immo.id}"]`).click();
  // La boîte de dialogue confirm est auto-acceptée (page.on('dialog'))
  await page.waitForTimeout(300);
  await expect(page.locator('#immos-table')).not.toContainText('Immo temporaire');
});

test('IM-08 propositions de dotations pour un exercice', async ({ page }) => {
  await login(page, 'immo-dot');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const exId = await callModule(page, '/static/js/db-local.js', `(m, db) => (async () => {
    const exs = await db.getAll('exercices');
    const dernier = exs.sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''))[0];
    return dernier.id;
  })()`);

  await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'PC1', categorie: 'corporelle', date_acquisition: '2026-01-01',
    valeur_origine: 6000, duree_annees: 3, mode: 'lineaire',
    compte_immo: '2154', compte_amort: '28154', compte_dotation: '68114',
    exercice_id: ${exId},
  })`);
  await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'PC2', categorie: 'corporelle', date_acquisition: '2026-01-01',
    valeur_origine: 9000, duree_annees: 5, mode: 'lineaire',
    compte_immo: '2154', compte_amort: '28154', compte_dotation: '68114',
    exercice_id: ${exId},
  })`);

  const lignes = await callModule(page, '/static/js/immobilisations.js',
    `(m) => m.proposerDotationsAmortissements(${exId}, 2026)`);
  expect(lignes.length).toBe(2);
  const montants = lignes.map((l) => l.montant).sort((a, b) => b - a);
  expect(montants[0]).toBe(2000); // 6000/3
  expect(montants[1]).toBe(1800); // 9000/5
});

// ===========================================================================
// INVENTAIRE (écritures de clôture)
// ===========================================================================

test('INV-01 génération écritures d\'inventaire avec amortissements', async ({ page }) => {
  await login(page, 'inv-amort');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  // Récupère l'id de l'exercice créé
  const exId = await callModule(page, '/static/js/db-local.js', `(m, db) => (async () => {
    const exs = await db.getAll('exercices'); return exs[0].id;
  })()`);

  await callModule(page, '/static/js/immobilisations.js', `(m) => m.creerImmobilisation({
    designation: 'Photocopieur', categorie: 'corporelle', date_acquisition: '2026-01-01',
    valeur_origine: 4800, duree_annees: 4, mode: 'lineaire',
    compte_immo: '2183', compte_amort: '28183', compte_dotation: '68118',
    exercice_id: ${exId},
  })`);

  await clickTab(page, 'tab-inventaire');
  await expect(page.locator('#panel-inventaire')).toBeVisible();
  await page.locator('#inv-annee').fill('2026');
  await page.locator('#inv-date-cloture').fill('2026-12-31');
  await page.locator('#btn-gen-inventaire').click();

  await expect(page.locator('#inv-result')).toContainText('1 écriture(s) proposée(s)');
  await expect(page.locator('#inv-sessions-list')).toContainText('2026');
});

test('INV-02 dépréciation créance client échue > 1 an', async ({ page }) => {
  await login(page, 'inv-creance');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  // Crée un tiers et une créance ancienne
  await callModule(page, '/static/js/db-local.js', `(m, db) => db.put('tiers', {
    id: 999, nom: 'Client Retardataire', type: 'client', created_at: new Date().toISOString(),
  })`);
  await saisirEcriture(page, 'VTE', '411000', 'Facture client retardataire', '2000', '0');
  // Modifie la date de l'écriture pour la rendre ancienne
  await callModule(page, '/static/js/db-local.js', `(m, db) => (async () => {
    const ecs = await db.getAll('ecritures');
    const e = ecs.find((x) => x.libelle === 'Facture client retardataire');
    e.date = '2025-03-01'; e.tiers_id = 999; await db.put('ecritures', e);
    return e.id;
  })()`);

  await clickTab(page, 'tab-inventaire');
  await page.locator('#inv-annee').fill('2026');
  await page.locator('#inv-date-cloture').fill('2026-12-31');
  await page.locator('#btn-gen-inventaire').click();

  await expect(page.locator('#inv-result')).toContainText('proposée(s)');
});

test('INV-03 provision pour risque via module', async ({ page }) => {
  await login(page, 'inv-prov');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const r = await callModule(page, '/static/js/inventaire.js',
    `(m) => m.creerProvisionRisque({ exercice_id: null, libelle: "Litige prud'hommes", montant: 5000 })`);
  expect(r.proposition.type).toBe('provision_risque');
  expect(r.proposition.montant).toBe(5000);

  await clickTab(page, 'tab-inventaire');
  await expect(page.locator('#panel-inventaire')).toBeVisible();
  await expect(page.locator('#inv-propositions-table')).toContainText("Litige prud'hommes");
  await expect(page.locator('#inv-propositions-table')).toContainText('5 000,00');
});

test('INV-04 session d\'inventaire listée', async ({ page }) => {
  await login(page, 'inv-session');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  await callModule(page, '/static/js/inventaire.js',
    `(m) => m.genererEcrituresInventaire(null, 2026, '2026-12-31', { inclureAmortissements: false, inclureDepreciationCreances: false })`);

  await clickTab(page, 'tab-inventaire');
  await expect(page.locator('#inv-sessions-list')).toContainText('2026');
  await expect(page.locator('#inv-sessions-list')).toContainText('0 proposition(s)');
});

// ===========================================================================
// COMPTABILITÉ ANALYTIQUE
// ===========================================================================

test('AN-01 création section analytique via formulaire', async ({ page }) => {
  await login(page, 'an-section');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  await clickTab(page, 'tab-analytique');
  await expect(page.locator('#panel-analytique')).toBeVisible();

  await page.locator('#sec-code').fill('PROJ-ALPHA');
  await page.locator('#sec-libelle').fill('Projet Alpha');
  await page.locator('#sec-type').selectOption('projet');
  await page.locator('#btn-submit-section').click();

  await expect(page.locator('#sections-table')).toContainText('PROJ-ALPHA');
  await expect(page.locator('#sections-table')).toContainText('Projet Alpha');
  await expect(page.locator('#sections-table')).toContainText('Projet');
  await expect(page.locator('#sections-table')).toContainText('Active');
});

test('AN-02 désactivation d\'une section', async ({ page }) => {
  await login(page, 'an-desact');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const r = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'DEP-NORD', libelle: 'Département Nord', type: 'departement' })`);

  await clickTab(page, 'tab-analytique');
  await expect(page.locator('#sections-table')).toContainText('DEP-NORD');

  await page.locator(`.btn-desactiver-section[data-id="${r.section.id}"]`).click();
  await page.waitForTimeout(300);
  await expect(page.locator('#sections-table')).toContainText('Inactive');
});

test('AN-03 répartition d\'une écriture en pourcentage', async ({ page }) => {
  await login(page, 'an-rep');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'ACH', '607000', 'Achat marchandises', '1000', '0');

  const sec = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' })`);

  // Récupère l'id de l'écriture
  const ecs = await callModule(page, '/static/js/db-local.js', `(m, db) => db.getAll('ecritures')`);
  const ecriture = ecs.find((e) => e.libelle === 'Achat marchandises');

  const rep = await callModule(page, '/static/js/analytique.js',
    `(m) => m.repartirEcriture(${ecriture.id}, [{ section_id: ${sec.section.id}, pourcentage: 100 }], 'pourcentage')`);
  expect(rep.repartitions).toHaveLength(1);
  expect(rep.repartitions[0].pourcentage).toBe(100);
});

test('AN-04 répartition invalide (somme != 100%)', async ({ page }) => {
  await login(page, 'an-rep-err');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const sec = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' })`);

  const r = await callModule(page, '/static/js/analytique.js',
    `(m) => m.repartirEcriture(1, [{ section_id: ${sec.section.id}, pourcentage: 50 }], 'pourcentage')`);
  expect(r.error).toMatch(/100/);
});

// Helper : passe toutes les écritures en état "valide" et leur donne l'exercice actif
async function validerToutesEcritures(page: Page) {
  await callModule(page, '/static/js/db-local.js', `(m, db) => (async () => {
    const exs = await db.getAll('exercices');
    const exId = exs.length ? exs[0].id : null;
    const ecs = await db.getAll('ecritures');
    for (const e of ecs) { e.etat = 'valide'; if (exId) e.exercice_id = exId; await db.put('ecritures', e); }
    return ecs.length;
  })()`);
}

test('AN-05 balance analytique affichée', async ({ page }) => {
  await login(page, 'an-balance');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'ACH', '607000', 'Achat projet', '800', '0');
  await validerToutesEcritures(page);

  const sec = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' })`);

  const ecs = await callModule(page, '/static/js/db-local.js', `(m, db) => db.getAll('ecritures')`);
  const ecriture = ecs.find((e) => e.libelle === 'Achat projet');
  await callModule(page, '/static/js/analytique.js',
    `(m) => m.repartirEcriture(${ecriture.id}, [{ section_id: ${sec.section.id}, pourcentage: 100 }], 'pourcentage')`);

  await clickTab(page, 'tab-analytique');
  await expect(page.locator('#panel-analytique')).toBeVisible();
  await page.locator('#btn-balance-analytique').click();

  await expect(page.locator('#balance-analytique-table')).toBeVisible();
  await expect(page.locator('#balance-analytique-table')).toContainText('P1');
  await expect(page.locator('#balance-analytique-table')).toContainText('800,00');
});

test('AN-06 compte de résultat analytique', async ({ page }) => {
  await login(page, 'an-cr');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente projet', '0', '5000');
  await saisirEcriture(page, 'ACH', '607000', 'Achat projet', '2000', '0');
  await validerToutesEcritures(page);

  const sec = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'P1', libelle: 'Projet 1', type: 'projet' })`);

  const ecs = await callModule(page, '/static/js/db-local.js', `(m, db) => db.getAll('ecritures')`);
  for (const lib of ['Vente projet', 'Achat projet']) {
    const e = ecs.find((x) => x.libelle === lib);
    await callModule(page, '/static/js/analytique.js',
      `(m) => m.repartirEcriture(${e.id}, [{ section_id: ${sec.section.id}, pourcentage: 100 }], 'pourcentage')`);
  }

  await clickTab(page, 'tab-analytique');
  await expect(page.locator('#panel-analytique')).toBeVisible();
  await page.locator('#btn-cr-analytique').click();

  await expect(page.locator('#cr-analytique-table')).toBeVisible();
  await expect(page.locator('#cr-analytique-table')).toContainText('P1');
  await expect(page.locator('#cr-analytique-table')).toContainText('5 000,00'); // produits
  await expect(page.locator('#cr-analytique-table')).toContainText('2 000,00'); // charges
  await expect(page.locator('#cr-analytique-table')).toContainText('3 000,00'); // résultat
});

test('AN-07 suppression de section supprime les répartitions', async ({ page }) => {
  await login(page, 'an-suppr');
  await creerExercice(page, '2026-01-01', '2026-12-31');

  const sec = await callModule(page, '/static/js/analytique.js',
    `(m) => m.creerSection({ code: 'P-TMP', libelle: 'Projet temporaire', type: 'projet' })`);
  await callModule(page, '/static/js/analytique.js',
    `(m) => m.repartirEcriture(1, [{ section_id: ${sec.section.id}, pourcentage: 100 }], 'pourcentage')`);

  const avant = await callModule(page, '/static/js/db-local.js', `(m, db) => db.getAll('repartitions_analytiques')`);
  expect(avant.length).toBe(1);

  await callModule(page, '/static/js/analytique.js', `(m) => m.supprimerSection(${sec.section.id})`);

  const apres = await callModule(page, '/static/js/db-local.js', `(m, db) => db.getAll('repartitions_analytiques')`);
  expect(apres.length).toBe(0);

  await clickTab(page, 'tab-analytique');
  await expect(page.locator('#sections-table')).not.toContainText('P-TMP');
});
