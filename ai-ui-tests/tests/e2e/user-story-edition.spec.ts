// USER STORY (EF-1 + EF-9 + synchro chiffrée) :
// « En tant que comptable, je saisis une écriture dans le formulaire,
//   je la retrouve dans la grille, je modifie son libellé directement dans
//   une cellule (Entrée valide), puis je synchronise : la modification part
//   chiffrée vers le serveur et reste lisible uniquement après déverrouillage. »
//
// Testé de bout en bout dans un vrai navigateur contre l'app Flask (projet « flask »).

import { test, expect } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const EMAIL = 'story@example.com';
const PASSWORD = 'mot-de-passe-story-1';
const LIBELLE_INITIAL = 'Libellé initial';
const LIBELLE_MODIFIE = 'Libellé modifié en ligne';

test('US édition écriture : saisie -> édition cellule -> synchro chiffrée', async ({ page }) => {
  // Connexion (création du compte)
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé

  // Given : je saisis une écriture
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill(LIBELLE_INITIAL);
  await page.locator('#f-debit').fill('250');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText(LIBELLE_INITIAL);

  // When : je clique sur la cellule libellé et je la modifie (Entrée valide)
  const cellule = page.locator('#ecritures-table tbody tr td', { hasText: LIBELLE_INITIAL }).first();
  await cellule.click();
  const input = page.locator('#ecritures-table tbody input').first();
  await expect(input).toBeVisible();
  await input.fill(LIBELLE_MODIFIE);
  // Enter via le clavier : le locator input peut être détaché par un re-rendu entre fill et press
  await page.keyboard.press('Enter');
  await expect(page.locator('#ecritures-table')).toContainText(LIBELLE_MODIFIE);
  await expect(page.locator('#ecritures-table')).not.toContainText(LIBELLE_INITIAL);

  // Then : la synchro pousse un blob chiffré qui ne contient ni l'ancien ni le nouveau libellé
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');
  const db = await page.evaluate(async () => (await fetch('/api/db')).json());
  expect(db.blob).not.toContain(LIBELLE_MODIFIE);
  expect(db.blob).not.toContain(LIBELLE_INITIAL);

  // And : après re-verrouillage + déverrouillage, la modification est bien restituée
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.locator('#unlock-password').fill(PASSWORD);
  await page.locator('#unlock-form button[type="submit"]').click();
  await expect(page.locator('#ecritures-table')).toContainText(LIBELLE_MODIFIE);
});
