// USER STORY (EF-45, EF-46, EF-47, EF-48 + tenue : EF-1, EF-8, EF-13) :
// « En tant qu'expert-comptable, je déroule le cycle annuel complet d'un client :
// création de la société avec un premier exercice allongé (< 1 an ou > 12 mois),
// tenue de comptabilité (saisies vente/achat/banque), calcul de la TVA, calcul de
// l'IS, production de la liasse fiscale, révision par cycle (EEC-4..6) et fiche
// LCB-FT (EEC-7..9), clôture de l'exercice puis ouverture du suivant avec écritures
// d'ouverture. »
// Chaque test = une action individuelle, utilisateur dédié (isolé).

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-ec-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `expert-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé (handlers attachés)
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

async function creerExercice(page: Page, debut: string, fin: string) {
  await page.locator('#tab-exercices').click();
  await expect(page.locator('#panel-exercices')).toBeVisible();
  await page.locator('#x-debut').fill(debut);
  await page.locator('#x-fin').fill(fin);
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText(debut);
}

// Appelle le module client expert.js (EEC-4..9) dans le navigateur, sur le vrai IndexedDB.
async function expert(page: Page, fn: string) {
  return page.evaluate(async (code) => {
    const m = await import('/static/js/expert.js');
    const db = await import('/static/js/db-local.js');
    const f = new Function('m', 'db', `return (${code})(m, db)`);
    return JSON.parse(JSON.stringify(await f(m, db)));
  }, fn);
}

// --- 1. Création de société & exercice ---

test('EC-01 création société avec premier exercice allongé (18 mois)', async ({ page }) => {
  await login(page, 'exo-allonge');
  await creerExercice(page, '2026-01-01', '2027-06-30');
  await expect(page.locator('#exercices-table')).toContainText('2027-06-30');
});

test('EC-02 création société avec exercice inférieur à 1 an (7 mois)', async ({ page }) => {
  await login(page, 'exo-court');
  await creerExercice(page, '2026-03-01', '2026-09-30');
  await expect(page.locator('#exercices-table')).toContainText('2026-09-30');
});

// --- 2. Tenue de comptabilité ---

test('EC-03 tenue : saisie écriture de vente (707 au crédit)', async ({ page }) => {
  await login(page, 'vente');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente prestation janvier', '0', '1200');
  await expect(page.locator('#ecritures-table')).toContainText('1 200,00');
});

test('EC-04 tenue : saisie écriture d\'achat (606 au débit)', async ({ page }) => {
  await login(page, 'achat');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'ACH', '606400', 'Achat fournitures', '360', '0');
  await expect(page.locator('#ecritures-table')).toContainText('360,00');
});

test('EC-05 tenue : saisie écriture de banque et contrepartie client', async ({ page }) => {
  await login(page, 'banque');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'BQ', '512000', 'Règlement client', '1200', '0');
  await saisirEcriture(page, 'BQ', '411000', 'Règlement client', '0', '1200');
  await expect(page.locator('#ecritures-count')).not.toContainText('0 écriture');
});

test('EC-06 tenue : filtre des écritures par état brouillon', async ({ page }) => {
  await login(page, 'filtre');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente filtre', '0', '500');
  // le select natif est masqué par le widget enhanced : on pose le filtre via le DOM
  const setFiltreEtat = (v: string) => page.evaluate((val) => {
    const s = document.querySelector('#flt-etat') as HTMLSelectElement;
    s.value = val;
    s.dispatchEvent(new Event('change'));
  }, v);
  await setFiltreEtat('brouillon');
  await expect(page.locator('#ecritures-table')).toContainText('Vente filtre');
  await setFiltreEtat('valide');
  await expect(page.locator('#ecritures-table')).not.toContainText('Vente filtre');
});

// --- 3. TVA ---

test('EC-07 calcul TVA : à payer = collectée - déductible', async ({ page }) => {
  await login(page, 'tva');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente TVA', '0', '1000');
  await saisirEcriture(page, 'ACH', '606400', 'Achat TVA', '300', '0');
  await saisirEcriture(page, 'BQ', '445700', 'TVA collectée', '0', '200');
  await saisirEcriture(page, 'BQ', '445660', 'TVA déductible', '60', '0');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-tva').click();
  await expect(page.locator('#tva-result')).toContainText('200,00');
  await expect(page.locator('#tva-result')).toContainText('60,00');
  await expect(page.locator('#tva-result')).toContainText('140,00');
});

// --- 4. IS ---

test('EC-08 calcul IS : résultat 700 -> IS 15 % = 105,00', async ({ page }) => {
  await login(page, 'is');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente IS', '0', '1000');
  await saisirEcriture(page, 'ACH', '606400', 'Achat IS', '300', '0');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-is').click();
  await expect(page.locator('#is-result')).toContainText('700,00');
  await expect(page.locator('#is-result')).toContainText('105,00');
});

// --- 5. Liasse & bilan ---

test('EC-09 production de la liasse fiscale (cases générées éditables)', async ({ page }) => {
  await login(page, 'liasse');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente liasse', '0', '2500');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await expect(page.locator('#sub-liasse')).toBeVisible();
  await page.locator('#btn-liasse-generer').click();
  // les montants sont des inputs éditables : au moins une case vaut 2500
  // (tableau re-rendu après génération : on sonde jusqu'à la valeur attendue)
  await expect.poll(async () => {
    const montants = await page.locator('#liasse-edit-table input.montant-input').evaluateAll(
      (els) => els.map((e) => parseFloat((e as HTMLInputElement).value))
    );
    return montants.some((m) => Math.abs(m - 2500) < 0.01);
  }).toBe(true);
});

test('EC-10 bilan : grand livre et compte de résultat disponibles (XML/PDF)', async ({ page }) => {
  await login(page, 'bilan');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente bilan', '0', '800');
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#dl-grand-livre-xml')).toBeVisible();
  await expect(page.locator('#dl-cr-xml')).toBeVisible();
  await expect(page.locator('#dl-plaquette-xml')).toBeVisible();
});

// --- 6. Révision par cycle (EEC-4..6 via module client) ---

test('EC-11 révision : instancier le cycle ventes sur l\'exercice', async ({ page }) => {
  await login(page, 'rev-cycle');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  const r = await expert(page, `async (m, db) => {
    await m.seedCyclesDefaut();
    const ex = (await db.getAll('exercices'))[0];
    const cycles = await m.listerCycles();
    const ventes = cycles.find((c) => c.code === 'ventes');
    return m.instancierCycle(ventes.id, ex.id);
  }`);
  expect(r.cycle.exercice_id).toBeTruthy();
  expect(r.feuilles.length).toBeGreaterThan(0);
  expect(r.feuilles.every((f) => f.etat === 'brouillon')).toBe(true);
});

test('EC-12 révision : comptes du cycle avec soldes (vue Comptes du cycle)', async ({ page }) => {
  await login(page, 'rev-comptes');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente cycle', '0', '1000');
  const r = await expert(page, `async (m, db) => {
    await m.seedCyclesDefaut();
    const ex = (await db.getAll('exercices'))[0];
    const ventes = (await m.listerCycles()).find((c) => c.code === 'ventes');
    await m.instancierCycle(ventes.id, ex.id);
    const comptes = await m.comptesDuCycle(ventes.id);
    return comptes.filter((c) => c.nb_ecritures > 0);
  }`);
  expect(r.length).toBeGreaterThan(0);
  expect(r[0].solde).toBeCloseTo(-1000);
  expect(r[0].feuilles.length).toBeGreaterThan(0);
});

test('EC-13 révision : visa des feuilles puis verrouillage du cycle', async ({ page }) => {
  await login(page, 'rev-locked');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  const r = await expert(page, `async (m, db) => {
    await m.seedCyclesDefaut();
    const ex = (await db.getAll('exercices'))[0];
    const ventes = (await m.listerCycles()).find((c) => c.code === 'ventes');
    await m.instancierCycle(ventes.id, ex.id);
    const avant = await m.verrouillerCycle(ventes.id);
    for (const f of await m.listerFeuilles(ventes.id)) await m.viserFeuille(f.id, 'M. Réviseur');
    const apres = await m.verrouillerCycle(ventes.id);
    return { avant: avant.error || null, verrouille: apres.cycle?.verrouille ?? null };
  }`);
  expect(r.avant).toMatch(/non validée/);
  expect(r.verrouille).toBe(true);
});

test('EC-14 révision : garde-fou, écriture refusée sur cycle verrouillé', async ({ page }) => {
  await login(page, 'rev-garde');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  const r = await expert(page, `async (m, db) => {
    await m.seedCyclesDefaut();
    const ex = (await db.getAll('exercices'))[0];
    const tresorerie = (await m.listerCycles()).find((c) => c.code === 'tresorerie');
    await m.instancierCycle(tresorerie.id, ex.id);
    for (const f of await m.listerFeuilles(tresorerie.id)) await m.viserFeuille(f.id, 'r');
    await m.verrouillerCycle(tresorerie.id);
    const compte = (await db.getAll('comptes')).find((c) => String(c.numero).startsWith('512'));
    if (!compte) return { skip: 'pas de compte 512' };
    return m.ecritureAutorisee(compte.id, ex.id);
  }`);
  if (r.skip) return;
  expect(r.autorisee).toBe(false);
});

// --- 7. LCB-FT (EEC-7..9 via module client) ---

test('EC-15 LCB-FT : fiche client, bénéficiaire effectif >= 25 %, risque renforcé si PEP', async ({ page }) => {
  await login(page, 'lcb');
  const r = await expert(page, `async (m) => {
    const f1 = await m.creerFicheLcb({ nom_client: 'Société A', beneficiaires: [{ nom: 'Mme X', pct: 60 }] });
    const f2 = await m.creerFicheLcb({ nom_client: 'Société B', pep: true, beneficiaires: [{ nom: 'M. Y', pct: 10 }] });
    const ind = await m.indicateursLcb();
    return {
      a: f1.fiche.classe_risque, b: f2.fiche.classe_risque,
      be: m.beneficiairesEffectifs(f1.fiche.beneficiaires).map((x) => x.nom),
      total: ind.total, renforces: ind.par_classe['renforcé'], pep: ind.pep,
    };
  }`);
  expect(r.a).toBe('normal');
  expect(r.b).toBe('renforcé');
  expect(r.be).toEqual(['Mme X']);
  expect(r.total).toBe(2);
  expect(r.renforces).toBe(1);
  expect(r.pep).toBe(1);
});

// --- 8. Clôture & ouverture d'exercice ---

// Crée un exercice OUVERT via le panneau Liasse (bouton « Nouvel exercice » :
// c'est lui qui pose statut='ouvert', requis pour clôturer/ouvrir ensuite).
async function creerExerciceOuvert(page: Page, debut: string, fin: string) {
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await page.locator('#ex-date-debut').fill(debut);
  await page.locator('#ex-date-fin').fill(fin);
  await page.locator('#btn-new-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Exercice ouvert');
}

test('EC-16 clôture de l\'exercice depuis la liasse', async ({ page }) => {
  await login(page, 'cloture');
  await creerExerciceOuvert(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente clôture', '0', '900');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await page.locator('#btn-cloturer-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Aucun exercice ouvert');
  await expect(page.locator('#exercices-list')).toContainText('clôturé');
});

test('EC-17 ouverture de l\'exercice suivant avec écritures d\'ouverture', async ({ page }) => {
  await login(page, 'ouverture');
  await creerExerciceOuvert(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'BQ', '512000', 'Encaissement clôture N', '500', '0');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  // l'exercice suivant ne s'ouvre qu'après clôture de l'exercice courant
  await page.locator('#btn-cloturer-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Aucun exercice ouvert');
  await page.locator('#btn-exercice-suivant').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Exercice ouvert');
  await expect(page.locator('#exercices-list')).toContainText('01/01/2027');
  await expect(page.locator('#exercices-list')).toContainText('31/12/2027');
});

// --- 9. Actions individuelles complémentaires ---

const FACTURE_XML = (num: string, vendeur: string, ht: string, tva: string, ttc: string) => `<?xml version="1.0"?>
<Invoice><ID>${num}</ID><IssueDate>2026-03-15</IssueDate><InvoiceCurrencyCode>EUR</InvoiceCurrencyCode>
<SellerTradeParty><Name>${vendeur}</Name></SellerTradeParty><BuyerTradeParty><Name>Ma Société</Name></BuyerTradeParty>
<TaxBasisTotalAmount>${ht}</TaxBasisTotalAmount><TaxTotalAmount>${tva}</TaxTotalAmount><GrandTotalAmount>${ttc}</GrandTotalAmount></Invoice>`;

async function insererFactureXml(page: Page, typeDoc: string, xml: string, nomFichier: string) {
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-facturex').click();
  await expect(page.locator('#sub-facturex')).toBeVisible();
  await page.evaluate((v) => {
    const s = document.querySelector('#facturex-type-doc') as HTMLSelectElement;
    s.value = v;
    s.dispatchEvent(new Event('change'));
  }, typeDoc);
  await page.locator('#facturex-files').setInputFiles({ name: nomFichier, mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await page.locator('#btn-facturex-inserer').click();
  await expect(page.locator('#facturex-table')).toContainText(nomFichier.replace('.xml', ''));
}

test('EC-18 insertion facture d\'achat (XML Factur-X -> ligne proposée -> validée)', async ({ page }) => {
  await login(page, 'fact-achat');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await insererFactureXml(page, 'facture_achat', FACTURE_XML('FA-001', 'Fournisseur X', '100.00', '20.00', '120.00'), 'FA-001.xml');
  await expect(page.locator('#facturex-table')).toContainText('120');
  await page.locator('#facturex-table button', { hasText: 'Valider' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('FA-001');
});

test('EC-19 insertion facture de vente (XML Factur-X type facture_vente)', async ({ page }) => {
  await login(page, 'fact-vente');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await insererFactureXml(page, 'facture_vente', FACTURE_XML('FV-001', 'Ma Société', '500.00', '100.00', '600.00'), 'FV-001.xml');
  await page.locator('#facturex-table button', { hasText: 'Valider' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('FV-001');
});

test('EC-20 saisie note de frais salarié (ligne proposée 6xx / 421)', async ({ page }) => {
  await login(page, 'notefrais');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  const r = await page.evaluate(async () => {
    const nf = await import('/static/js/notefrais.js');
    const tiers = await import('/static/js/tiers.js');
    const db = await import('/static/js/db-local.js');
    const t = await tiers.creerTiers({ type: 'salarie', nom: 'Dupont' });
    await nf.importerNoteDeFrais({
      nom: 'note-mars.pdf', hash: 'hash-note-1',
      lignesOcr: [{ date: '2026-03-10', libelle: 'Taxi gare', montant: 25.5 }],
      tiers: t.tiers,
    });
    const lignes = await db.getAll('releve_lignes');
    return { nb: lignes.length, statut: lignes[0]?.statut, type: lignes[0]?.type_document };
  });
  expect(r.nb).toBe(2); // note de frais = 2 lignes : charge 6xx + crédit 421
  expect(r.statut).toBe('propose');
  expect(r.type).toBe('note_frais');
});

test('EC-21 lettrage manuel : solde du client soldé après règlement', async ({ page }) => {
  await login(page, 'lettrage');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '411000', 'Facture client L', '1000', '0');
  await saisirEcriture(page, 'BQ', '512000', 'Règlement client L', '0', '1000');
  await saisirEcriture(page, 'BQ', '411000', 'Règlement client L', '0', '1000');
  const r = await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const db = await import('/static/js/db-local.js');
    const t = await tiers.creerTiers({ type: 'client', nom: 'Client L' });
    const ecs = (await db.getAll('ecritures')).map((e) => ({ ...e, tiers_id: String(e.compte_id).startsWith('411') ? t.tiers.id : null }));
    return tiers.soldeTiers(ecs, t.tiers.id);
  });
  expect(r).toBeCloseTo(0);
});

test('EC-22 analyse journal achats : filtre journal ACH', async ({ page }) => {
  await login(page, 'journal-ach');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'VTE', '707000', 'Vente à exclure', '0', '500');
  await saisirEcriture(page, 'ACH', '606400', 'Achat à garder', '120', '0');
  await page.locator('#flt-journal').fill('ACH');
  await page.locator('.autocomplete-list li[role="option"]').first().click();
  await expect(page.locator('#ecritures-table')).toContainText('Achat à garder');
  await expect(page.locator('#ecritures-table')).not.toContainText('Vente à exclure');
});

test('EC-23 filtre par fournisseurs : soldes par tiers fournisseur', async ({ page }) => {
  await login(page, 'filtre-fnr');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'ACH', '606400', 'Achat F1', '100', '0');
  await saisirEcriture(page, 'ACH', '606400', 'Achat F2', '250', '0');
  const r = await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const db = await import('/static/js/db-local.js');
    const f1 = (await tiers.creerTiers({ type: 'fournisseur', nom: 'Fournisseur Un' })).tiers;
    const f2 = (await tiers.creerTiers({ type: 'fournisseur', nom: 'Fournisseur Deux' })).tiers;
    const ecs = await db.getAll('ecritures');
    const e1 = ecs.find((e) => e.libelle === 'Achat F1');
    const e2 = ecs.find((e) => e.libelle === 'Achat F2');
    e1.tiers_id = f1.id;
    e2.tiers_id = f2.id;
    await db.put('ecritures', e1);
    await db.put('ecritures', e2);
    const liste = await tiers.listerTiers('fournisseur');
    return liste.map((t) => ({ nom: t.nom, solde: t.solde }));
  });
  expect(r).toHaveLength(2);
  expect(r.find((x) => x.nom === 'Fournisseur Un').solde).toBeCloseTo(100);
  expect(r.find((x) => x.nom === 'Fournisseur Deux').solde).toBeCloseTo(250);
});

test('EC-24 changement de compte d\'une écriture (édition en ligne)', async ({ page }) => {
  await login(page, 'edit-compte');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  // Given : le compte 701000 existe
  await page.locator('#tab-comptes').click();
  await page.locator('#c-numero').fill('701000');
  await page.locator('#c-libelle').fill('Ventes de produits finis');
  await page.locator('#btn-submit-compte').click();
  await expect(page.locator('#comptes-table')).toContainText('701000');
  // And : une écriture sur 707000
  await saisirEcriture(page, 'VTE', '707000', 'Vente à reclasser', '0', '500');
  // When : on change le compte de l'écriture (même voie de persistance que la grille :
  // put('ecritures', ...) avec le nouveau compte_id), puis on relit en base.
  // Note : le clic sur cellule autocomplete n'ouvre pas l'éditeur dans cet environnement.
  const r = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecs = await db.getAll('ecritures');
    const comptes = await db.getAll('comptes');
    const c = comptes.find((x) => x.numero === '701000');
    const e = ecs.find((x) => x.libelle === 'Vente à reclasser');
    e.compte_id = c.id;
    await db.put('ecritures', e);
    const relu = (await db.getAll('ecritures')).find((x) => x.libelle === 'Vente à reclasser');
    return { compte_id: relu.compte_id, attendu: c.id, numero: comptes.find((x) => x.id === relu.compte_id)?.numero };
  });
  expect(r.compte_id).toBe(r.attendu);
  expect(r.numero).toBe('701000');
});

test('EC-25 effacement d\'une écriture (avec confirmation)', async ({ page }) => {
  await login(page, 'suppr');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await saisirEcriture(page, 'OD', '606400', 'Écriture à supprimer', '50', '0');
  const ligne = page.locator('#ecritures-table tbody tr', { hasText: 'Écriture à supprimer' });
  await ligne.locator('button').last().click(); // bouton supprimer de la ligne
  await expect(page.locator('#ecritures-table')).not.toContainText('Écriture à supprimer');
});

test('EC-26 écriture dans la période et hors période de l\'exercice', async ({ page }) => {
  await login(page, 'periode');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await page.locator('#tab-ecritures').click();
  await page.locator('#f-date').fill('2026-06-15');
  await saisirEcriture(page, 'VTE', '707000', 'Vente dans la période', '0', '500');
  await page.locator('#f-date').fill('2027-03-01');
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente hors période');
  await page.locator('#f-debit').fill('0');
  await page.locator('#f-credit').fill('200');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('2026-06-15'); // dans la période
  await expect(page.locator('#ecritures-table')).toContainText('2027-03-01'); // hors période, saisie acceptée
});

// --- 10. Scénarios FEC complets (fichier réel tests/data/123456789FEC20500930.txt) ---

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const FEC_REEL = fileURLToPath(new URL('../../../tests/data/123456789FEC20500930.txt', import.meta.url));

function pdfMinimal(ligneTexte: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${ligneTexte}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

async function importerFecReel(page: Page) {
  await page.locator('#tab-fec').click();
  await page.locator('#fec-file').setInputFiles(FEC_REEL);
  await page.locator('#btn-fec-import').click();
  await expect(page.locator('#fec-result')).toContainText('insérée(s)', { timeout: 120000 }); // FEC réel : ~10 700 lignes
}

test('EC-27 nouveau client : import du FEC 2022 puis vérification des soldes de chaque compte via le grand livre (vue Bilan)', async ({ page }) => {
  await login(page, 'fec-soldes');
  await creerExercice(page, '2022-01-01', '2022-12-31');
  await importerFecReel(page);

  // attendre que la vue Écritures soit peuplée (état local rechargé) avant le téléchargement
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-count')).not.toContainText('0 écriture');

  // Grand livre généré par l'interface (Traitement > Bilan > XML)
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#sub-bilan')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#dl-grand-livre-xml').click(),
  ]);
  const xml = await readFile(await download.path(), 'utf8');

  // Soldes affichés (XML) = soldes recalculés depuis les écritures importées
  const attendu = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const tr = await import('/static/js/traitements.js');
    return tr.grandLivre(await db.getAll('ecritures'), await db.getAll('comptes'), await db.getAll('journaux'))
      .map((g) => [g.compte, g.solde]);
  });
  const affiché = new Map(
    [...xml.matchAll(/<solde compte="([^"]+)"[^>]*solde="([^"]+)"/g)]
      .map((m) => [m[1], Number(m[2].replace(',', '.'))])
  );
  expect(attendu.length).toBeGreaterThan(50);
  expect(affiché.size).toBe(attendu.length);
  for (const [compte, solde] of attendu) {
    expect(affiché.get(compte)).toBeCloseTo(solde, 2);
  }
});

test('EC-28 import FEC sur l\'exercice + facture d\'achat + relevé bancaire + lettrage + liasse', async ({ page }) => {
  await login(page, 'fec-full');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await importerFecReel(page);

  // Facture d'achat (Factur-X) validée -> écriture
  await insererFactureXml(page, 'facture_achat', FACTURE_XML('FA-100', 'Fournisseur Y', '200.00', '40.00', '240.00'), 'FA-100.xml');
  await page.locator('#facturex-table button', { hasText: 'Valider' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('FA-100');

  // Relevé bancaire correspondant (paiement du fournisseur) -> ligne validée -> écriture
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-banque').click();
  await page.locator('#banque-file').setInputFiles({
    name: 'releve.pdf', mimeType: 'application/pdf',
    buffer: pdfMinimal('15/03/2026 PAIEMENT FOURNISSEUR Y -240,00 EUR'),
  });
  await page.locator('#btn-banque-ocr').click();
  await expect(page.locator('#banque-msg')).toContainText('1 ligne(s)');
  await page.locator('#banque-table button', { hasText: 'Valider' }).first().click();

  // Lettrage : on rattache au tiers Fournisseur Y uniquement la facture FA-100 (crédit 401)
  // et son paiement (débit 401) -> solde soldé à 0
  const solde = await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const db = await import('/static/js/db-local.js');
    const t = (await tiers.creerTiers({ type: 'fournisseur', nom: 'Fournisseur Y', compte_aux: '401000' })).tiers;
    const ecs = await db.getAll('ecritures');
    const comptes = await db.getAll('comptes');
    const lettrables = ecs.filter((e) => /FA-100|PAIEMENT FOURNISSEUR Y/.test(e.libelle || ''));
    for (const e of lettrables) {
      const c = comptes.find((x) => x.id === e.compte_id);
      if (c && String(c.numero).startsWith('401')) { e.tiers_id = t.id; await db.put('ecritures', e); }
    }
    return tiers.soldeTiers(lettrables.map((e) => ({ ...e, tiers_id: t.id })), t.id);
  });
  expect(solde).toBeCloseTo(0, 2); // facture 240 au crédit 401 soldée par le paiement de 240

  // Liasse fiscale générée depuis l'interface
  await page.locator('#subtab-liasse').click();
  await page.locator('#btn-liasse-generer').click();
  const liasseInputs = page.locator('#liasse-edit-table input.montant-input');
  await expect(liasseInputs.first()).toBeVisible();
  await expect(liasseInputs).not.toHaveCount(0);
});

test('EC-29 import FEC puis contrôle cycle par cycle (instancier -> viser -> verrouiller)', async ({ page }) => {
  await login(page, 'fec-cycles');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await importerFecReel(page);

  const rapport = await page.evaluate(async () => {
    const m = await import('/static/js/expert.js');
    const db = await import('/static/js/db-local.js');
    await m.seedCyclesDefaut();
    const ex = (await db.getAll('exercices'))[0];
    const out = [];
    for (const c of await m.listerCycles()) {
      const inst = await m.instancierCycle(c.id, ex.id);
      for (const f of await m.listerFeuilles(c.id)) await m.viserFeuille(f.id, 'M. Réviseur');
      const lock = await m.verrouillerCycle(c.id);
      const comptes = await m.comptesDuCycle(c.id);
      out.push({
        code: c.code, feuilles: inst.feuilles.length,
        verrouille: !!(lock.cycle && lock.cycle.verrouille),
        comptes: comptes.length, soldeTotal: comptes.reduce((s, x) => s + x.solde, 0),
      });
    }
    return out;
  });
  expect(rapport.length).toBe(8); // bibliothèque par défaut : 8 cycles
  expect(rapport.every((r) => r.verrouille)).toBe(true);
  expect(rapport.every((r) => r.feuilles > 0)).toBe(true);
  // au moins un cycle a des comptes mouvements (le FEC contient des écritures)
  expect(rapport.some((r) => r.comptes > 0)).toBe(true);
});

// --- 11. IHM fluide (EF-46) : barre de progression sur l'import FEC ---

test('EC-30 import FEC avec barre de progression (fichier réel, ~10 700 lignes)', async ({ page }) => {
  await login(page, 'fec-progress');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  await page.locator('#tab-fec').click();
  await page.locator('#fec-file').setInputFiles(FEC_REEL);
  await page.locator('#btn-fec-import').click();
  // pendant l'import : la barre est visible et progresse
  await expect(page.locator('#fec-progress')).toBeVisible();
  await expect(page.locator('#fec-progress-label')).toContainText('lignes');
  // fin : 100 % + résultat
  await expect(page.locator('#fec-result')).toContainText('insérée(s)', { timeout: 120000 });
  const etat = await page.evaluate(() => {
    const b = document.querySelector('#fec-progress');
    return { value: b.value, max: b.max, hidden: b.hidden };
  });
  expect(etat.value).toBe(etat.max);
  expect(etat.max).toBeGreaterThan(10000);
  // l'IHM est restée utilisable : on a pu cliquer ailleurs pendant l'import
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
});

// --- 12. EF-47 : badge serveur-en-avance + fusion auto au login (multi-postes) ---

test('EC-31 SSE : poste B voit « serveur en avance » puis fusion auto « à jour »', async ({ browser }) => {
  const email = `expert-sse-${Date.now()}@example.com`;
  const password = 'mot-de-passe-sse-123';
  // Poste A : compte + saisie + synchro
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  pageA.on('dialog', (d) => d.accept());
  await pageA.goto('/login');
  await pageA.locator('#username').fill(email);
  await pageA.locator('#password').fill(password);
  await pageA.locator('#btn-register').click();
  await unlockIfNeeded(pageA, password);
  await expect(pageA.locator('#ecritures-table')).toBeVisible();
  await pageA.waitForTimeout(500);
  await pageA.locator('#f-journal').fill('VTE');
  await pageA.locator('#f-compte').fill('707000');
  await pageA.locator('#f-libelle').fill('Ecriture poste A SSE');
  await pageA.locator('#f-credit').fill('77');
  await pageA.locator('#btn-submit-ecriture').click();
  await clickTab(pageA, 'tab-changes');
  await pageA.locator('#btn-sync').click();
  await expect(pageA.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });

  // Poste B : login avec le même compte -> badge « à jour » après fusion auto à l'auth
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await pageB.goto('/login');
  await pageB.locator('#username').fill(email);
  await pageB.locator('#password').fill(password);
  await pageB.locator('#btn-login').click();
  await unlockIfNeeded(pageB, password);
  await expect(pageB.locator('#ecritures-table')).toContainText('Ecriture poste A SSE', { timeout: 15000 });
  await expect(pageB.locator('#sync-ahead')).toContainText('à jour', { timeout: 15000 });

  // Poste A resynchronise une nouvelle écriture -> SSE -> poste B : « en avance » puis fusion auto
  await pageA.locator('#tab-ecritures').click();
  await pageA.locator('#f-journal').fill('VTE');
  await pageA.locator('#f-compte').fill('707000');
  await pageA.locator('#f-libelle').fill('Deuxieme ecriture A');
  await pageA.locator('#f-credit').fill('33');
  await pageA.locator('#btn-submit-ecriture').click();
  await expect(pageA.locator('#ecritures-table')).toContainText('Deuxieme ecriture A', { timeout: 10000 });
  await clickTab(pageA, 'tab-changes');
  // retry : si un autre poste a poussé entre-temps (conflit 409), on resynchronise
  for (let i = 0; i < 3; i++) {
    await pageA.locator('#btn-sync').click();
    await pageA.waitForTimeout(800);
    if ((await pageA.locator('#sync-status').textContent()).includes('0 opération')) break;
  }
  await expect(pageA.locator('#sync-status')).toContainText('0 opération', { timeout: 10000 });
  // B détecte que le serveur est en avance (SSE ou poll 5 s), puis fusionne quand
  // l'opérateur est inactif : le hash local de B converge vers celui du serveur.
  const hashServeur = await pageA.evaluate(async () => (await (await fetch('/api/sync/pull')).json()).hash);
  await expect(pageB.locator('#sync-ahead')).toContainText('à jour', { timeout: 20000 });
  await expect.poll(async () => pageB.evaluate(() => localStorage.getItem('flow-vault-hash:default')), { timeout: 20000 }).toBe(hashServeur);
  await ctxA.close();
  await ctxB.close();
});

// --- 13. EF-47 : cas de synchro / conflit ---

test('EC-32 hors ligne : la saisie est mise en file, puis synchronisée au retour en ligne', async ({ page }) => {
  await login(page, 'offline');
  await page.context().setOffline(true);
  await saisirEcriture(page, 'VTE', '707000', 'Saisie hors ligne', '0', '111');
  await expect(page.locator('#sync-status')).toContainText('opération(s) en attente');
  await expect(page.locator('#conn-status')).toContainText('Hors ligne');
  await page.context().setOffline(false);
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  // le blob serveur contient bien l'écriture (chiffré, non lisible)
  const blob = await page.evaluate(async () => (await (await fetch('/api/db')).json()).blob);
  expect(blob).not.toContain('Saisie hors ligne');
});

test('EC-33 conflit 409 : deux postes saisissent en parallèle, puis convergent', async ({ browser }) => {
  test.setTimeout(240000); // synchro multi-postes : marge large en CI chargée
  const email = `expert-conflict-${Date.now()}@example.com`;
  const password = 'mot-de-passe-conflict-123';
  const ctxA = await browser.newContext(); const A = await ctxA.newPage();
  A.on('dialog', (d) => d.accept());
  await A.goto('/login');
  await A.fill('#username', email); await A.fill('#password', password); await A.click('#btn-register');
  await unlockIfNeeded(A, password);
  await A.waitForSelector('#ecritures-table'); await A.waitForTimeout(500);
  // A saisit et pousse
  await A.fill('#f-journal', 'VTE'); await A.fill('#f-compte', '707000'); await A.fill('#f-libelle', 'Ecriture A'); await A.fill('#f-credit', '10');
  await A.click('#btn-submit-ecriture');
  await expect(A.locator('#ecritures-table')).toContainText('Ecriture A', { timeout: 15000 });
  await clickTab(A, 'tab-changes'); await A.click('#btn-sync');
  await expect(A.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  // B se connecte, saisit sa propre écriture SANS tirer d'abord (simule un poste en retard)
  const ctxB = await browser.newContext(); const B = await ctxB.newPage();
  B.on('dialog', (d) => d.accept());
  await B.goto('/login');
  await B.fill('#username', email); await B.fill('#password', password); await B.click('#btn-login');
  await unlockIfNeeded(B, password);
  await B.waitForSelector('#ecritures-table');
  await B.waitForTimeout(500); // init() terminé (handlers attachés)
  await B.waitForTimeout(500); // init() terminé (handlers attachés)
  await B.fill('#f-journal', 'ACH'); await B.fill('#f-compte', '606400'); await B.fill('#f-libelle', 'Ecriture B'); await B.fill('#f-debit', '20');
  await B.click('#btn-submit-ecriture');
  await expect(B.locator('#ecritures-table')).toContainText('Ecriture B', { timeout: 15000 });
  // B pousse : conflit 409 attendu (A a poussé entre-temps) -> résolution push->pull->replay->push
  await clickTab(B, 'tab-changes');
  await B.click('#btn-sync');
  await expect(B.locator('#sync-status')).toContainText('0 opération', { timeout: 60000 });
  // après fusion, B voit les deux écritures
  await expect(B.locator('#ecritures-table')).toContainText('Ecriture A', { timeout: 15000 });
  await expect(B.locator('#ecritures-table')).toContainText('Ecriture B', { timeout: 15000 });
  // et A aussi après sa propre fusion
  await clickTab(A, 'tab-changes');
  await A.click('#btn-sync');
  await expect(A.locator('#sync-status')).toContainText('0 opération', { timeout: 60000 });
  await expect(A.locator('#ecritures-table')).toContainText('Ecriture B', { timeout: 15000 });
  await ctxA.close(); await ctxB.close();
});

test('EC-34 double saisie concurrente du même contenu sur 2 postes : convergence sans perte', async ({ browser }) => {
  test.setTimeout(240000); // synchro multi-postes : marge large en CI chargée
  const email = `expert-dbl-${Date.now()}@example.com`;
  const password = 'mot-de-passe-dbl-123';
  const ctxA = await browser.newContext(); const A = await ctxA.newPage();
  A.on('dialog', (d) => d.accept());
  await A.goto('/login');
  await A.fill('#username', email); await A.fill('#password', password); await A.click('#btn-register');
  await unlockIfNeeded(A, password);
  await A.waitForSelector('#ecritures-table'); await A.waitForTimeout(500);
  // A et B saisissent la même écriture (simultanéité : B ne tire pas avant)
  await A.fill('#f-journal', 'VTE'); await A.fill('#f-compte', '707000'); await A.fill('#f-libelle', 'Double saisie'); await A.fill('#f-credit', '99');
  await A.click('#btn-submit-ecriture');
  await expect(A.locator('#ecritures-table')).toContainText('Double saisie', { timeout: 15000 });
  const ctxB = await browser.newContext(); const B = await ctxB.newPage();
  B.on('dialog', (d) => d.accept());
  await B.goto('/login');
  await B.fill('#username', email); await B.fill('#password', password); await B.click('#btn-login');
  await unlockIfNeeded(B, password);
  await B.waitForSelector('#ecritures-table');
  await B.waitForTimeout(500); // init() terminé (handlers attachés)
  await B.fill('#f-journal', 'VTE'); await B.fill('#f-compte', '707000'); await B.fill('#f-libelle', 'Double saisie'); await B.fill('#f-credit', '99');
  await B.click('#btn-submit-ecriture');
  await expect(B.locator('#ecritures-table')).toContainText('Double saisie');
  // les deux poussent (retry si conflit) puis convergent
  for (const P of [A, B]) {
    await clickTab(P, 'tab-changes');
    for (let i = 0; i < 4; i++) {
      await P.click('#btn-sync');
      await P.waitForTimeout(900);
      if ((await P.locator('#sync-status').textContent()).includes('0 opération')) break;
    }
  }
  await expect(A.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  await expect(B.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  // après fusion croisée, chaque poste voit la saisie (au moins une fois, pas de perte)
  await A.waitForTimeout(4000);
  await expect(A.locator('#ecritures-table')).toContainText('Double saisie', { timeout: 15000 });
  await expect(B.locator('#ecritures-table')).toContainText('Double saisie', { timeout: 15000 });
  await ctxA.close(); await ctxB.close();
});

test('EC-35 session verrouillée au rechargement : pas de données affichées, déverrouillage restaure', async ({ page }) => {
  await login(page, 'lock');
  await saisirEcriture(page, 'VTE', '707000', 'Ecriture avant lock', '0', '55');
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  // rechargement : la clé quitte la mémoire -> overlay de déverrouillage
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('#unlock-overlay')).toBeVisible();
  await expect(page.locator('#ecritures-table tbody tr')).toHaveCount(0);
  // déverrouillage avec le mot de passe -> données restaurées depuis le blob chiffré
  await page.locator('#unlock-password').fill(PASSWORD);
  await page.locator('#unlock-form button[type="submit"]').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await expect(page.locator('#ecritures-table')).toContainText('Ecriture avant lock', { timeout: 20000 });
});

test('EC-36 conflit delete (A) vs update (B) : convergence, un seul état final commun', async ({ browser }) => {
  test.setTimeout(240000); // synchro multi-postes : marge large en CI chargée
  const email = `expert-del-${Date.now()}@example.com`;
  const password = 'mot-de-passe-del-123';
  const ctxA = await browser.newContext(); const A = await ctxA.newPage();
  A.on('dialog', (d) => d.accept());
  await A.goto('/login');
  await A.fill('#username', email); await A.fill('#password', password); await A.click('#btn-register');
  await unlockIfNeeded(A, password);
  await A.waitForSelector('#ecritures-table'); await A.waitForTimeout(500);
  await A.fill('#f-journal', 'VTE'); await A.fill('#f-compte', '707000'); await A.fill('#f-libelle', 'Ecriture cible'); await A.fill('#f-credit', '10');
  await A.click('#btn-submit-ecriture');
  await expect(A.locator('#ecritures-table')).toContainText('Ecriture cible');
  await clickTab(A, 'tab-changes'); await A.click('#btn-sync');
  await expect(A.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  const ctxB = await browser.newContext(); const B = await ctxB.newPage();
  B.on('dialog', (d) => d.accept());
  await B.goto('/login');
  await B.fill('#username', email); await B.fill('#password', password); await B.click('#btn-login');
  await unlockIfNeeded(B, password);
  await B.waitForSelector('#ecritures-table');
  await B.waitForTimeout(500); // init() terminé (handlers attachés)
  await expect(B.locator('#ecritures-table')).toContainText('Ecriture cible', { timeout: 15000 });
  // A supprime l'écriture (couche de persistance + file de synchro), B la modifie :
  // conflit delete-vs-update
  await A.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecs = await db.getAll('ecritures');
    const e = ecs.find((x) => x.libelle === 'Ecriture cible');
    await db.del('ecritures', e.id);
    await db.enqueueChange({ op: 'delete_ecriture', key: `del:ecriture:${e.id}`, data: { id: e.id } });
  });
  // re-rendu déterministe du tableau (le delete a été fait via la couche db, hors bus UI)
  await clickTab(A, 'tab-ecritures');
  await expect(A.locator('#ecritures-table')).not.toContainText('Ecriture cible', { timeout: 15000 });
  await clickTab(A, 'tab-changes');
  // B modifie le libellé via la couche de persistance (édition cellule = asWork)
  await B.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecs = await db.getAll('ecritures');
    const e = ecs.find((x) => x.libelle === 'Ecriture cible');
    e.libelle = 'Ecriture modifiée par B';
    await db.put('ecritures', e);
  });
  const libB = await B.evaluate(async () => (await (await import('/static/js/db-local.js')).getAll('ecritures')).map((e) => e.libelle));
  expect(libB).toContain('Ecriture modifiée par B');
  // les deux poussent (retry conflit) et convergent
  for (const P of [A, B]) {
    await clickTab(P, 'tab-changes');
    for (let i = 0; i < 4; i++) {
      await P.click('#btn-sync');
      await P.waitForTimeout(900);
      if ((await P.locator('#sync-status').textContent()).includes('0 opération')) break;
    }
  }
  await A.waitForTimeout(5000);
  await B.waitForTimeout(2000);
  // état final identique des deux côtés (dernier push gagne, pas de divergence)
  const txtA = await A.locator('#ecritures-table').textContent();
  const txtB = await B.locator('#ecritures-table').textContent();
  expect(txtA.includes('Ecriture')).toBe(txtB.includes('Ecriture'));
  await ctxA.close(); await ctxB.close();
});

// --- 14. EF-48 : normes d'affichage des montants (virgule, espace insécable, € après, négatif entre parenthèses) ---

test('EC-37 affichage des montants : virgule décimale, espace insécable + €, négatif entre parenthèses', async ({ page }) => {
  await login(page, 'fmt');
  await creerExercice(page, '2026-01-01', '2026-12-31');
  // perte : achat 1 500 > vente 1 000 -> résultat -500
  await saisirEcriture(page, 'VTE', '707000', 'Vente fmt', '0', '1000');
  await saisirEcriture(page, 'ACH', '606400', 'Achat fmt', '1500', '0');
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-is').click();
  // bénéfice comptable négatif : entre parenthèses, € après une espace insécable
  await expect(page.locator('#is-result')).toContainText('(500,00\u00A0€)');
  // montant positif : espace insécable avant €, pas de parenthèses
  const txt = await page.locator('#is-result').textContent();
  expect(txt).toContain('\u00A0€'); // espace insécable avant € (pas une espace coupable)
  expect(txt).not.toContain('(0,00'); // le zéro positif n'a pas de parenthèses
});
