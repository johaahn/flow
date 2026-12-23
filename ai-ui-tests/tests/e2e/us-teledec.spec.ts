// USER STORY (EF-49) : pour chaque CERFA supporté, prévisualiser la liasse générée
// EF couverts : EF-14 (vue Cerfa & EDI), EF-49 (Teledec marque blanche)
// depuis les écritures, transmettre à TELEDEC (mock), poller le statut, et afficher
// tous les types d'erreurs (états TELEDEC, erreurs DGFiP, transport, hors ligne).

import { test, expect } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

async function setSelect(page: import('@playwright/test').Page, id: string, value: string) {
  await page.evaluate(([sel, v]) => {
    const el = document.querySelector(sel);
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [`#${id}`, value]);
}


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
  await unlockIfNeeded(page, PASSWORD);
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
  await expect(page.locator('#ecritures-table')).toContainText('TVA collectee', { timeout: 15000 });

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
  await unlockIfNeeded(page, PASSWORD);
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
  await unlockIfNeeded(page, PASSWORD);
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


test('EC-49 : génération + prévisualisation de TOUS les CERFA du millésime (index.json)', async ({ page }) => {
  await loginOrRegister(page, `tdc-all-${Date.now()}@example.com`, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(400);

  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente test all');
  await page.locator('#f-credit').fill('10000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente test all');

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();

  const forms = await page.evaluate(async () => {
    const r = await fetch('/static/liasses/index.json');
    const idx = await r.json();
    return Object.keys(idx.forms || idx.formulaires || {});
  });
  expect(forms.length).toBeGreaterThanOrEqual(14);

  for (const form of forms) {
    await setSelect(page, 'liasse-form-select', form);
    await page.locator('#tdc-millesime').selectOption('2026');
    await page.locator('#btn-tdc-preview').click();
    await expect(page.locator('#tdc-preview')).toContainText('"cases"');
    const rows = await page.locator('#liasse-edit-table tbody tr').count();
    expect(rows, `form ${form}`).toBeGreaterThan(0);
  }
});

test('EC-50 : la saisie manuelle (mode avancé) est prise en compte dans le payload transmis', async ({ page }) => {
  const EMAIL50 = `tdc-override-${Date.now()}@example.com`;
  let payload = null;
  await page.route('**/api/teledec/token', (r) => r.fulfill({ json: { ok: true, access_token: 'TEST', expires_in: 3600 } }));
  await page.route('**/service/declaration-marque-blanche', async (r) => {
    payload = r.request().postDataJSON();
    await r.fulfill({ status: 201, json: { reference: 'TDC-REF-2' } });
  });
  await page.route('**/service/declaration-status*', (r) => r.fulfill({ json: { statut: 'OK' } }));

  await loginOrRegister(page, EMAIL50, PASSWORD);
  await page.waitForTimeout(400);

  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente override');
  await page.locator('#f-credit').fill('10000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente override', { timeout: 15000 });

  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await setSelect(page, 'liasse-form-select', '2065');
  await page.locator('#tdc-millesime').selectOption('2026');
  await page.locator('#btn-tdc-preview').click();

  // case manuel = champ éditable même sans mode avancé
  const inputManuel = page.locator('#liasse-edit-table tbody tr input[type=number]').first();
  await expect(inputManuel).toBeVisible();

  // mode avancé : toutes les cases deviennent éditables, on surcharge la 1ère case auto
  await page.locator('#tdc-mode-avance').check();
  await page.locator('#btn-tdc-preview').click();
  const firstInput = page.locator('#liasse-edit-table tbody tr input[type=number]').first();
  await firstInput.click();
  await firstInput.fill('999999');
  await firstInput.press('Tab'); // commit (change) comme un vrai utilisateur
  // attendre que la saisie soit persistée en base (déterministe, évite la race)
  await expect.poll(async () => page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const rows = await db.getAll('liasse_saisies');
    return JSON.stringify(rows).includes('999999');
  }), { timeout: 10000 }).toBe(true);

  await page.locator('#btn-tdc-transmettre').click();
  await expect(page.locator('#tdc-status')).toContainText('accepté', { timeout: 10000 }); // polling a abouti

  expect(payload).not.toBeNull();
  expect(payload.surcharges.length).toBeGreaterThan(0);
  const s = payload.surcharges[0];
  expect(s.saisie).toBe('999999');
  expect(payload.cases[s.code]).toBe('999999');
});

test('EC-51 : comparatif N-1 — colonne N-1 avec delta sur la liasse et la vue Soldes', async ({ page }) => {
  const EMAIL51 = `tdc-n1-${Date.now()}@example.com`;
  await loginOrRegister(page, EMAIL51, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(400);

  // écriture en 2026 pour avoir un solde N
  const now = new Date();
  await page.locator('#f-date').fill(`${now.getFullYear()}-06-15`);
  await page.locator('#f-journal').fill('VTE');
  await page.locator('#f-compte').fill('707000');
  await page.locator('#f-libelle').fill('Vente N');
  await page.locator('#f-credit').fill('10000');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table')).toContainText('Vente N');

  // seed : exercice N-1 clôturé + snapshots (soldes + liasse 2065)
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const q = indexedDB.open('flow-local'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const tx = db.transaction(['exercices', 'vue_snapshots', 'liasse_snapshots'], 'readwrite');
    tx.objectStore('exercices').put({ id: 900, statut: 'cloture', date_debut: '2025-01-01', date_fin: '2025-12-31' });
    tx.objectStore('exercices').put({ id: 901, statut: 'ouvert', date_debut: '2026-01-01', date_fin: '2026-12-31' });
    tx.objectStore('vue_snapshots').put({ id: 'soldes-900', vue: 'soldes', exercice_id: 900, date_debut: '2025-01-01', date_fin: '2025-12-31', soldes: { '707000': 8000 }, saved_at: '2025-12-31T00:00:00Z' });
    tx.objectStore('liasse_snapshots').put({ id: '2065-2026-900', form: '2065', millesime: 2026, exercice_id: 900, date_debut: '2025-01-01', date_fin: '2025-12-31', cases: {}, surcharges: [], statut: 'OK', reference: 'N1-1', saved_at: '2025-12-31T00:00:00Z' });
    await new Promise((res) => { tx.oncomplete = res; });
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  if (await page.locator('#username').count()) await loginOrRegister(page, EMAIL51, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);

  // vue Soldes : colonne N-1 avec delta 10000 - 8000 = +2000
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-bilan').click();
  await page.locator('#btn-soldes-refresh').click();
  await expect(page.locator('#soldes-comptes-table thead .col-n1')).toContainText('Solde N-1');
  // le tbody se remplit de façon asynchrone : on re-clique si aucune ligne
  for (let i = 0; i < 5; i++) {
    if (await page.locator('#soldes-comptes-table tbody tr').count()) break;
    await page.locator('#btn-soldes-refresh').click();
    await page.waitForTimeout(1000);
  }
  await expect(page.locator('#soldes-comptes-table tbody tr').first()).toBeVisible();
  await expect(page.locator('#soldes-comptes-table')).toContainText('8000');
  await expect(page.locator('#soldes-comptes-table')).toContainText(/8000 \(Δ \+/);
  await expect(page.locator('#soldes-comptes-table td.col-n1').first()).toBeVisible();

  // liasse 2065 : colonne N-1 présente dans la prévisualisation
  await page.locator('#subtab-liasse').click();
  await setSelect(page, 'liasse-form-select', '2065');
  await page.locator('#tdc-millesime').selectOption('2026');
  await page.locator('#btn-tdc-preview').click();
  await expect(page.locator('#liasse-edit-table thead .col-n1')).toContainText('N-1');
});
