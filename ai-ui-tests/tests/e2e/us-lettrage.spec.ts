// USER STORY (EF-42) :
// « En tant qu'expert-comptable, je vois les propositions de lettrage banque ↔ facture
//  dans un listing dédié sous les lignes proposées ; je valide d'abord l'écriture,
//  puis le lettrage (dans les deux sens, priorité à la référence facture). »
// EF couverts : EF-42 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-lettrage-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `lettrage-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

// Pose en base une facture (groupe) + une ligne de relevé bancaire portant la
// référence facture dans son libellé, puis déclenche le vrai moteur de lettrage.
async function seedFactureEtLigneBanque(page: Page) {
  return page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const lt = await import('/static/js/lettrages.js');
    const tiersId = await db.put('tiers', { nom: 'Acme SARL', siret: '12345678900012' });
    const now = new Date().toISOString();
    const groupeId = 'facturex:test-lettrage-1';
    await db.put('releve_lignes', {
      id: 9001, groupe_id: groupeId, role: 'charge', montant: 1200, date: '2026-03-10',
      libelle: 'Achat fournitures', compte_id: null, tiers_id: tiersId, statut: 'propose',
      source: 'facture.pdf', type_document: 'facture_achat', session_id: null,
      donnees_json: null, piece_hash: 'h1', created_at: now,
    });
    await db.put('releve_lignes', {
      id: 9002, groupe_id: groupeId, role: 'tiers', montant: -1200, date: '2026-03-10',
      libelle: 'Acme SARL — Fournisseur', compte_id: null, tiers_id: tiersId, statut: 'propose',
      source: 'facture.pdf', type_document: 'facture_achat', session_id: null,
      donnees_json: JSON.stringify({ number: 'FA-2026-042', seller: { name: 'Acme SARL' } }),
      piece_hash: 'h1', created_at: now,
    });
    const ligneId = 9003;
    await db.put('releve_lignes', {
      id: ligneId, groupe_id: 'pdf:rel-test-1', role: 'ligne', montant: -1200, date: '2026-03-20',
      libelle: 'VIR FA-2026-042 ACME', compte_id: null, tiers_id: tiersId, statut: 'propose',
      source: 'releve.pdf', type_document: 'releve_bancaire', session_id: null,
      donnees_json: null, piece_hash: 'h2', created_at: now,
    });
    const toutes = await db.getAll('releve_lignes');
    const ligne = toutes.find((l) => l.id === ligneId);
    const props = lt.propositionsPourLigneBanque(ligne, toutes);
    await lt.appliquerPropositions(props);
    return { props, groupeId };
  });
}

test('US lettrage : listing dédié, garde-fou écriture d\'abord, priorité référence, validation en deux temps (EF-42)', async ({ page }) => {
  await login(page, 'two-steps');
  const seed = await seedFactureEtLigneBanque(page);
  // la proposition posée porte la référence (libellé bancaire) -> type 'reference'
  expect(seed.props.some((p) => p.type === 'reference' && p.groupe_id === seed.groupeId)).toBe(true);

  await page.reload();
  await page.waitForTimeout(700);
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-banque').click();
  await expect(page.locator('#sub-banque')).toBeVisible();

  // Then : le listing dédié affiche la proposition de lettrage (référence + montant)
  const table = page.locator('#lettrages-table');
  await expect(table).toContainText('FA-2026-042');
  await expect(table).toContainText('reference');
  await expect(page.locator('#lettrages-msg')).toContainText('1 proposition');

  // And : garde-fou — le bouton ✓ est verrouillé tant que l'écriture n'est pas validée
  const btnLettrer = page.locator('#lettrages-table button', { hasText: '✓ lettrer' });
  await expect(btnLettrer).toBeDisabled();

  // When : je valide l'écriture de la ligne bancaire (bouton « Valider » de SA ligne)
  const ligneBanque = page.locator('#banque-table tr', { hasText: 'VIR FA-2026-042' });
  await ligneBanque.locator('button', { hasText: 'Valider' }).click();
  await page.waitForTimeout(600);
  const apresValidation = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const l = (await db.getAll('releve_lignes')).find((x) => x.id === 9003);
    const ecritures = await db.getAll('ecritures');
    return { statut: l.statut, ecritureId: l.ecriture_id, lettre: l.lettre_statut, nbEcritures: ecritures.length };
  });
  // l'écriture est créée SANS valider le lettrage (deux temps)
  expect(apresValidation.ecritureId).toBeTruthy();
  expect(apresValidation.lettre).toBe('propose');

  // And : tant que l'écriture reste brouillon, le bouton ✓ reste verrouillé
  await expect(btnLettrer).toBeDisabled();

  // When : l'opérateur passe l'écriture à « valide » (colonne État / onglet Écritures)
  await page.evaluate(async (ecritureId) => {
    const db = await import('/static/js/db-local.js');
    const e = (await db.getAll('ecritures')).find((x) => x.id === ecritureId);
    e.etat = 'valide';
    await db.put('ecritures', e);
    const l = (await db.getAll('releve_lignes')).find((x) => x.id === 9003);
    l.statut = 'valide';
    await db.put('releve_lignes', l);
  }, apresValidation.ecritureId);
  await page.reload();
  await page.waitForTimeout(700);
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-banque').click();
  await expect(page.locator('#sub-banque')).toBeVisible();

  // Then : le bouton ✓ du listing de lettrage se déverrouille
  await expect(btnLettrer).toBeEnabled();

  // When : je valide le lettrage
  await btnLettrer.click();
  await page.waitForTimeout(500);

  // Then : la ligne bancaire affiche « ✓ lettré » et le lettrage est validé en base
  await expect(page.locator('#banque-table')).toContainText('✓ lettré');
  const final = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const l = (await db.getAll('releve_lignes')).find((x) => x.id === 9003);
    return { lettre: l.lettre_statut, avec: l.lettre_avec, type: l.lettre_type };
  });
  expect(final.lettre).toBe('valide');
  expect(final.avec).toBe(seed.groupeId);
  expect(final.type).toBe('reference');
});
