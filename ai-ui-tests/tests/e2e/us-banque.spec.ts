// USER STORY (EF-17) :
// « En tant que comptable, je dépose le PDF d'un relevé bancaire : les lignes
//  sont reconnues par l'OCR (zéro rétention côté serveur), proposées dans la
//  vue Banque, et en cliquant sur « Valider » une écriture brouillon est créée. »

import { test, expect } from '@playwright/test';

const EMAIL = 'banque@example.com';
const PASSWORD = 'mot-de-passe-bq-123';

// PDF minimal avec couche texte (le parseur serveur extrait les chaînes Tj)
function pdfMinimal(ligneTexte: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${ligneTexte}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${stream.length} >> stream
${stream}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
`;
  return Buffer.from(pdf, 'latin1');
}

test('US banque : PDF relevé -> lignes proposées -> validation crée une écriture', async ({ page }) => {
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
  await page.waitForTimeout(500); // init() terminé (handlers d'onglets attachés)

  // When : je dépose le PDF du relevé (15/03/2026 PAIEMENT FOURNISSEUR X -1 240,00 EUR)
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  await page.locator('#subtab-banque').click();
  await expect(page.locator('#sub-banque')).toBeVisible();
  await page.locator('#banque-file').setInputFiles({
    name: 'releve.pdf', mimeType: 'application/pdf',
    buffer: pdfMinimal('15/03/2026 PAIEMENT FOURNISSEUR X -1 240,00 EUR'),
  });
  await page.locator('#btn-banque-ocr').click();
  await expect(page.locator('#banque-msg')).toContainText('1 ligne(s)');

  // Then : la ligne proposée apparaît avec le bon montant
  await expect(page.locator('#banque-table')).toContainText('PAIEMENT FOURNISSEUR X');
  await expect(page.locator('#banque-table')).toContainText('240');

  // And : « Valider » crée une écriture brouillon dans la comptabilité
  await page.locator('#banque-table button', { hasText: 'Valider' }).first().click();
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('PAIEMENT FOURNISSEUR X');
});
