// USER STORIES (EF-66 protection serveur du rôle « client ») :
// « En tant qu'utilisateur client, je n'accède ni aux écritures, ni aux autres
//  clients du cabinet, ni aux vues/fonctions comptable ou expert-comptable — le
//  serveur refuse (403), pas seulement l'IHM qui masque. »
// EF couverts : EF-66 (V-SEC-1..3) — matrice : docs/tracabilite-ef-e2e.md
// (les équivalents pytest sont dans tests/test_ef66_securite_client.py)

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'admin-password-1';
const CLIENT_PASSWORD = 'mot-de-passe-sec-123';
let seq = 0;

async function setupCabinetEtClient(page: Page) {
  seq += 1;
  const email = `sec-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  const r = await page.evaluate(async (u) => {
    const mk = async (societe: string) => {
      const r = await fetch('/api/clients', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ societe }),
      });
      return r.json();
    };
    const a = await mk(`Dossier A ${u}`);
    const b = await mk(`Dossier B ${u}`);
    const ru = await fetch('/api/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u, password: 'mot-de-passe-sec-123', role: 'client', client_id: a.id }),
    });
    return { a: a.id, b: b.id, user: await ru.json() };
  }, email);
  expect(r.user.ok).toBe(true);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(CLIENT_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, CLIENT_PASSWORD);
  await expect(page.locator('#tab-dashboard')).toBeVisible();
  return r;
}

// V-SEC-1 : le client A ne peut pas lire/écrire le dossier B (403 serveur).
test('US-CLIENT-SEC-1 : accès API à un autre client du cabinet -> 403 (EF-66)', async ({ page }) => {
  const { a, b } = await setupCabinetEtClient(page);
  const res = await page.evaluate(async ({ a, b }) => {
    const get = async (path: string) => (await fetch(path)).status;
    const post = async (path: string) => (await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: b, schema_version: 1, blob: 'AAAA', head: 'h' }),
    })).status;
    return {
      ownPull: await get(`/api/sync/pull?client=${a}`),
      otherPull: await get(`/api/sync/pull?client=${b}`),
      otherDb: await get(`/api/db?client=${b}`),
      otherHistory: await get(`/api/history?client=${b}`),
      otherSync: await post('/api/sync'),
    };
  }, { a, b });
  expect(res.ownPull).toBe(200);
  expect(res.otherPull).toBe(403);
  expect(res.otherDb).toBe(403);
  expect(res.otherHistory).toBe(403);
  expect(res.otherSync).toBe(403);
});

// V-SEC-2 : routes compta/EDI/admin interdites au rôle client (403).
test('US-CLIENT-SEC-2 : routes users/clients/cerfa interdites au rôle client -> 403 (EF-66)', async ({ page }) => {
  await setupCabinetEtClient(page);
  const codes = await page.evaluate(async () => {
    const get = async (p: string) => (await fetch(p)).status;
    const post = async (p: string) => (await fetch(p, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })).status;
    return {
      users: await get('/api/users'),
      clients: await get('/api/clients'),
      cerfa: await post('/api/cerfa/2065/transmettre'),
      teledec: await post('/api/teledec/token'),
      transmissions: await get('/api/cerfa/transmissions'),
    };
  });
  expect(codes.users).toBe(403);
  expect(codes.clients).toBe(403);
  expect(codes.cerfa).toBe(403);
  expect(codes.teledec).toBe(403);
  expect(codes.transmissions).toBe(403);
});

// V-SEC-3 : /api/me/clients ne liste que le propre dossier du client.
test('US-CLIENT-SEC-3 : me/clients filtré sur le propre dossier (EF-66)', async ({ page }) => {
  const { a } = await setupCabinetEtClient(page);
  const ids = await page.evaluate(async () => {
    const r = await fetch('/api/me/clients');
    return (await r.json()).clients.map((c: any) => c.id);
  });
  expect(ids).toEqual([a]);
});
