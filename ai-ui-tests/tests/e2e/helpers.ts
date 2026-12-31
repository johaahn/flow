import { Page, expect } from '@playwright/test';

// Connexion E2E SANS mot de passe : le serveur de test délivre un certificat
// (endpoint /api/test/cert-login, TESTING=1), le navigateur l'importe dans
// IndexedDB puis fait le vrai login challenge-response. Le déverrouillage du
// coffre est ensuite automatique (unwrap du user_blob via le certificat).
export async function loginAs(page: Page, email: string) {
  acceptDialogs(page);
  await page.goto('/login');
  const cred = await page.evaluate(async (username: string) => {
    const r = await fetch('/api/test/cert-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    });
    return r.json();
  }, email);
  if (!cred.ok) throw new Error(`test/cert-login: ${cred.error}`);
  const res = await page.evaluate(async (c: any) => {
    const pkcs8 = Uint8Array.from(atob(c.pkcs8_b64), (ch) => ch.charCodeAt(0)).buffer;
    const privKey = await crypto.subtle.importKey(
      'pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['unwrapKey', 'decrypt'],
    );
    const pki = await import('/static/js/pki-client.js');
    await pki.saveCertIdentity(c.username, c.serial, c.spki_b64, privKey);
    return pki.certLogin(c.username, c.serial);
  }, cred);
  if (!res.ok) throw new Error(`cert-login: ${res.error}`);
  await page.goto('/');
  await expect(page.locator('#ecritures-table')).toBeVisible({ timeout: 30000 });
  // attendre que le coffre soit réellement déverrouillé (unwrap du blob terminé)
  await page.waitForFunction(async () => {
    const sk = await import('/static/js/session-key.js');
    return sk.isUnlocked();
  }, null, { timeout: 30000 });
  await page.waitForTimeout(500); // init() terminé
}

// Conservé pour compatibilité : plus d'écran de déverrouillage par mot de passe.
export async function unlockIfNeeded(_page: Page, _password: string) {}

// Clic sur un onglet principal. Depuis la navigation regroupée, la plupart des
// onglets vivent dans le menu « ☰ Plus » (.tab-dropdown-menu) fermé
// (opacity:0 / pointer-events:none) : un clic direct est intercepté par le
// panel. On ouvre donc d'abord le menu quand l'onglet est dans le dropdown.
export async function clickTab(page: Page, id: string) {
  const inDropdown = await page.evaluate((tid) => {
    const el = document.getElementById(tid);
    return !!(el && el.closest('.tab-dropdown-menu'));
  }, id);
  if (inDropdown) {
    await page.evaluate(() => (document.getElementById('tab-plus') as HTMLElement).click());
  }
  await page.locator(`#${id}`).click();
}

// Déconnexion déterministe : POST /logout (vide la session côté serveur), puis
// clearCookies + rechargement de /login. Un simple clearCookies peut être défait
// par une réponse de synchro en vol qui re-pose le cookie de session (session
// permanente rafraîchie à chaque requête) -> GET /login répondrait 302.
export async function logout(page: Page) {
  // Une réponse de synchro en vol peut re-poser le cookie de session après le
  // clearCookies (session permanente rafraîchie à chaque requête) : on boucle
  // jusqu'à obtenir réellement la page de login.
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => fetch('/logout', { method: 'POST' }));
    await page.context().clearCookies();
    await page.goto('/login');
    try {
      await expect(page.locator('#username')).toBeVisible({ timeout: 5000 });
      return;
    } catch { /* re-essaie */ }
  }
  throw new Error('logout: page de login introuvable après 4 tentatives');
}

// Accepte les boîtes de dialogue ; insensible à un dialog tardif (arrivant
// après la fin du test, d.accept() rejette alors avec « Test ended »).
export function acceptDialogs(page: Page) {
  page.on('dialog', (d) => { d.accept().catch(() => {}); });
}

// Déclenche la synchro (bouton + appel direct syncNow) jusqu'à ce que la file
// soit vide (badge « 0 opération »).
export async function syncUntilDone(page: Page, tabId = 'tab-changes') {
  await clickTab(page, tabId);
  for (let i = 0; i < 20; i++) {
    await page.locator('#btn-sync').click();
    await page.waitForTimeout(2000);
    if ((await page.locator('#sync-status').textContent()).includes('0 opération')) return;
  }
  await expect(page.locator('#sync-status')).toContainText('0 opération');
}
