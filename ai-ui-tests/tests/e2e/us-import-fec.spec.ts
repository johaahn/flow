// USER STORY (import FEC) :
import { unlockIfNeeded } from './helpers';
// EF couverts : EF-32 (sessions d'import), EF-40 (pipeline d'import unique)
// « En tant que comptable, j'importe un fichier FEC (format à plat) : les
//  écritures sont insérées dans ma comptabilité locale, et si je réimporte le
//  même fichier, aucune écriture n'est dupliquée. »

import { test, expect } from '@playwright/test';

const EMAIL = 'fec@example.com';
const PASSWORD = 'mot-de-passe-fec-123';

const HEADER = ['JournalCode','JournalLib','EcritureNum','EcritureDate','CompteNum','CompteLib','CompAuxNum','CompAuxLib','PieceRef','PieceDate','EcritureLib','Debit','Credit','EcritureLet','DateLet','ValidDate','Montantdevise','Idevise'].join('\t');
const LIGNE = ['VTE','Ventes','FEC001','20260315','707000','Ventes de marchandises','','','','','Vente importée FEC','0,00','500,00','','','20260331','',''].join('\t');
const FEC = HEADER + '\n' + LIGNE + '\n';

test('US import FEC : insertion puis idempotence (pas de doublon)', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé

  // Given : j'importe le FEC
  await page.locator('#tab-fec').click();
  await page.locator('#fec-file').setInputFiles({ name: 'test.fec', mimeType: 'text/plain', buffer: Buffer.from(FEC) });
  await page.locator('#btn-fec-import').click();
  await expect(page.locator('#fec-result')).toContainText('1 insérée(s)');

  // Then : l'écriture apparaît dans la grille
  await page.locator('#tab-ecritures').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente importée FEC');

  // And : réimport du même fichier -> 0 insérée, 1 doublon
  await page.locator('#tab-fec').click();
  await page.locator('#fec-file').setInputFiles({ name: 'test.fec', mimeType: 'text/plain', buffer: Buffer.from(FEC) });
  await page.locator('#btn-fec-import').click();
  await expect(page.locator('#fec-result')).toContainText('0 insérée(s)');
  await expect(page.locator('#fec-result')).toContainText('1 doublon(s)');
});
