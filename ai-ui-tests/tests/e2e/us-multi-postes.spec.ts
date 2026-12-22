// USER STORY (EF-2 / synchro multi-postes) :
// EF couverts : EF-2, EF-3 (pas de duplication des ordres), EF-28 (notification quasi temps réel)
// « En tant que comptable travaillant sur deux postes, je saisis une écriture
//  sur le poste A et je la synchronise ; sur le poste B (même compte), à la
//  connexion, l'écriture apparaît automatiquement (pull du blob chiffré). »

import { test, expect } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const EMAIL = 'multi@example.com';
const PASSWORD = 'mot-de-passe-multi1';
const LIBELLE = 'Ecriture depuis le poste A';

test('US multi-postes : saisie sur A, synchro chiffrée, visible sur B', async ({ browser }) => {
  // Poste A : création du compte + saisie + synchro
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await pageA.goto('/login');
  await pageA.locator('#username').fill(EMAIL);
  await pageA.locator('#password').fill(PASSWORD);
  await pageA.locator('#btn-register').click();
  await unlockIfNeeded(pageA, PASSWORD);
  await expect(pageA.locator('#ecritures-table')).toBeVisible();
  await pageA.waitForTimeout(500); // init() terminé (handlers attachés)
  await pageA.locator('#f-journal').fill('VTE');
  await pageA.locator('#f-compte').fill('707000');
  await pageA.locator('#f-libelle').fill(LIBELLE);
  await pageA.locator('#f-debit').fill('42');
  await pageA.locator('#btn-submit-ecriture').click();
  await expect(pageA.locator('#ecritures-table')).toContainText(LIBELLE, { timeout: 15000 });
  await clickTab(pageA, 'tab-changes');
  await pageA.locator('#btn-sync').click();
  await expect(pageA.locator('#sync-status')).toContainText('0 opération', { timeout: 15000 });
  await ctxA.close();

  // Poste B : connexion avec le même compte -> pull auto du blob chiffré
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await pageB.goto('/login');
  await pageB.locator('#username').fill(EMAIL);
  await pageB.locator('#password').fill(PASSWORD);
  await pageB.locator('#btn-login').click();
  await unlockIfNeeded(pageB, PASSWORD);
  await expect(pageB.locator('#ecritures-table')).toContainText(LIBELLE, { timeout: 20000 });
  await ctxB.close();
});
