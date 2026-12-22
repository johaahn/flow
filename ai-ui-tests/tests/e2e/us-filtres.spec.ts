// USER STORY (EF-4) :
// « En tant que comptable, après avoir saisi plusieurs écritures dans des
//  journaux/états différents, je filtre la liste par journal, par état et par
//  montant, puis je réinitialise les filtres pour tout revoir. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'filtres@example.com';
const PASSWORD = 'mot-de-passe-filtres-1';

async function login(page: import('@playwright/test').Page) {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé
}

async function setSelect(page: import('@playwright/test').Page, id: string, value: string) {
  // les <select> sont améliorés (enhanceSelect) : on pose la valeur + change
  await page.evaluate(([sel, v]) => {
    const el = document.querySelector(sel);
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [`#${id}`, value]);
}

async function saisir(page: import('@playwright/test').Page, journal: string, compte: string, libelle: string, debit: string, etat: string) {
  await page.locator('#f-journal').fill(journal);
  await page.locator('#f-compte').fill(compte);
  await page.locator('#f-libelle').fill(libelle);
  await page.locator('#f-debit').fill(debit);
  await setSelect(page, 'f-etat', etat);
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
  await setSelect(page, 'flt-etat', 'brouillon');
  await expect(page.locator('#ecritures-table')).not.toContainText('Vente A');
  await setSelect(page, 'flt-etat', 'valide');
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');

  // filtre par montant min : 500 exclut l'achat à 120
  await page.locator('#flt-journal').fill('');
  await setSelect(page, 'flt-etat', '');
  await page.locator('#flt-montant-min').fill('200');
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');
  await expect(page.locator('#ecritures-table')).not.toContainText('Achat B');

  // réinitialisation : tout réapparaît
  await page.locator('#btn-flt-reset').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente A');
  await expect(page.locator('#ecritures-table')).toContainText('Achat B');
});
