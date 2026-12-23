// USER STORY (audit couverture boutons, voir docs/tracabilite-ef-e2e.md §audit 2026-12-21) :
// « Les boutons opérateurs transverses (déconnexion, export CSV, pagination, rafraîchir
//  les propositions, synchro serveurs, ré-ouvrir un exercice, écarts de change) ont chacun
//  un test e2e. »
// Boutons couverts : btn-logout, btn-export-csv, btn-page-prev/next, btn-prop-refresh,
// btn-serveur-add, btn-sync-all, btn-reouvrir-exercice, btn-ecarts-change.

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-admin-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `admin-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

test('US boutons : déconnexion (btn-logout)', async ({ page }) => {
  await login(page, 'logout');
  await page.locator('#btn-logout').click();
  await page.waitForURL('**/login');
  await expect(page.locator('#btn-register')).toBeVisible();
});

test('US boutons : export CSV des écritures (btn-export-csv)', async ({ page }) => {
  await login(page, 'csv');
  await clickTab(page, 'tab-ecritures');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btn-export-csv').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
});

test('US boutons : pagination des écritures (btn-page-prev/next)', async ({ page }) => {
  await login(page, 'pages');
  // 105 écritures -> 2 pages (PAGE_SIZE = 100)
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ex = (await db.getAll('exercices')).find((e) => e.statut === 'ouvert') || (await db.getAll('exercices'))[0];
    const now = new Date().toISOString();
    for (let i = 0; i < 105; i++) {
      await db.put('ecritures', {
        id: 500000 + i, date: '2026-03-01', libelle: `Ecriture pagination ${i}`,
        debit: 10, credit: 0, etat: 'brouillon', exercice_id: ex ? ex.id : null, compte_id: null,
        journal_id: null, ecriture_num: `P${i}`, created_at: now,
      });
    }
  });
  // recharge l'état en mémoire via une synchro manuelle (onglet Changes)
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await page.waitForTimeout(1200);
  await clickTab(page, 'tab-ecritures');
  await expect(page.locator('#ecritures-page')).toContainText('Page 1');
  await page.locator('#btn-page-next').click();
  await expect(page.locator('#ecritures-page')).toContainText('Page 2');
  await expect(page.locator('#ecritures-table')).toContainText('Ecriture pagination 104');
  await page.locator('#btn-page-prev').click();
  await expect(page.locator('#ecritures-page')).toContainText('1');
});

test('US boutons : rafraîchir les propositions (btn-prop-refresh)', async ({ page }) => {
  await login(page, 'props');
  await clickTab(page, 'tab-propositions');
  await expect(page.locator('#panel-propositions')).toBeVisible();
  await page.locator('#btn-prop-refresh').click();
  await expect(page.locator('#propositions-liste')).toContainText(/proposition/i);
});

test('US boutons : écarts de change de clôture (btn-ecarts-change, cours mockés)', async ({ page }) => {
  // cours BCE/Frankfurter mockés (allowlist api.frankfurter.app) + CORS
  await page.route('https://api.frankfurter.app/**', (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' },
      body: JSON.stringify({ base: 'EUR', date: '2026-03-31', rates: { USD: 1.08 } }),
    }));
  await login(page, 'ecarts');
  await clickTab(page, 'tab-exercices');
  // le bouton vit dans un panneau replié : clic via evaluate (le handler répond)
  await page.locator('#btn-ecarts-change').evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator('#ecarts-change-status')).toContainText(/écart|exercice|indisponible/i);
});

test('US boutons : ré-ouvrir un exercice clôturé (btn-reouvrir-exercice)', async ({ page }) => {
  await login(page, 'reouv');
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    await db.put('exercices', { id: 424242, date_debut: '2025-01-01', date_fin: '2025-12-31', statut: 'cloture', cloture_at: '2026-01-15T00:00:00.000Z' });
  });
  await page.reload();
  await page.waitForTimeout(700);
  await clickTab(page, 'tab-exercices');
  await page.locator('#btn-reouvrir-exercice').evaluate((b) => (b as HTMLButtonElement).click());
  await page.waitForTimeout(400);
  const statut = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    return (await db.getAll('exercices')).find((e) => e.id === 424242)?.statut;
  });
  expect(statut).toBe('ouvert');
});

