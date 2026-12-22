import { Page } from '@playwright/test';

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
