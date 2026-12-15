// USER STORY (EF-13) :
// « En tant que comptable, après avoir saisi des écritures de vente, d'achat
//  et de TVA, je consulte la vue Traitement : l'IS et la TVA sont calculés
//  localement à partir de mes écritures (TVA à payer = collectée - déductible). »

import { test, expect } from '@playwright/test';

const EMAIL = 'trait@example.com';
const PASSWORD = 'mot-de-passe-tra-123';

test('US traitements locaux : IS et TVA calculés depuis les écritures', async ({ page }) => {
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

  // vente 1000 (707 crédit), achat 300 (606 débit), TVA collectée 60 (4457 crédit), TVA déductible 20 (4456 débit)
  const saisir = async (journal: string, compte: string, libelle: string, debit: string, credit: string) => {
    await page.locator('#f-journal').fill(journal);
    await page.locator('#f-compte').fill(compte);
    await page.locator('#f-libelle').fill(libelle);
    await page.locator('#f-debit').fill(debit);
    await page.locator('#f-credit').fill(credit);
    await page.locator('#btn-submit-ecriture').click();
    await expect(page.locator('#ecritures-table')).toContainText(libelle);
  };
  await saisir('VTE', '707000', 'Vente mars', '0', '1000');
  await saisir('ACH', '606400', 'Achat mars', '300', '0');
  await saisir('BQ', '445700', 'TVA collectee', '0', '60');
  await saisir('BQ', '445660', 'TVA deductible', '20', '0');

  // TVA : 60 collectée - 20 déductible = 40 à payer
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-tva').click();
  await expect(page.locator('#tva-result')).toContainText('60,00');
  await expect(page.locator('#tva-result')).toContainText('20,00');
  await expect(page.locator('#tva-result')).toContainText('40,00');

  // IS : résultat = 1000 - 300 = 700 -> IS = 700 * 15% = 105.00
  await page.locator('#subtab-is').click();
  await expect(page.locator('#is-result')).toContainText('700,00');
  await expect(page.locator('#is-result')).toContainText('105,00');
});
