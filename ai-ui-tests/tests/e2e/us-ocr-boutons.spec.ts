// USER STORY (audit couverture boutons, docs/tracabilite-ef-e2e.md §audit 2026-12-21) :
// « Les boutons d'analyse OCR/LLM serveur des sous-sections Facture-X et Notes de frais
//  ont chacun un test e2e (PDF avec couche texte, extraction côté serveur zéro rétention). »
// Boutons couverts : btn-facturex-ocr, btn-notefrais-ocr.

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-ocr-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `ocr-btn-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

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

test('US boutons OCR : Facture-X PDF via btn-facturex-ocr', async ({ page }) => {
  await login(page, 'fxocr');
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-facturex').click();
  await expect(page.locator('#sub-facturex')).toBeVisible();
  await page.locator('#facturex-files').setInputFiles({
    name: 'facture.pdf', mimeType: 'application/pdf',
    buffer: pdfMinimal('10/03/2026 FOURNISSEUR OCR Facture FX-OCR-1 1 200,00 EUR'),
  });
  await page.locator('#btn-facturex-ocr').click();
  await expect(page.locator('#facturex-msg')).toContainText('ligne(s) proposée(s)');
  await expect(page.locator('#facturex-table')).toContainText('FOURNISSEUR OCR');
});

test('US boutons OCR : note de frais PDF via btn-notefrais-ocr', async ({ page }) => {
  await login(page, 'nfocr');
  // salarié requis dans le select #notefrais-tiers
  const tiersId = await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'salarie', nom: 'Dupont' });
    return t.id;
  });
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-notefrais').click();
  await expect(page.locator('#sub-notefrais')).toBeVisible();
  // select amélioré (enhanceSelect) : on pose la valeur directement
  await page.evaluate((tid) => {
    const sel = document.getElementById('notefrais-tiers') as HTMLSelectElement;
    sel.value = String(tid);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, tiersId);
  await page.locator('#notefrais-files').setInputFiles({
    name: 'note.pdf', mimeType: 'application/pdf',
    buffer: pdfMinimal('10/03/2026 Taxi gare 25,50 EUR'),
  });
  await page.locator('#btn-notefrais-ocr').click();
  await expect(page.locator('#notefrais-msg')).toContainText('ligne(s) proposée(s)');
  await expect(page.locator('#notefrais-table')).toContainText('Taxi gare');
});
