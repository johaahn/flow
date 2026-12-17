// USER STORY (EF-48 multi-cabinets) :
// « En tant qu'utilisateur d'un cabinet, je crée des clients, je bascule de
// l'un à l'autre dans l'en-tête sans me réauthentifier, et un autre cabinet
// ne voit jamais mes clients. »
//
// Le serveur e2e amorce un compte administrateur (admin@example.com, voir
// scripts/serve-e2e.py) : seul un administrateur/expert peut créer des clients.

import { test, expect } from '@playwright/test';

const ADMIN = 'admin@example.com';
const PASSWORD = 'admin-password-1';
const AUTRE_CABINET = 'autre-cabinet@example.com';

async function login(page, email: string, password: string) {
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#btn-login').click();
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé
}

async function creerClient(page, societe: string, siren: string) {
  await page.locator('#tab-clients').click();
  await page.locator('#new-client-societe').fill(societe);
  await page.locator('#new-client-siren').fill(siren);
  await page.locator('#btn-client-create').click();
  // le sélecteur d'en-tête est rafraîchi avec le nouveau client (correspondance exacte)
  await expect(page.locator(`#client-select option:text-is("${societe}")`)).toHaveCount(1);
}

async function basculerSurClient(page, societe: string) {
  // sélection par value (id du client) : évite toute confusion de labels proches
  const value = await page.locator(`#client-select option:text-is("${societe}")`).getAttribute('value');
  await page.locator('#client-select').selectOption(value);
}

test.describe('EF-48 — cabinets, clients et bascule', () => {
  test('EC-37 : création de client via l\'UI et présence dans le sélecteur', async ({ page }) => {
    await login(page, ADMIN, PASSWORD);

    await creerClient(page, 'Client Alpha', '111111111');
    await creerClient(page, 'Client Beta', '222222222');

    await expect(page.locator('#client-select')).toContainText('Client Alpha');
    await expect(page.locator('#client-select')).toContainText('Client Beta');
  });

  test('EC-38 : bascule de client A -> B -> A sans perte', async ({ page }) => {
    await login(page, ADMIN, PASSWORD);
    await creerClient(page, 'Client A', '333333333');
    await creerClient(page, 'Client B', '444444444');

    // Given : une écriture saisie et synchronisée sur le client A
    await basculerSurClient(page, 'Client A');
    await page.locator('#tab-ecritures').click();
    await page.locator('#f-journal').fill('VTE');
    await page.locator('#f-compte').fill('707000');
    await page.locator('#f-libelle').fill('Vente client A');
    await page.locator('#f-debit').fill('250');
    await page.locator('#btn-submit-ecriture').click();
    await page.locator('#tab-changes').click();
    await page.locator('#btn-sync').click();
    await expect(page.locator('#sync-status')).toContainText('0 opération');

    // When : je bascule sur le client B (jamais synchronisé -> base vide)
    await basculerSurClient(page, 'Client B');
    await page.locator('#tab-ecritures').click();
    await expect(page.locator('#ecritures-table')).not.toContainText('Vente client A');

    // Then : retour sur le client A -> l'écriture réapparaît
    await basculerSurClient(page, 'Client A');
    await expect(page.locator('#ecritures-table')).toContainText('Vente client A');
  });

  test('EC-39 : un autre cabinet ne voit pas les clients du premier', async ({ page }) => {
    // un nouvel inscrit fonde son propre cabinet (rôle comptable)
    await page.goto('/login');
    await page.locator('#username').fill(AUTRE_CABINET);
    await page.locator('#password').fill('mot-de-passe-autre-1');
    await page.locator('#btn-register').click();
    await expect(page.locator('#ecritures-table')).toBeVisible();
    await page.waitForTimeout(500);

    // le sélecteur est vide : aucun client d'un autre cabinet n'est visible
    await expect(page.locator('#client-select option')).toHaveCount(0);
    const res = await page.evaluate(async () => (await fetch('/api/me/clients')).json());
    expect(res.clients).toEqual([]);
  });
});
