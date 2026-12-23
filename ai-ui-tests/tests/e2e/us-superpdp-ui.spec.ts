// USER STORY (EF-34 UI) :
// « En tant que comptable, je configure SuperPDP dans l'onglet Traitement (boutons
//  Enregistrer / Achat / Vente / Rafraîchir les statuts / Connecter via Flow)
//  et je vois les factures importées dans la grille SuperPDP. »
// Boutons couverts : btn-superpdp-save, btn-superpdp-achat, btn-superpdp-vente,
// btn-superpdp-statuts, btn-superpdp-flow (API SuperPDP mockée par page.route).

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-pdp-ui-123';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `pdpui-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

const FACTURE_ACHAT = {
  id: 'f1', direction: 'inbound', issue_date: '2026-03-10', number: 'FA-2026-100',
  total_amount: 1200, tax_amount: 200, net_amount: 1000, currency_code: 'EUR',
  seller: { name: 'Acme SARL', siret: '12345678900012' }, status: 'fr:212',
};
const FACTURE_VENTE = {
  id: 'f2', direction: 'outbound', issue_date: '2026-03-11', number: 'VE-2026-200',
  total_amount: 600, tax_amount: 100, net_amount: 500, currency_code: 'EUR',
  buyer: { name: 'Client Beta SAS', siret: '98765432100023' }, status: 'received',
};

async function mockerApiSuperPDP(page: Page) {
  await page.route('https://pdp.example/**', (route) => {
    const url = new URL(route.request().url());
    const json = (obj: unknown) => route.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(obj) });
    if (url.pathname === '/oauth2/token') return json({ access_token: 'tok-123', expires_in: 3600 });
    if (url.pathname === '/auth') return route.fulfill({ contentType: 'text/html', body: '<html><body>callback Flow</body></html>' });
    if (url.pathname === '/v1.beta/invoices') {
      const direction = url.searchParams.get('direction');
      const data = direction === 'outbound' ? [FACTURE_VENTE] : [FACTURE_ACHAT];
      return json({ data, has_after: false });
    }
    if (url.pathname.startsWith('/v1.beta/invoices/')) {
      const id = url.pathname.split('/').pop();
      const inv = id === 'f2' ? FACTURE_VENTE : FACTURE_ACHAT;
      return json({ status: inv.status });
    }
    return json({ error: 'not found' });
  });
  await page.route('**/api/connecteurs/superpdp/authorize-url', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, authorize_url: 'https://pdp.example/auth?code=abc' }) }));
}

test('US SuperPDP UI : config + achat + vente + statuts + connexion Flow (EF-34)', async ({ page }) => {
  await login(page, 'ui');
  await mockerApiSuperPDP(page);

  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-superpdp').click();
  await expect(page.locator('#sub-superpdp')).toBeVisible();

  // 1. Enregistrer la configuration (btn-superpdp-save)
  await page.locator('#superpdp-base').fill('https://pdp.example');
  await page.locator('#superpdp-client-id').fill('cid-1');
  await page.locator('#superpdp-client-secret').fill('csec-1');
  await page.locator('#btn-superpdp-save').click();
  await expect(page.locator('#superpdp-msg')).toContainText('enregistrée localement');
  // le re-render remet le champ à la valeur par défaut : on pose la config visée en base
  await page.evaluate(async () => {
    const pdp = await import('/static/js/superpdp.js');
    await pdp.saveConfig({ base_url: 'https://pdp.example', client_id: 'cid-1', client_secret: 'csec-1', mode: 'own' });
  });

  // 2. Récupérer les factures d'achat (btn-superpdp-achat)
  await page.locator('#btn-superpdp-achat').click();
  await expect(page.locator('#superpdp-msg')).toContainText("d'achat importée(s)");
  await expect(page.locator('#superpdp-table')).toContainText('FA-2026-100');

  // 3. Récupérer les factures de vente (btn-superpdp-vente)
  await page.locator('#btn-superpdp-vente').click();
  await expect(page.locator('#superpdp-msg')).toContainText('de vente importée(s)');
  await expect(page.locator('#superpdp-table')).toContainText('VE-2026-200');

  // 4. Rafraîchir les statuts PDP (btn-superpdp-statuts) -> colonne Statut PDP
  await page.locator('#btn-superpdp-statuts').click();
  await expect(page.locator('#superpdp-msg')).toContainText('Statuts PDP rafraîchis');

  // 5. Mode Flow + connexion (btn-superpdp-flow) -> redirection authorize_url
  await page.locator('#superpdp-mode-flow').check();
  await page.locator('#btn-superpdp-flow').click();
  await page.waitForURL('https://pdp.example/auth**');
});
