// USER STORY (recouvrement clients) :
// EF couverts : EF-33 (vue Tiers, échéancier clients)
// « En tant que comptable, je vois l'échéancier des créances clients (411*),
// les retards, et je génère les lettres de relance en PDF. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'recouvrement@example.com';
const PASSWORD = 'mot-de-passe-recov-1';

test('EC-44 : échéancier client en retard + lettre de relance PDF', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  // Given : une créance client de 1 000 € datée d'il y a 60 jours
  const old = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  await page.locator('#f-date').fill(old);
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('411001');
  await page.locator('#f-libelle').fill('Facture client en attente');
  await page.locator('#f-debit').fill('1000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Facture client en attente');

  // When : Traitement > Recouvrement, délai 30 jours
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-recouvrement').click();
  await page.locator('#btn-recouvrement').click();

  // Then : la créance apparaît en retard
  await expect(page.locator('#recouvrement-result')).toContainText('1 créance(s) en retard');
  await expect(page.locator('#recouvrement-table')).toContainText('411001');
  await expect(page.locator('#recouvrement-table')).toContainText('En retard');

  // And : les lettres de relance sont générées en PDF
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btn-relance-pdf').click(),
  ]);
  expect(download.suggestedFilename()).toBe('lettres-relance.pdf');
});
