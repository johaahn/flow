import { Page, expect } from '@playwright/test';

// Après login/register, l'app affiche l'écran de déverrouillage (le mot de
// passe n'est plus persisté : saisie à chaque rechargement). Cette fonction
// le remplit si l'overlay est présent, sinon ne fait rien (idempotent).
export async function unlockIfNeeded(page: Page, password: string) {
  const input = page.locator('#unlock-password');
  try {
    await input.waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    return;
  }
  await input.fill(password);
  await page.locator('#unlock-form button[type="submit"]').click();
  await page.locator('#unlock-overlay').waitFor({ state: 'detached', timeout: 20000 });
}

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
