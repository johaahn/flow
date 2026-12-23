// E2E zéro connaissance contre la vraie app Flask (projet « flask », port 5001) :
// EF couverts : EF-18 (protocole de stockage), EF-26 (base utilisateurs chiffrée)
// 1. création de compte + connexion (la clé AES est dérivée du mot de passe) ;
// 2. saisie d'une écriture avec un libellé secret ;
// 3. synchronisation : le blob stocké côté serveur ne contient PAS le libellé ;
// 4. nouvel onglet (sessionStorage vidé) -> écran de déverrouillage -> mot de passe ->
//    l'écriture réapparaît (déchiffrée localement depuis le blob serveur).

import { test, expect } from '@playwright/test';
import { acceptDialogs } from './helpers';
import { clickTab, unlockIfNeeded } from './helpers';

const EMAIL = 'zk@example.com';
const PASSWORD = 'mot-de-passe-zk-123';
const LIBELLE_SECRET = 'ULTRA_SECRET_LIBELLE_987';

test('parcours zéro connaissance : saisie locale, blob serveur chiffré, déverrouillage', async ({ page }) => {
  acceptDialogs(page);
  // 1. création du compte via l'UI
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé

  // 2. saisie d'une écriture (date du jour, pré-remplie)
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill(LIBELLE_SECRET);
  await page.locator('#f-debit').fill('100');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText(LIBELLE_SECRET);

  // 3. synchro puis lecture du blob côté serveur : il doit être chiffré
  await clickTab(page, 'tab-changes');
  await page.locator('#btn-sync').click();
  await expect(page.locator('#sync-status')).toContainText('0 opération');
  const db = await page.evaluate(async () => (await fetch('/api/db')).json());
  expect(db.ok).toBe(true);
  expect(db.blob).toBeTruthy();
  expect(db.blob).not.toContain(LIBELLE_SECRET);
  expect(db.blob).not.toContain('707000');

  // 4. nouvel onglet (sessionStorage vidé = onglet fermé) -> déverrouillage requis
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('#unlock-password')).toBeVisible();
  // tant que le coffre est verrouillé, aucune donnée comptable n'est affichée
  await expect(page.locator('#ecritures-table')).not.toContainText(LIBELLE_SECRET);
  await page.locator('#unlock-password').fill(PASSWORD);
  await page.locator('#unlock-form button[type="submit"]').click();
  // après déverrouillage, le blob serveur est tiré, déchiffré, et l'écriture réapparaît
  await expect(page.locator('#ecritures-table')).toContainText(LIBELLE_SECRET);
});
