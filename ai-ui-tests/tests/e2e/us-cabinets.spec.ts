// USER STORY (hiérarchie cabinets/clients + EF-26) — chaîne complète en e2e contre
// le vrai serveur Flask (projet « flask », seedé par scripts/serve-e2e.py :
// cabinet #1 token_cabinet='tok-cab-e2e', client #1 token_client='tok-cl-e2e') :
// 1. authentification (mauvais mot de passe, mot de passe, token = mot de passe)
// 2. création d'utilisateur par l'admin + limites selon le rôle (comptable 403)
// 3. création de client (API scopé cabinet) + modification des paramètres
// 4. accès à la compta du client via la paire de tokens (sync push/pull)
// 5. renouvellement des tokens (client + user) -> anciens révoqués (401)
// 6. effacement d'utilisateur -> login refusé
// 7. 401 serveur -> retour automatique à la page d'authentification
// 8. déconnexion manuelle -> tokens effacés -> page login

import { test, expect, type Page, type Browser } from '@playwright/test';
import { loginOrRegister, dataHeaders, TOK_CABINET } from './helpers';

const BASE = 'http://127.0.0.1:5001';
const ADMIN = 'admin@e2e.co';
const ADMIN_PWD = 'admin-e2e-pwd-123';
const COMPTA = 'compta-e2e@example.com';
const COMPTA_PWD = 'mot-de-passe-compta-123';

// Appel API avec cookie de session de la page (admin connecté via l'UI).
async function api(page: Page, method: 'GET' | 'POST', path: string, opts: any = {}) {
  const fn = method === 'GET' ? 'get' : 'post';
  const res = await page.request[fn](`${BASE}${path}`, opts);
  const body = await res.json().catch(() => null);
  return { status: res.status(), json: body };
}

// Appel API avec headers de token SANS aucun cookie de session (contexte neuf à chaque fois).
async function raw(browser: Browser, method: 'GET' | 'POST', path: string, opts: any = {}) {
  const ctx = await browser.newContext();
  try {
    const fn = method === 'GET' ? 'get' : 'post';
    const res = await ctx.request[fn](`${BASE}${path}`, opts);
    const body = await res.json().catch(() => null);
    return { status: res.status(), json: body };
  } finally {
    await ctx.close();
  }
}

test('chaîne complète : auth, users, clients, tokens, accès compta, limites', async ({ page, browser }) => {
  // --- 1. Authentification ---
  // mauvais mot de passe : on reste sur /login avec une erreur
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN);
  await page.locator('#password').fill('mauvais-mot-de-passe-000');
  await page.locator('#btn-login').click();
  await expect(page.locator('#message')).toContainText('invalides');
  await expect(page).toHaveURL(/\/login/);

  // inscription admin (1er user = administrateur) + saisie unique des tokens
  await loginOrRegister(page, ADMIN, ADMIN_PWD, false);
  await expect(page).toHaveURL(/\/$/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('flow.tokens') || 'null'));
  expect(stored).toMatchObject({ token_cabinet: TOK_CABINET, token_client: 'tok-cl-e2e', token_user: ADMIN_PWD });

  // login par mot de passe / par token (contexte API séparé, sans cookie)
  expect((await raw(browser, 'POST', '/login', { data: { username: ADMIN, password: ADMIN_PWD } })).status).toBe(200);
  expect((await raw(browser, 'POST', '/login', { data: { username: ADMIN, password: 'mauvais' } })).status).toBe(401);

  // --- 2. Création d'utilisateur par l'admin (session UI) ---
  const rCreate = await api(page, 'POST', '/api/users', {
    data: { username: COMPTA, password: COMPTA_PWD, role: 'comptable' },
  });
  expect(rCreate.status).toBe(200);
  const userToken = rCreate.json.token;
  expect(userToken).toBeTruthy();
  // le token utilisateur sert de mot de passe au login
  expect((await raw(browser, 'POST', '/login', { data: { username: COMPTA, token: userToken } })).status).toBe(200);

  // --- 3. Limites selon le rôle : le comptable n'a pas accès à l'annuaire ---
  const H = { 'X-Flow-User-Token': userToken };
  expect((await raw(browser, 'GET', '/api/me', { headers: H })).status).toBe(200);
  expect((await raw(browser, 'GET', '/api/users', { headers: H })).status).toBe(403);
  expect((await raw(browser, 'GET', '/api/clients', { headers: H })).status).toBe(403);
  // le token utilisateur ne donne pas accès aux données compta
  expect((await raw(browser, 'GET', '/api/db', { headers: H })).status).toBe(401);

  // --- 4. Création de client (API scopé cabinet, session admin) + modification ---
  const rClient = await api(page, 'POST', '/api/cabinets/1/clients', {
    data: { societe: 'Client E2E SARL', siren: '999888777', type_societe: 'SAS_IS' },
  });
  expect(rClient.status).toBe(200);
  const cbody = rClient.json;
  const clientId = cbody.client_id;
  const clientToken = cbody.token_client;
  expect(clientToken).toBeTruthy();

  const rUpd = await api(page, 'POST', `/api/clients/${clientId}/update`, {
    data: { societe: 'Client E2E SAS', siren: '999888777' },
  });
  expect(rUpd.status).toBe(200);
  const rList = await api(page, 'GET', '/api/clients');
  const mine = rList.json.clients.find((c: any) => c.id === clientId);
  expect(mine.societe).toBe('Client E2E SAS');
  expect(mine.db).toBeTruthy();

  // --- 5. Accès à la compta du client via la paire de tokens ---
  const DH = dataHeaders(clientToken, TOK_CABINET);
  const rSync = await raw(browser, 'POST', '/api/sync', { headers: DH, data: { blob: 'BLOB-E2E🔒', head: 'h1', schema_version: 1 } });
  expect(rSync.status).toBe(200);
  const rPull = await raw(browser, 'GET', '/api/sync/pull', { headers: DH });
  expect(rPull.json.blob).toBe('BLOB-E2E🔒');
  // mauvaise paire (mauvais token_cabinet) -> 401
  const bad = { 'X-Flow-Api-Key': clientToken, 'X-Flow-Cabinet-Token': 'mauvais' };
  expect((await raw(browser, 'GET', '/api/db', { headers: bad })).status).toBe(401);

  // --- 6. Renouvellement du token client : l'ancien est révoqué ---
  const rRe = await api(page, 'POST', `/api/clients/${clientId}/token/regenerate`);
  expect(rRe.status).toBe(200);
  const newClientToken = rRe.json.token_client;
  expect(newClientToken).not.toBe(clientToken);
  expect((await raw(browser, 'GET', '/api/db', { headers: DH })).status).toBe(401);
  expect((await raw(browser, 'GET', '/api/db', { headers: dataHeaders(newClientToken, TOK_CABINET) })).status).toBe(200);

  // --- 7. Renouvellement du token user : l'ancien est révoqué ---
  const rRu = await api(page, 'POST', `/api/users/${encodeURIComponent(COMPTA)}/token/regenerate`);
  expect(rRu.status).toBe(200);
  const newUserToken = rRu.json.token;
  expect((await raw(browser, 'GET', '/api/me', { headers: H })).status).toBe(401);
  expect((await raw(browser, 'GET', '/api/me', { headers: { 'X-Flow-User-Token': newUserToken } })).status).toBe(200);

  // --- 8. Effacement de l'utilisateur : login refusé ensuite ---
  const rDel = await api(page, 'POST', `/api/users/${encodeURIComponent(COMPTA)}/delete`);
  expect(rDel.status).toBe(200);
  expect((await raw(browser, 'POST', '/login', { data: { username: COMPTA, token: newUserToken } })).status).toBe(401);

  // --- 9. 401 serveur -> retour automatique à la page d'authentification ---
  await page.evaluate(() => {
    localStorage.setItem('flow.tokens', JSON.stringify({ token_user: 'mort', token_cabinet: 'x', token_client: 'y' }));
  });
  // session toujours valide, mais paire de tokens morte : après déverrouillage,
  // loadFromServer() appelle /api/db -> 401 -> apiFetch efface les tokens et renvoie à /login
  await page.goto('/');
  await page.locator('#unlock-password').fill(ADMIN_PWD);
  await page.locator('#unlock-form button[type="submit"]').click();
  await page.waitForURL(/\/login/, { timeout: 10_000 });
  expect(await page.evaluate(() => localStorage.getItem('flow.tokens'))).toBeNull();

  // --- 10. Déconnexion manuelle : tokens effacés, retour à /login ---
  await loginOrRegister(page, ADMIN, ADMIN_PWD, false);
  await page.locator('#btn-logout').click();
  await page.waitForURL(/\/login/, { timeout: 10_000 });
  expect(await page.evaluate(() => localStorage.getItem('flow.tokens'))).toBeNull();
});
