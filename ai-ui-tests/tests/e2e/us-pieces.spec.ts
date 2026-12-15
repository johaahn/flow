// USER STORY (EF-21) :
// « En tant que comptable, quand je remets le même PDF de relevé déjà passé en
//  comptabilité, ses lignes sont marquées « duplicata » (hash identique) et
//  aucune écriture n'est recréée. »

import { test, expect } from '@playwright/test';

const EMAIL = 'pieces@example.com';
const PASSWORD = 'mot-de-passe-pj-123';

function pdfMinimal(ligneTexte: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${ligneTexte}) Tj ET`;
  return Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${stream.length} >> stream
${stream}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
`, 'latin1');
}

const PDF_RELEVE = pdfMinimal('15/03/2026 PAIEMENT FOURNISSEUR X -1 240,00 EUR');

test('US pièces jointes : même PDF re-uploadé -> duplicata, pas de 2e écriture', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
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

  // 1er upload + validation -> écriture avec piece_hash
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  await page.locator('#subtab-banque').click();
  await page.locator('#banque-file').setInputFiles({ name: 'releve.pdf', mimeType: 'application/pdf', buffer: PDF_RELEVE });
  await page.locator('#btn-banque-ocr').click();
  await expect(page.locator('#banque-table')).toContainText('PAIEMENT FOURNISSEUR X');
  await page.locator('#banque-table button', { hasText: 'Valider' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('PAIEMENT FOURNISSEUR X');

  // 2e upload du MÊME PDF -> lignes marquées duplicata
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-banque').click();
  await page.locator('#banque-file').setInputFiles({ name: 'releve.pdf', mimeType: 'application/pdf', buffer: PDF_RELEVE });
  await page.locator('#btn-banque-ocr').click();
  await expect(page.locator('#banque-msg')).toContainText('duplicata', { timeout: 10000 });
  await expect(page.locator('#banque-table')).toContainText('duplicata');

  // la validation d'une ligne duplicata ne crée aucune écriture (reste 1 seule)
  await page.locator('#banque-table tr', { hasText: 'duplicata' }).locator('button', { hasText: 'Valider' }).click();
  await page.waitForTimeout(800);
  await page.locator('#tab-ecritures').click();
  const rows = await page.locator('#ecritures-table tbody tr').count();
  expect(rows).toBe(1);
});
