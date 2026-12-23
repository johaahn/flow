// USER STORY (EF-29 état de connexion / opérations en attente de synchro) :
// « En tant qu'utilisateur, je vois dans le bandeau si mes opérations locales
//  sont synchronisées ou en attente (mode hors connexion). »
// EF couverts : EF-29 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-sync-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `sync-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

// EF-29 : le badge #sync-status reflète la file d'attente (0 en ligne, N hors connexion).
test('US-SYNC-STATUT-1 : le badge de synchro passe à « en attente » hors connexion puis revient à 0 (EF-29)', async ({ page }) => {
  await login(page, 'statut');
  const badge = page.locator('#sync-status');
  await expect(badge).toBeVisible();
  await expect.poll(async () => badge.textContent(), { timeout: 15000 }).toContain('0 opération');

  // exercice + écriture, puis passage hors connexion : la synchro échoue, la file grandit
  await page.locator('#tab-exercices').click();
  await page.locator('#x-debut').fill('2026-01-01');
  await page.locator('#x-fin').fill('2026-12-31');
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText('2026-12-31');

  await page.context().setOffline(true);
  await page.locator('#tab-ecritures').click();
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente hors connexion');
  await page.locator('#f-debit').fill('0');
  await page.locator('#f-credit').fill('50');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente hors connexion');
  await expect.poll(async () => badge.textContent(), { timeout: 15000 }).toMatch(/[1-9]\d* opération\(s\) en attente/);

  // retour en ligne : la synchro auto (événement online) vide la file
  await page.context().setOffline(false);
  await expect.poll(async () => badge.textContent(), { timeout: 20000 }).toContain('0 opération');
});
