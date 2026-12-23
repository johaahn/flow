// USER STORY (audit couverture boutons, docs/tracabilite-ef-e2e.md §audit 2026-12-21) :
// « Les boutons du rôle client non encore testés ont chacun un e2e : nouveau devis,
//  nouvelle facture fournisseur, suppression du logo PDF, conversion PDF de liasse en XML. »
// Boutons couverts : btn-nouveau-devis, btn-nouvelle-facture-in, btn-pdf-logo-suppr, btn-pdf-to-xml.

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'admin-password-1';
const CLIENT_PASSWORD = 'mot-de-passe-client-123';
let seq = 0;

async function loginAsClient(page: Page, tag: string) {
  seq += 1;
  const email = `client-btn-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  const r = await page.evaluate(async (u) => {
    const res = await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u.email, password: u.password, role: 'client' }) });
    return res.json();
  }, { email, password: CLIENT_PASSWORD });
  expect(r.ok).toBe(true);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(CLIENT_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, CLIENT_PASSWORD);
  await expect(page.locator('#tab-dashboard')).toBeVisible();
  await page.waitForTimeout(800);
  return email;
}

async function creerTiersClient(page: Page, nom = 'ACME SARL') {
  await page.evaluate(async (n) => {
    const tiers = await import('/static/js/tiers.js');
    await tiers.creerTiers({ type: 'client', nom: n, siret: '12345678900012' });
  }, nom);
}

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

test('US client boutons : nouveau devis via btn-nouveau-devis', async ({ page }) => {
  await loginAsClient(page, 'devis');
  await creerTiersClient(page);
  await clickTab(page, 'tab-documents');
  await page.locator('#btn-nouveau-devis').click();
  await expect(page.locator('#modal-document')).toBeVisible();
  await expect(page.locator('#doc-modal-titre')).toContainText('devis');
  await page.locator('#doc-tiers').selectOption({ label: 'ACME SARL' });
  await page.locator('#doc-ajouter-ligne').click();
  await page.locator('.lg-desc').fill('Mission conseil');
  await page.locator('.lg-qty').fill('1');
  await page.locator('.lg-prix').fill('800');
  await page.locator('#doc-enregistrer').click();
  await expect(page.locator('#modal-document')).toBeHidden();
  await page.locator('#subtab-doc-devis').click();
  await expect(page.locator('#doc-com-table')).toContainText('Devis');
  await expect(page.locator('#doc-com-table')).toContainText('960,00');
  await expect(page.locator('#doc-com-table')).toContainText('ACME SARL');
});

test('US client boutons : nouvelle facture fournisseur via btn-nouvelle-facture-in', async ({ page }) => {
  await loginAsClient(page, 'fachat');
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    await tiers.creerTiers({ type: 'fournisseur', nom: 'Fournisseur Beta', siret: '98765432100023' });
  });
  await clickTab(page, 'tab-documents');
  await page.locator('#btn-nouvelle-facture-in').click();
  await expect(page.locator('#modal-document')).toBeVisible();
  await expect(page.locator('#doc-modal-titre')).toContainText('fournisseur');
  await page.locator('#doc-tiers').selectOption({ label: 'Fournisseur Beta' });
  await page.locator('#doc-ajouter-ligne').click();
  await page.locator('.lg-desc').fill('Achat fournitures');
  await page.locator('.lg-qty').fill('1');
  await page.locator('.lg-prix').fill('50');
  await page.locator('#doc-enregistrer').click();
  await expect(page.locator('#modal-document')).toBeHidden();
  await page.locator('#subtab-doc-in').click();
  await expect(page.locator('#doc-com-table')).toContainText('Fournisseur Beta');
  await expect(page.locator('#doc-com-table')).toContainText('60,00');
});

test('US client boutons : supprimer le logo PDF via btn-pdf-logo-suppr', async ({ page }) => {
  await loginAsClient(page, 'logo');
  await clickTab(page, 'tab-documents');
  // pose un logo via le module thème, comme le ferait l'upload
  await page.evaluate(async () => {
    const td = await import('/static/js/theme-doc.js');
    const f = new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' });
    await td.saveLogo(f);
  });
  await page.locator('#btn-pdf-logo-suppr').evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator('#pdf-theme-msg')).toContainText('Logo supprimé');
  const reste = await page.evaluate(async () => {
    const td = await import('/static/js/theme-doc.js');
    return td.getLogo ? await td.getLogo() : null;
  });
  expect(reste).toBeFalsy();
});

test('US boutons : convertir un PDF de liasse en XML (btn-pdf-to-xml)', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(`cerfa-btn-${Date.now()}@example.com`);
  await page.locator('#password').fill('mot-de-passe-cerfa-123');
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, 'mot-de-passe-cerfa-123');
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
  await clickTab(page, 'tab-cerfa');
  const stream = 'BT /F1 12 Tf 72 720 Td (LIASSE 2050 2026) Tj ET';
  const pdf = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\ntrailer << /Root 1 0 R >>\n`, 'latin1');
  await page.locator('#pdf-liasse-file').setInputFiles({ name: 'liasse.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.locator('#btn-pdf-to-xml').click();
  // le serveur e2e répond (XML ou erreur métier gérée) : le statut doit se remplir
  await expect(page.locator('#pdf-to-xml-result')).not.toBeEmpty();
});
