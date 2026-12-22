// USER STORY (maj dynamique du logiciel) :
// « En tant qu'utilisateur, si le serveur déploie une nouvelle version de
//  l'application pendant que je travaille, une notification non bloquante
//  m'en informe — y compris pendant un import FEC en cours, qui n'est pas
//  interrompu — et je peux appliquer la maj via « Recharger » (navigateur)
//  ou via le pont local (app Electron). »
// Scénario e2e : je crée un nouveau client, j'importe un FEC dans sa compta,
// et PENDANT l'import le serveur notifie une nouvelle version (simulée par
// interception de /api/version, comme un nouveau déploiement).

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const ADMIN = 'admin@example.com';
const PASSWORD = 'admin-password-1';
const NOUVELLE_VERSION = '99.0.0-e2e';
const NB_LIGNES = 5000;

const HEADER = ['JournalCode','JournalLib','EcritureNum','EcritureDate','CompteNum','CompteLib','CompAuxNum','CompAuxLib','PieceRef','PieceDate','EcritureLib','Debit','Credit','EcritureLet','DateLet','ValidDate','Montantdevise','Idevise'].join('\t');

function fecGrosFichier(n: number): string {
  const lignes = [HEADER];
  for (let i = 1; i <= n; i++) {
    lignes.push(['VTE','Ventes',`FEC${i}`,'20260315','707000','Ventes de marchandises','','','',`P${i}`,'Vente importée FEC','0,00','10,00','','','20260331','',''].join('\t'));
  }
  return lignes.join('\n') + '\n';
}

// Clic DOM (robuste aux recouvrements de layout en headless).
async function domClick(page: Page, id: string) {
  await page.evaluate((elm) => (document.getElementById(elm) as HTMLElement).click(), id);
}

test('US-MAJ-DYNAMIQUE : notification de nouvelle version pendant l\'import FEC, sans l\'interrompre', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé (version initiale enregistrée)

  // Given : je crée un nouveau client
  await clickTab(page, 'tab-clients');
  await page.locator('#new-client-societe').fill('Client Maj');
  await page.locator('#new-client-siren').fill('333333333');
  await domClick(page, 'btn-client-create');
  await expect(page.locator('#client-select option:text-is("Client Maj")')).toHaveCount(1);

  // Given : le serveur déploie une nouvelle version (simulation d'un nouveau deploy)
  await page.route('**/api/version', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, version: NOUVELLE_VERSION }),
  }));

  // When : j'importe un gros FEC dans la compta du nouveau client
  await clickTab(page, 'tab-fec');
  await page.locator('#fec-file').setInputFiles({ name: 'gros.fec', mimeType: 'text/plain', buffer: Buffer.from(fecGrosFichier(NB_LIGNES)) });
  await domClick(page, 'btn-fec-import');
  await expect(page.locator('#btn-fec-import')).toHaveText('Import en cours…');

  // And : pendant l'import, le serveur notifie la nouvelle version (contrôle déclenché à la reconnexion)
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  // Then : la bannière de maj apparaît SANS interrompre l'import toujours en cours
  const banner = page.locator('#update-banner');
  await expect(banner).toBeVisible({ timeout: 10000 });
  await expect(banner).toContainText(`Nouvelle version disponible (${NOUVELLE_VERSION})`);
  await expect(page.locator('#btn-fec-import')).toHaveText('Import en cours…');

  // And : l'import se termine correctement malgré la notification
  await expect(page.locator('#fec-result')).toContainText(`${NB_LIGNES} insérée(s)`, { timeout: 25000 });

  // And : la bannière persiste après l'import ; « Recharger » applique la maj
  await expect(banner).toBeVisible();
  await domClick(page, 'btn-update-reload');
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await expect(page.locator('#update-banner')).toBeHidden();
});
