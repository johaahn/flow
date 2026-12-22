// USER STORY (déclaration TVA) :
// EF couverts : EF-13 (vue Traitement / TVA), EF-14 (Cerfa & EDI)
// « En tant que comptable, je saisis des écritures avec TVA, puis je génère
// la déclaration CA3 (cerfa 3310-CA3) de la période et la transmets en EDI. »

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';


async function loginOrRegister(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, password);
  try {
    await expect(page.locator('#ecritures-table')).toBeVisible({ timeout: 4000 });
  } catch {
    await page.goto('/login');
    await page.locator('#username').fill(email);
    await page.locator('#password').fill(password);
    await page.locator('#btn-register').click();
    await unlockIfNeeded(page, password);
    await expect(page.locator('#ecritures-table')).toBeVisible({ timeout: 8000 });
  }
}

const EMAIL = 'tva-ca3@example.com';
const PASSWORD = 'mot-de-passe-tva-1';

async function saisirEcriture(page, journal: string, compte: string, libelle: string, debit: string, credit: string) {
  await page.locator('#f-journal').fill(journal);
  await page.locator('#f-compte').fill(compte);
  await page.locator('#f-libelle').fill(libelle);
  await page.locator('#f-debit').fill(debit);
  await page.locator('#f-credit').fill(credit);
  await page.locator('#btn-submit-ecriture').click();
  await page.waitForTimeout(200);
}

test('EC-40 : calcul CA3 mensuelle et XML 3310-CA3 depuis les écritures TVA', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  const now = new Date();
  const periode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = `${periode}-15`;

  // Given : vente avec TVA collectée 200 €, achat avec TVA déductible 100 €
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'VTE', '707000', 'Vente mars', '0', '1000');
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'VTE', '44571', 'TVA 20% vente', '0', '200');
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'ACH', '606000', 'Fournitures', '500', '0');
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'ACH', '44566', 'TVA déductible achat', '100', '0');

  // When : j'ouvre Traitement > TVA et je calcule la CA3 du mois en cours
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-tva').click();
  await page.locator('#tva-periode').fill(periode);
  await page.locator('#btn-ca3').click();

  // Then : TVA à payer = 200 - 100 = 100 €, et le XML 3310-CA3 est téléchargeable
  await expect(page.locator('#ca3-result')).toContainText('TVA à payer');
  await expect(page.locator('#ca3-result')).toContainText('100,00');
  await expect(page.locator('#dl-ca3-xml')).toHaveAttribute('download', `CA3-${periode}.xml`);

  const xml = await page.evaluate(async () => {
    const href = document.querySelector('#dl-ca3-xml').href;
    return await (await fetch(href)).text();
  });
  expect(xml).toContain('numero="3310-CA3"');
  expect(xml).toContain(`periode="${periode}"`);
  expect(xml).toContain('montant="100.00"');
});


test('EC-41 : CA3 en saisie manuelle (compta non à jour) — montants surchargés et journalisés', async ({ page }) => {
  const EMAIL41 = `ca3-manuel-${Date.now()}@example.com`;
  let xmlTransmis = null;
  await page.route('**/api/cerfa/3310-CA3/transmettre', async (r) => {
    xmlTransmis = r.request().postDataJSON().xml;
    await r.fulfill({ json: { ok: true, accuse: { id_transmission: 'CA3-MANUEL-1' } } });
  });
  await loginOrRegister(page, EMAIL41, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  const now = new Date();
  const periode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = `${periode}-15`;
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'VTE', '707000', 'Vente', '0', '1000');
  await page.locator('#f-date').fill(today);
  await saisirEcriture(page, 'VTE', '44571', 'TVA vente', '0', '200');

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-tva').click();
  await page.locator('#tva-periode').fill(periode);
  await page.locator('#btn-ca3').click();
  await expect(page.locator('#ca3-result')).toContainText('200,00');

  // mode saisie manuelle : on corrige la collectée (compta non à jour)
  await page.locator('#ca3-mode-manuel').check();
  await page.locator('#ca3-manuel-collectee').fill('350');
  await page.locator('#btn-ca3').click();
  await expect(page.locator('#ca3-result')).toContainText('saisie manuelle');
  await expect(page.locator('#ca3-result')).toContainText('350,00');

  await page.locator('#btn-ca3-edi').click();
  await expect(page.locator('#ca3-result')).toContainText('CA3-MANUEL-1');
  expect(xmlTransmis).toContain('montant="350.00"');
});
