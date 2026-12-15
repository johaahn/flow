// USER STORY (EF-13) :
// « En tant que comptable, après avoir saisi des écritures, je télécharge le
//  grand livre en XML et en PDF depuis la vue Traitement : les documents sont
//  générés localement (zéro connaissance) et contiennent les bonnes écritures. »

import { test, expect } from '@playwright/test';

const EMAIL = 'docs@example.com';
const PASSWORD = 'mot-de-passe-doc-123';

test('US documents : grand livre XML/PDF générés localement', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  {
    const tf = page.locator('#token-form');
    if (await tf.isVisible().catch(() => false)) {
            await page.locator('#token-cabinet').fill('tok-cab-e2e');
      await page.locator('#token-client').fill('tok-cl-e2e');
      await page.locator('#btn-token-save').click();
    }
  }
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  // saisie d'une écriture de vente
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente documentée');
  await page.locator('#f-credit').fill('1000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente documentée');

  // téléchargement XML du grand livre
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  const dlXml = page.waitForEvent('download');
  await page.locator('#dl-grand-livre-xml').click();
  const downloadXml = await dlXml;
  expect(downloadXml.suggestedFilename()).toBe('grand-livre.xml');
  const xmlPath = await downloadXml.path();
  const xml = await page.evaluate(async (p) => {
    const f = await (await fetch('/static/js/documents.js')).text();
    return f.length > 0 && p;
  }, xmlPath);
  // lecture du contenu téléchargé via le contexte
  const fs = await import('node:fs');
  const content = fs.readFileSync(xmlPath, 'utf8');
  expect(content).toContain('<grand-livre');
  expect(content).toContain('Vente documentée');
  expect(content).toContain('solde compte="707000"');

  // téléchargement PDF du compte de résultat
  const dlPdf = page.waitForEvent('download');
  await page.locator('#dl-cr-pdf').click();
  const downloadPdf = await dlPdf;
  expect(downloadPdf.suggestedFilename()).toBe('compte-resultat.pdf');
  const pdfContent = fs.readFileSync(await downloadPdf.path());
  expect(pdfContent.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdfContent.toString('utf8')).toContain('COMPTE DE R');
});
