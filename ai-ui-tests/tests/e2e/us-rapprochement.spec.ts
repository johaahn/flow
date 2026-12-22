// USER STORY (rapprochement bancaire) :
// EF couverts : EF-17 (banque), EF-22 (tableau des propositions)
// « En tant que comptable, je rapproche automatiquement les lignes du relevé
// bancaire importé avec les écritures 512*, et je marque les rapprochements. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'rapprochement@example.com';
const PASSWORD = 'mot-de-passe-rappro-1';

test('EC-45 : rapprochement bancaire ligne de relevé ↔ écriture 512', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  const today = new Date().toISOString().slice(0, 10);

  // Given : une écriture bancaire et une ligne de relevé correspondante
  await page.locator('#f-date').fill(today);
  await page.locator('#f-journal').fill('BQ');
  await page.locator('#f-compte').fill('512000');
  await page.locator('#f-libelle').fill('Virement client X');
  await page.locator('#f-credit').fill('250');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Virement client X');

  await page.evaluate(async (today) => {
    const db = await import('/static/js/db-local.js');
    await db.put('releve_lignes', {
      id: Date.now(), date: today, libelle: 'VIR CLIENT X', montant: -250,
      statut: 'valide', role: 'ligne', created_at: new Date().toISOString(),
    });
  }, today);

  // When : Traitement > Banque > Rapprocher
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-banque').click();
  await page.locator('#btn-rapprocher').click();

  // Then : 1 rapprochement proposé
  await expect(page.locator('#rapprochement-msg')).toContainText('1 rapprochée(s)');
  await expect(page.locator('#rapprochement-table')).toContainText('VIR CLIENT X');

  // And : je marque les rapprochements -> l'écriture porte la référence
  await page.locator('#btn-rapprochement-valider').click();
  await expect(page.locator('#rapprochement-msg')).toContainText('marqués');
  const rapprochee = await page.evaluate(async () => {
    const ecs = await (await import('/static/js/db-local.js')).getAll('ecritures');
    return ecs.find((e) => e.rapprochement);
  });
  expect(rapprochee).toBeTruthy();
});
