import { expect, type Page } from '@playwright/test';

// Tokens fixes seedés par scripts/serve-e2e.py (harnais de test).
export const TOK_CABINET = 'tok-cab-e2e';
export const TOK_CLIENT = 'tok-cl-e2e';

// Connexion/inscription via l'UI + saisie unique des tokens si le formulaire apparaît.
export async function loginOrRegister(page: Page, email: string, password: string, register = true) {
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  await page.locator(register ? '#btn-register' : '#btn-login').click();
  const tokenForm = page.locator('#token-form');
  if (await tokenForm.isVisible().catch(() => false)) {
    await page.locator('#token-cabinet').fill(TOK_CABINET);
    await page.locator('#token-client').fill(TOK_CLIENT);
    await page.locator('#btn-token-save').click();
  }
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé
}

export function dataHeaders(tokenClient = TOK_CLIENT, tokenCabinet = TOK_CABINET) {
  return { 'X-Flow-Api-Key': tokenClient, 'X-Flow-Cabinet-Token': tokenCabinet };
}
