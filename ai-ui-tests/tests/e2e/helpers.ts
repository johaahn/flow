import { Page } from '@playwright/test';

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
