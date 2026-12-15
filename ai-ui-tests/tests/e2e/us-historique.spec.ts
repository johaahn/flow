// USER STORY (historique chiffré + restauration à l'aveugle) :
// « En tant que comptable, je modifie une écriture et je synchronise ; plus
//  tard je restaure un snapshot de l'historique : l'écriture retrouve sa valeur
//  d'avant la modification. »

import { test, expect } from '@playwright/test';

const EMAIL = 'hist@example.com';
const PASSWORD = 'mot-de-passe-hist-1';

test('US historique : snapshot chiffré puis restauration', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  {
    const tf = page.locator('#token-form');
    if (await tf.isVisible().catch(() => false)) {
            await page.locator('#token-cabinet').fill('tok-cab-e2e');
      await page.locator('#token-client').fill('tok-cl-e2e');
      await page.locator('#btn-token-save').click();
    }
  }
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé

  // Given : une écriture synchronisée (snapshot n°1 archivé)
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Valeur originale');
  await page.locator('#f-debit').fill('100');
  await page.locator('#btn-submit-ecriture').click();
  await page.locator('#tab-changes').click();
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');

  // When : je modifie le libellé et je resynchronise (snapshot n°2)
  await page.locator('#tab-ecritures').click();
  const cellule = page.locator('#ecritures-table tbody tr td', { hasText: 'Valeur originale' }).first();
  await cellule.click();
  const input = page.locator('#ecritures-table tbody input').first();
  await input.fill('Valeur modifiée');
  await input.press('Enter');
  await expect(page.locator('#ecritures-table')).toContainText('Valeur modifiée');
  await page.locator('#tab-changes').click();
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');

  // Then : je restaure le premier snapshot -> la valeur originale réapparaît
  await page.locator('#tab-history').click();
  await expect(page.locator('#history-list li').first()).toBeVisible();
  // restaure le snapshot le plus ancien (dernier de la liste, ordre décroissant)
  // restaure le snapshot le plus récent avant la modification (premier affiché)
  await page.locator('#history-list button', { hasText: 'Restaurer' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('Valeur originale');
  await expect(page.locator('#ecritures-table')).not.toContainText('Valeur modifiée');
});
