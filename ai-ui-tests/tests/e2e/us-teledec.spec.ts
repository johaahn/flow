// USER STORY (EF-49) : pour chaque CERFA supporté, prévisualiser la liasse générée
// depuis les écritures, transmettre à TELEDEC (mock), poller le statut, et afficher
// tous les types d'erreurs (états TELEDEC, erreurs DGFiP, transport, hors ligne).

import { test, expect } from '@playwright/test';

async function setSelect(page: import('@playwright/test').Page, id: string, value: string) {
  await page.evaluate(([sel, v]) => {
    const el = document.querySelector(sel);
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [`#${id}`, value]);
}

const EMAIL = 'teledec-e2e@example.com';
const PASSWORD = 'mot-de-passe-tdc-1';
const FORMS = ['2065', '3310CA3', '2571'];

async function mockTeledec(page, { statusBody }) {
  await page.route('**/api/teledec/token', (r) => r.fulfill({ json: { ok: true, access_token: 'TEST', expires_in: 3600 } }));
  await page.route('**/service/declaration-marque-blanche', (r) => r.fulfill({ status: 201, json: { reference: 'TDC-REF-1' } }));
  await page.route('**/service/declaration-status*', (r) => r.fulfill({ json: statusBody }));
}

test('EC-46 : génération + prévisualisation de chaque CERFA depuis les écritures', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(400);

  // une écriture de vente avec TVA
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente test');
  await page.locator('#f-credit').fill('10000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente test');
  await page.locator('#f-compte').fill('445710');
  await page.locator('#f-libelle').fill('TVA collectee');
  await page.locator('#f-debit').fill('0');
  await page.locator('#f-credit').fill('2000');
  await page.locator('#btn-submit-ecriture').click();

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();

  for (const form of FORMS) {
    await setSelect(page, 'liasse-form-select', form);
    await page.locator('#tdc-millesime').selectOption('2026');
    await page.locator('#btn-tdc-preview').click();
    await expect(page.locator('#tdc-preview')).toBeVisible();
    await expect(page.locator('#tdc-preview')).toContainText(`"bloc"`);
    const rows = await page.locator('#liasse-edit-table tbody tr').count();
    expect(rows).toBeGreaterThan(0);
  }
});

test('EC-47 : transmission TELEDEC (mock) puis polling statut OK', async ({ page }) => {
  await mockTeledec(page, { statusBody: { statut: 'OK' } });
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-login').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(400);

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await page.locator('#btn-tdc-preview').click();
  await page.locator('#btn-tdc-transmettre').click();
  // le polling démarre dès la transmission : le statut final doit être OK
  await expect(page.locator('#tdc-status')).toContainText('OK', { timeout: 10000 });
  await expect(page.locator('#tdc-status')).toContainText('accepté');
});

test('EC-48 : tous les types d\'erreurs de déclaration affichés', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(EMAIL);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-login').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(400);
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();

  // 1) erreur DGFiP (état ERREUR + declarationErreurs)
  await mockTeledec(page, { statusBody: { statut: 'ERREUR', declarationErreurs: [{ code: 'X1', message: 'Case HA_2065 incohérente avec la liasse 2050' }] } });
  await page.locator('#btn-tdc-statut').click();
  await expect(page.locator('#tdc-erreurs')).toContainText('Case HA_2065 incohérente');

  // 2) rejeté
  await page.unroute('**/service/declaration-status*');
  await page.route('**/service/declaration-status*', (r) => r.fulfill({ json: { statut: 'Rejected' } }));
  await page.locator('#btn-tdc-statut').click();
  await expect(page.locator('#tdc-erreurs')).toContainText('Rejected');

  // 3) erreur de transport (HTTP 503)
  await page.unroute('**/service/declaration-status*');
  await page.route('**/service/declaration-status*', (r) => r.fulfill({ status: 503, json: {} }));
  await page.locator('#btn-tdc-statut').click();
  await expect(page.locator('#tdc-erreurs')).toContainText('503');

  // 4) hors ligne : on démonte les mocks réseau puis on coupe le réseau
  await page.unroute('**/api/teledec/token');
  await page.unroute('**/service/declaration-marque-blanche');
  await page.unroute('**/service/declaration-status*');
  await page.context().setOffline(true);
  await page.locator('#btn-tdc-transmettre').click();
  await expect(page.locator('#tdc-status')).toContainText('Échec');
  await expect(page.locator('#tdc-erreurs')).toContainText('transport');
});
