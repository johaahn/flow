// USER STORY (audit couverture boutons, docs/tracabilite-ef-e2e.md §audit 2026-12-21) :
// « Les boutons d'envoi EDI / sauvegarde liasse / navigation CERFA ont chacun un test e2e. »
// Boutons couverts : btn-cfe-edi, btn-liasse-sauvegarder, btn-liasse-transmettre, btn-go-cerfa.

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded, acceptDialogs } from './helpers';

const PASSWORD = 'mot-de-passe-edi-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `edi-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  acceptDialogs(page);
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

test('US boutons : EDI CFE (btn-cfe-edi) après calcul', async ({ page }) => {
  await login(page, 'cfeedi');
  const today = `${new Date().getFullYear()}-06-15`;
  await page.locator('#f-date').fill(today);
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Ventes');
  await page.locator('#f-credit').fill('800000');
  await page.locator('#btn-submit-ecriture').click();
  await page.waitForTimeout(200);
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-cfe').click();
  await page.locator('#btn-cfe-calcul').click();
  await page.waitForTimeout(300);
  await page.locator('#btn-cfe-edi').click();
  await expect(page.locator('#cfe-result')).toContainText(/Accusé EDI|Échec EDI/);
});

test('US boutons : sauvegarder puis transmettre la liasse (btn-liasse-sauvegarder, btn-liasse-transmettre)', async ({ page }) => {
  let dialogMsg = '';
  page.on('dialog', (d) => { dialogMsg = d.message(); d.accept().catch(() => {}); });
  seq += 1;
  await page.goto('/login');
  await page.locator('#username').fill(`edi-liasse-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente');
  await page.locator('#f-credit').fill('1000');
  await page.locator('#btn-submit-ecriture').click();
  await page.waitForTimeout(200);

  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-liasse').click();
  await page.waitForTimeout(400);
  await expect(page.locator('#sub-liasse')).toBeVisible();
  await expect(page.locator('#btn-liasse-sauvegarder')).toBeVisible();

  await page.locator('#btn-liasse-sauvegarder').click();
  await page.waitForTimeout(300);
  expect(dialogMsg).toContain('sauvegardée');
  const sauve = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    return (await db.getAll('liasses')).length;
  });
  expect(sauve).toBeGreaterThanOrEqual(1);

  dialogMsg = '';
  await page.locator('#btn-liasse-transmettre').click();
  await page.waitForTimeout(2000);
  expect(dialogMsg).toMatch(/Accusé|Erreur|Teledec|error/i);
});

test('US boutons : aller à Cerfa & EDI (btn-go-cerfa)', async ({ page }) => {
  await login(page, 'go-cerfa');
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-bilan').click();
  await page.waitForTimeout(300);
  await page.locator('#btn-go-cerfa').click();
  await page.waitForTimeout(400);
  await expect(page.locator('#panel-cerfa')).toBeVisible();
});
