// USER STORY (connecteur Powens, relevé mensuel par API — 100 % côté client) :
// « En tant que comptable, pour un nouveau client je configure Powens, je connecte
//  sa banque via la Webview (détection par polling, sans callback), et je récupère le
//  relevé d'un mois : les lignes proposées apparaissent dans la vue Banque. »
// Les situations d'erreur du serveur Powens sont simulées en mockant window.fetch
// (addInitScript) : 401, 429, 500, réseau coupé, connexion webauthRequired.

import { test, expect } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const ADMIN = 'admin@example.com';
const PASSWORD = 'admin-password-1';

const TXNS = [
  { id: 1001, date: '2026-02-02', value: -1240.0, wording: 'PAIEMENT CARTE 01/02 AMAZON.FR' },
  { id: 1002, date: '2026-02-05', value: 2500.0, wording: 'VIREMENT RECU CLIENT DUPONT SARL' },
  { id: 1003, date: '2026-02-10', value: -85.5, wording: 'PRELEVEMENT EDF ENERGIE' },
  { id: 1004, date: '2026-01-28', value: -49.9, wording: 'ABONNEMENT MOBILE FREE' }, // hors février
];

// Mock de l'API Powens (host *.biapi.pro) injecté avant les scripts de la page.
// window.__powensMock.mode pilote le scénario : ok | 401 | 429 | 500auth | network | webauth
const INIT_SCRIPT = `(() => {
  const realFetch = window.fetch.bind(window);
  window.__powensMock = { mode: 'ok' };
  const TXNS = ${JSON.stringify(TXNS)};
  window.fetch = async (url, opts = {}) => {
    const u = new URL(String(url), location.origin);
    if (!u.hostname.endsWith('biapi.pro')) return realFetch(url, opts);
    const mode = window.__powensMock.mode;
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (mode === 'network') throw new TypeError('Failed to fetch');
    if (mode === '401') return json({ code: 'invalidToken', message: 'Token invalide (401)' }, 401);
    if (u.pathname === '/2.0/auth/init') {
      if (mode === '500auth') return json({ message: 'Erreur interne Powens (500)' }, 500);
      return json({ auth_token: 'tok-permanent', id_user: 42 });
    }
    if (u.pathname === '/2.0/auth/token/code') return json({ code: 'tmpcode' });
    if (u.pathname === '/2.0/connectors') return json({ connectors: [{ id: 1, name: 'Crédit Agricole' }] });
    if (u.pathname === '/2.0/users/me/connections') {
      const state = mode === 'webauth' ? 'webauthRequired' : 'active';
      return json({ connections: [{ id: 555, id_connector: 1, state, active: state === 'active',
        connector: { id: 1, name: 'Crédit Agricole' },
        accounts: [{ id: 9001, id_connection: 555, name: 'Compte courant', balance: 5000 }] }] });
    }
    if (u.pathname === '/2.0/users/me/accounts') {
      return json({ accounts: [{ id: 9001, name: 'Compte courant', balance: 5000, currency: 'EUR', id_connection: 555 }] });
    }
    if (u.pathname.endsWith('/transactions')) {
      if (mode === '429') return json({ message: 'Trop de requêtes Powens (429)' }, 429);
      const min = u.searchParams.get('min_date'); const max = u.searchParams.get('max_date');
      return json({ transactions: TXNS.filter((t) => (!min || t.date >= min) && (!max || t.date <= max)) });
    }
    return json({ message: 'not found: ' + u.pathname }, 404);
  };
})();`

async function login(page, email = ADMIN, password = PASSWORD) {
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, password);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

async function creerEtBasculerSurClient(page, societe: string, siren: string) {
  await clickTab(page, 'tab-clients');
  await page.locator('#new-client-societe').fill(societe);
  await page.locator('#new-client-siren').fill(siren);
  await page.locator('#btn-client-create').click();
  await expect(page.locator(`#client-select option:text-is("${societe}")`)).toHaveCount(1);
  // la création bascule déjà sur le nouveau client (initialiserNouveauClient) :
  // on attend juste que le sélecteur reflète la bascule.
  const value = await page.locator(`#client-select option:text-is("${societe}")`).getAttribute('value');
  await page.waitForFunction((v) => document.querySelector('#client-select').value === v, value);
}

async function configurerPowens(page) {
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-banque').click();
  await page.locator('#powens-domain').fill('testsandbox');
  await page.locator('#powens-client-id').fill('cid');
  await page.locator('#powens-client-secret').fill('sec');
  await page.locator('#btn-powens-save').click();
  await expect(page.locator('#powens-msg')).toContainText('Authentifié');
}

async function allerVueBanque(page) {
  await clickTab(page, 'tab-traitement');
  await page.locator('#subtab-banque').click();
}

test.describe('Connecteur Powens — relevé mensuel et erreurs serveur', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(INIT_SCRIPT);
  });

  test('EC-P1 : nouveau client — config, connexion banque, relevé de février importé', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens', '333333333');

    await configurerPowens(page);
    // la connexion #555 apparaît dans le sélecteur
    await expect(page.locator('#powens-connexion')).toContainText('#555 Crédit Agricole (active)');

    await page.locator('#powens-connexion').selectOption('555');
    await page.locator('#powens-mois').selectOption('2');
    await page.locator('#powens-annee').fill('2026');
    await page.locator('#btn-powens-releve').click();

    await expect(page.locator('#powens-msg')).toContainText('Relevé 2026-02 importé : 3 ligne(s)');
    await expect(page.locator('#banque-table')).toContainText('AMAZON');
    await expect(page.locator('#banque-table')).toContainText('EDF');
    await expect(page.locator('#banque-table')).not.toContainText('FREE'); // janvier exclu
  });

  test('EC-P2 : réimport du même mois — duplicatas détectés, aucune nouvelle ligne', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens Dup', '444444444');
    await configurerPowens(page);
    await page.locator('#powens-connexion').selectOption('555');
    await page.locator('#powens-mois').selectOption('2');
    await page.locator('#powens-annee').fill('2026');
    await page.locator('#btn-powens-releve').click();
    await expect(page.locator('#powens-msg')).toContainText('3 ligne(s)');
    await page.locator('#btn-powens-releve').click();
    await expect(page.locator('#powens-msg')).toContainText('0 ligne(s)');
    await expect(page.locator('#powens-msg')).toContainText('3 déjà connue(s)');
  });

  test('EC-P3 : serveur Powens 401 (token invalide) — erreur affichée dans la vue Banque', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens 401', '555555555');
    await configurerPowens(page); // mode ok : authInit OK, token stocké
    await page.evaluate(() => { window.__powensMock.mode = '401'; });
    await allerVueBanque(page); // renderPowens -> listerConnexions -> 401
    await expect(page.locator('#powens-connexion')).toContainText('erreur');
    await expect(page.locator('#powens-connexion option')).toContainText(['erreur: Token invalide (401)']);
  });

  test('EC-P4 : serveur Powens 429 (rate limit) à la récupération du relevé', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens 429', '666666666');
    await configurerPowens(page);
    await page.evaluate(() => { window.__powensMock.mode = '429'; });
    await page.locator('#powens-connexion').selectOption('555').catch(() => {});
    await page.locator('#powens-mois').selectOption('2');
    await page.locator('#powens-annee').fill('2026');
    await page.locator('#btn-powens-releve').click();
    await expect(page.locator('#powens-msg')).toContainText('Erreur Powens');
    await expect(page.locator('#powens-msg')).toContainText('429');
  });

  test('EC-P5 : serveur Powens 500 à l\'authentification — message d\'erreur clair', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens 500', '777777777');
    await page.evaluate(() => { window.__powensMock.mode = '500auth'; });
    await allerVueBanque(page);
    await page.locator('#powens-domain').fill('testsandbox');
    await page.locator('#powens-client-id').fill('cid');
    await page.locator('#powens-client-secret').fill('sec');
    await page.locator('#btn-powens-save').click();
    await expect(page.locator('#powens-msg')).toContainText('Erreur auth Powens');
    await expect(page.locator('#powens-msg')).toContainText('500');
  });

  test('EC-P6 : réseau coupé (fetch en échec) — erreur affichée, pas de crash', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens HS', '888888888');
    await page.evaluate(() => { window.__powensMock.mode = 'network'; });
    await allerVueBanque(page);
    await page.locator('#powens-domain').fill('testsandbox');
    await page.locator('#powens-client-id').fill('cid');
    await page.locator('#powens-client-secret').fill('sec');
    await page.locator('#btn-powens-save').click();
    await expect(page.locator('#powens-msg')).toContainText('Erreur auth Powens');
    await expect(page.locator('#powens-msg')).toContainText('Failed to fetch');
  });

  test('EC-P7 : connexion webauthRequired — bouton Réparer, Webview en flow=reconnect', async ({ page }) => {
    await login(page);
    await creerEtBasculerSurClient(page, 'Client Powens SCA', '999999999');
    await configurerPowens(page);
    await page.evaluate(() => { window.__powensMock.mode = 'webauth'; });
    await allerVueBanque(page);
    await expect(page.locator('#powens-connexion')).toContainText('webauthRequired');
    const btnReparer = page.locator('.btn-powens-reparer');
    await expect(btnReparer).toHaveCount(1);
    await btnReparer.click();
    await expect(page.locator('#powens-webview-overlay')).toBeVisible();
    const src = await page.locator('#powens-webview').getAttribute('src');
    expect(src).toContain('/fr/reconnect?');
    expect(src).toContain('connection_id=555');
    expect(src).toContain('code=tmpcode');
    await page.locator('#btn-powens-webview-close').click();
    await expect(page.locator('#powens-webview-overlay')).toBeHidden();
  });
});
