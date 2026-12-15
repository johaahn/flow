// USER STORY (EF-4) :
// « En tant que comptable, après avoir saisi plusieurs écritures dans des
//  journaux/états différents, je filtre la liste par journal, par état et par
//  montant, puis je réinitialise les filtres pour tout revoir. »

import { test, expect } from '@playwright/test';

const EMAIL = 'filtres@example.com';
const PASSWORD = 'mot-de-passe-filtres-1';

async function login(page: import('@playwright/test').Page) {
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
}

async function saisir(page: import('@playwright/test').Page, journal: string, compte: string, libelle: string, debit: string, etat: string) {
  await page.locator('#f-journal').fill(journal);
  await page.locator('#f-compte').fill(compte);
  await page.locator('#f-libelle').fill(libelle);
  await page.locator('#f-debit').fill(debit);
  await page.locator('#f-etat').selectOption(etat);
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText(libelle);
}

test('US filtres : journal, état, montant, réinitialisation', async ({ page }) => {
  await login(page);
  await saisir(page, 'VTE', '707000', 'Vente A', '500', 'valide');
  await saisir(page, 'ACH', '606400', 'Achat B', '120', 'brouillon');

  // filtre par journal (sélection dans l'autocomplétion) : seul VTE reste
  await page.locator('#flt-journal').fill('VTE');
  await page.locator('.autocomplete-list li[role="option"]').first().click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');
  await expect(page.locator('#ecritures-table')).not.toContainText('Achat B');

  // filtre par état (cumulatif) : parmi VTE, état brouillon -> rien
  await page.locator('#flt-etat').selectOption('brouillon');
  await expect(page.locator('#ecritures-table')).not.toContainText('Vente A');
  await page.locator('#flt-etat').selectOption('valide');
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');

  // filtre par montant min : 500 exclut l'achat à 120
  await page.locator('#flt-journal').fill('');
  await page.locator('#flt-etat').selectOption('');
  await page.locator('#flt-montant-min').fill('200');
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');
  await expect(page.locator('#ecritures-table')).not.toContainText('Achat B');

  // réinitialisation : tout réapparaît
  await page.locator('#btn-flt-reset').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');
  await expect(page.locator('#ecritures-table')).toContainText('Achat B');
});
