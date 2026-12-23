// USER STORY (historique chiffré + restauration à l'aveugle) :
// EF couverts : EF-18 (protocole de stockage), EF-28 (sync bidirectionnelle)
// « En tant que comptable, je modifie une écriture et je synchronise ; plus
//  tard je restaure un snapshot de l'historique : l'écriture retrouve sa valeur
//  d'avant la modification. »

import { test, expect } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

// Compte admin pré-créé par scripts/serve-e2e.py : la restauration est réservée
// au rôle expert-comptable/administrateur.
const EMAIL = 'admin@example.com';
const PASSWORD = 'admin-password-1';

test('US historique : snapshot chiffré puis restauration', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé

  // Given : une écriture synchronisée (snapshot n°1 archivé)
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Valeur originale');
  await page.locator('#f-debit').fill('100');
  await page.locator('#btn-submit-ecriture').click();
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');

  // When : je modifie le libellé et je resynchronise (snapshot n°2)
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('Valeur originale');
  const cellule = page.locator('#ecritures-table tbody tr td', { hasText: 'Valeur originale' }).first();
  await cellule.click();
  const input = page.locator('#ecritures-table tbody input').first();
  await expect(input).toBeVisible();
  await input.fill('Valeur modifiée');
  // Enter via le clavier : le locator input peut être détaché par un re-rendu entre fill et press
  await page.keyboard.press('Enter');
  await expect(page.locator('#ecritures-table')).toContainText('Valeur modifiée');
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');

  // Then : je restaure le premier snapshot -> la valeur originale réapparaît
  await clickTab(page, 'tab-history');
  await expect(page.locator('#history-list li').first()).toBeVisible();
  // restaure le snapshot le plus ancien (dernier de la liste, ordre décroissant)
  // restaure le snapshot le plus récent avant la modification (premier affiché)
  await page.locator('#history-list button', { hasText: 'Restaurer' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('Valeur originale');
  await expect(page.locator('#ecritures-table')).not.toContainText('Valeur modifiée');
});
