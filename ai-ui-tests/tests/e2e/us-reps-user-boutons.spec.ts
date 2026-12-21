// USER STORY (audit couverture boutons, docs/tracabilite-ef-e2e.md §audit 2026-12-21) :
// « Les boutons de répartitions analytiques (charger/enregistrer) et le formulaire de
//  création d'utilisateur ont chacun un test e2e. »
// Boutons couverts : btn-charger-reps, btn-save-reps, btn-submit-user.

import { test, expect, Page } from '@playwright/test';
import { clickTab } from './helpers';

async function login(page: Page, email: string, password: string) {
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  const isNew = !email.startsWith('admin@');
  await page.locator(isNew ? '#btn-register' : '#btn-login').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(600);
}

test('US boutons : charger puis enregistrer une répartition analytique (btn-charger-reps, btn-save-reps)', async ({ page }) => {
  await login(page, `reps-${Date.now()}@example.com`, 'mot-de-passe-reps-123');
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    await db.put('ecritures', { id: 424242, date: '2026-03-01', libelle: 'Vente analytique', debit: 1000, credit: 0, etat: 'brouillon', ecriture_num: 'A1', exercice_id: null, compte_id: null, journal_id: null });
    await db.put('sections_analytiques', { id: 77, code: 'S1', libelle: 'Section Sud' });
  });
  await clickTab(page, 'tab-analytique');
  await page.waitForTimeout(500);
  await expect(page.locator('#panel-analytique')).toBeVisible();
  await page.locator('#rep-ecriture').fill('424242');
  await page.locator('#btn-charger-reps').click();
  await expect(page.locator('#rep-lignes .rep-ligne')).toHaveCount(1);
  // renseigne la ligne de répartition (selects améliorés : valeur posée en direct)
  await page.evaluate(() => {
    const div = document.querySelector('#rep-lignes .rep-ligne');
    const sel = div.querySelector('.rep-section') as HTMLSelectElement;
    sel.value = '77';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const val = div.querySelector('.rep-valeur') as HTMLInputElement;
    val.value = '100';
    val.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#btn-save-reps').click();
  await page.waitForTimeout(500);
  const reps = await page.evaluate(async () => {
    const an = await import('/static/js/analytique.js');
    return an.repartitionsDeEcriture(424242);
  });
  expect(reps.length).toBe(1);
  expect(reps[0].section_id).toBe(77);
});

test('US boutons : créer un utilisateur via btn-submit-user (admin)', async ({ page }) => {
  await login(page, 'admin@example.com', 'admin-password-1');
  await clickTab(page, 'tab-users');
  await page.waitForTimeout(500);
  await expect(page.locator('#panel-users')).toBeVisible();
  const email = `user-btn-${Date.now()}@example.com`;
  await page.locator('#u-username').fill(email);
  await page.locator('#u-password').fill('mot-de-passe-user-123');
  // select amélioré (enhanceSelect) : valeur posée en direct
  await page.evaluate(() => {
    const sel = document.getElementById('u-role') as HTMLSelectElement;
    sel.value = 'comptable';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('#btn-submit-user').click();
  await expect(page.locator('#users-table')).toContainText(email);
});
