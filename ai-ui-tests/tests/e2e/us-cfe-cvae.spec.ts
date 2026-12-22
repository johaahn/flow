// USER STORY (CFE/CVAE) :
// EF couverts : EF-14 (vue Cerfa & EDI), EF-30 (liasse fiscale)
// « En tant que comptable, je calcule la CFE (1447) et la CVAE (1335) de
// l'exercice depuis la comptabilité et je transmets la déclaration en EDI. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'cfe@example.com';
const PASSWORD = 'mot-de-passe-cfe-1';

test('EC-42 : calcul CFE/CVAE de l\'exercice et XML 1447/1335', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  const now = new Date();
  const today = `${now.getFullYear()}-06-15`;

  // Given : une immobilisation (classe 2) et un CA > 500 000 €
  await page.locator('#f-date').fill(today);
  await page.locator('#f-journal').fill('OD');
  await page.locator('#f-compte').fill('215000');
  await page.locator('#f-libelle').fill('Matériel informatique');
  await page.locator('#f-debit').fill('100000');
  await page.locator('#btn-submit-ecriture').click();
  await page.waitForTimeout(200);
  await page.locator('#f-date').fill(today);
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Ventes de l\'année');
  await page.locator('#f-credit').fill('800000');
  await page.locator('#btn-submit-ecriture').click();
  await page.waitForTimeout(200);

  // When : Traitement > CFE/CVAE, calcul avec taux 2 %
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-cfe').click();
  await page.locator('#cfe-taux').fill('2');
  await page.locator('#btn-cfe-calcul').click();

  // Then : CFE = 100 000 * 2 % = 2 000 € ; CVAE = (800 000 - 500 000) * 1,5 % = 4 500 €
  await expect(page.locator('#cfe-result')).toContainText('2 000,00');
  await expect(page.locator('#cfe-result')).toContainText('4 500,00');
  await expect(page.locator('#dl-cfe-xml')).toHaveAttribute('download', '1447-CFE.xml');
  await expect(page.locator('#dl-cvae-xml')).toHaveAttribute('download', '1335-CVAE.xml');
});
