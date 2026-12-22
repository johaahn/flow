// USER STORY (annexe comptable) :
// EF couverts : EF-30 (liasse fiscale éditable)
// « En tant que comptable, je renseigne les faits marquants de l'exercice et
// je télécharge l'annexe jointe à la liasse fiscale (XML/PDF). »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const EMAIL = 'annexe@example.com';
const PASSWORD = 'mot-de-passe-annexe-1';

test('EC-41 : annexe de la liasse — faits marquants + XML 3310-annexe', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  // Given : une écriture et un fait marquant renseigné
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente de l\'exercice');
  await page.locator('#f-credit').fill('1000');
  await page.locator('#btn-submit-ecriture').click();

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-bilan').click();
  await page.locator('#annexe-notes').fill("Cession d'un immeuble en mars");
  await page.locator('#btn-annexe-save').click();
  await page.waitForTimeout(300);

  // When : je télécharge l'annexe XML
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#dl-annexe-xml').click(),
  ]);
  const path = await download.path();
  const xml = await (await import('node:fs')).readFileSync(path, 'utf-8');

  // Then : l'annexe contient l'exercice, le fait marquant et le nombre d'écritures
  expect(download.suggestedFilename()).toBe('annexe.xml');
  expect(xml).toContain('<annexe');
  expect(xml).toContain('Cession d\'un immeuble en mars');
  expect(xml).toContain('nb_ecritures="1"');

  // la note persiste après rechargement (stockée localement, synchronisée)
  await page.reload();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#annexe-notes')).toHaveValue("Cession d'un immeuble en mars");
});
