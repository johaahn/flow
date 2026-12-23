// USER STORIES (EF-5 recherche progressive, EF-15 thème clair/sombre) :
// « En tant qu'utilisateur, je bénéficie d'une autocomplétion sur les libellés
//  déjà saisis, et je peux basculer le thème clair/sombre (persisté). »
// EF couverts : EF-5, EF-15 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-rt-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `rt-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

async function creerExercice(page: Page) {
  await page.locator('#tab-exercices').click();
  await page.locator('#x-debut').fill('2026-01-01');
  await page.locator('#x-fin').fill('2026-12-31');
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText('2026-12-31');
}

// EF-5 : la saisie partielle dans un filtre à autocomplétion propose les comptes connus.
test('US-RECHERCHE-1 : autocomplétion du filtre compte (EF-5)', async ({ page }) => {
  await login(page, 'recherche');
  // crée un compte pour alimenter les suggestions
  await page.locator('#tab-comptes').click();
  await page.locator('#c-numero').fill('707000');
  await page.locator('#c-libelle').fill('Prestations de services');
  await page.locator('#btn-submit-compte').click();
  await expect(page.locator('#comptes-table')).toContainText('707000');

  // filtre compte en saisie partielle -> la liste de suggestions s'ouvre
  await page.locator('#tab-ecritures').click();
  await page.locator('#flt-compte').fill('707');
  const list = page.locator('#flt-compte-list');
  await expect(list).toBeVisible();
  await expect(list).toContainText('707000');
  await expect(page.locator('#flt-compte')).toHaveAttribute('aria-expanded', 'true');
  // sélection d'une suggestion -> le champ prend la valeur complète
  await list.locator('li').first().click();
  await expect(page.locator('#flt-compte')).toHaveValue(/707000/);
});

// EF-15 : le bouton thème bascule clair/sombre, persiste en localStorage et survit au rechargement.
test('US-THEME-1 : bascule clair/sombre persistée après rechargement (EF-15)', async ({ page }) => {
  await login(page, 'theme');
  const avant = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(['clair', 'sombre']).toContain(avant);
  await page.locator('#btn-theme').click();
  const apres = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(apres).not.toBe(avant);
  await expect(page.locator('#btn-theme')).toContainText(apres === 'sombre' ? 'Clair' : 'Sombre');
  const saved = await page.evaluate(() => localStorage.getItem('flow-theme'));
  expect(saved).toBe(apres);
  await page.reload();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  const apresReload = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(apresReload).toBe(apres);
});
