// USER STORY (EF-6 + EF-7) :
// « En tant que comptable, je crée un compte dans le plan comptable, je crée
//  un nouvel exercice via l'onglet Exercices, puis je le clôture depuis la vue
//  Liasse : le bandeau indique alors qu'aucun exercice n'est ouvert. »

import { test, expect } from '@playwright/test';

const EMAIL = 'comptes@example.com';
const PASSWORD = 'mot-de-passe-cpt-123';

test('US comptes & exercices : créer un compte, un exercice, clôturer', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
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
  await page.waitForTimeout(500); // init() terminé (handlers attachés)

  // Given : je crée un compte 445711 TVA collectée
  await page.locator('#tab-comptes').click();
  await expect(page.locator('#panel-comptes')).toBeVisible();
  await page.locator('#c-numero').fill('445711');
  await page.locator('#c-libelle').fill('TVA collectée');
  await page.locator('#btn-submit-compte').click();
  await expect(page.locator('#comptes-table')).toContainText('445711');

  // When : je crée un nouvel exercice 2027 via l'onglet Exercices
  await page.locator('#tab-exercices').click();
  await expect(page.locator('#panel-exercices')).toBeVisible();
  await page.locator('#x-debut').fill('2027-01-01');
  await page.locator('#x-fin').fill('2027-12-31');
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText('2027-01-01');

  // Then : je clôturer depuis Traitement > Liasse -> bandeau "Aucun exercice ouvert"
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  await page.locator('#subtab-liasse').click();
  await expect(page.locator('#sub-liasse')).toBeVisible();
  await page.locator('#btn-cloturer-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Aucun exercice ouvert');
});
