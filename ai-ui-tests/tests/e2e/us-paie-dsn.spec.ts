// USER STORY (paie/DSN) :
// EF couverts : EF-36 (notes de frais / paie simplifiée salarié)
// « En tant que comptable, je saisis un salaire brut, je génère les écritures
// de paie (641/645/421/437) et le résumé DSN, que je valide en comptabilité. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'paie@example.com';
const PASSWORD = 'mot-de-passe-paie-1';

test('EC-43 : paie simplifiée — calcul, écritures validées, DSN', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  // Given/When : Traitement > Paie/DSN, brut 3 000 €, taux 22 % / 42 %
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-paie').click();
  await page.locator('#paie-brut').fill('3000');
  await page.locator('#btn-paie-calcul').click();

  // Then : net à payer 2 340 €, écritures proposées équilibrées
  await expect(page.locator('#paie-result')).toContainText('2 340,00');
  await expect(page.locator('#paie-table')).toContainText('641000');
  await expect(page.locator('#paie-table')).toContainText('437000');
  await expect(page.locator('#dl-dsn-xml')).toHaveAttribute('download', expect.stringMatching(/^DSN-.*\.xml$/));

  // When : je valide les écritures de paie
  await page.locator('#btn-paie-valider').click();
  await expect(page.locator('#paie-result')).toContainText('enregistrées');

  // Then : 4 écritures en comptabilité, filtrées par journal PAI
  await page.locator('#tab-ecritures').click();
  await page.locator('#flt-journal').fill('PAI');
  await expect(page.locator('#ecritures-count')).toHaveText(/^4 écriture/);
});
