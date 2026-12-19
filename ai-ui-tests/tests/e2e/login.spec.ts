// EF couverts : EF-11 (rôles utilisateurs et droits d'accès)
import { test, expect } from '@playwright/test';

test('connexion réussie affiche le message de bienvenue', async ({ page }) => {
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('jui@example.com');
  await page.getByLabel('Mot de passe').fill('supersecret');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  // L'assertion reste DÉTERMINISTE : c'est elle qui valide le test,
  // pas l'opinion de l'IA (évite les faux positifs).
  await expect(page.getByRole('status')).toHaveText('Connexion réussie');
});

test('mot de passe trop court affiche une erreur', async ({ page }) => {
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('jui@example.com');
  await page.getByLabel('Mot de passe').fill('court');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('status')).toContainText('trop court');
});

test('email invalide affiche une erreur', async ({ page }) => {
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('pas-un-email');
  await page.getByLabel('Mot de passe').fill('supersecret');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('status')).toContainText('Email invalide');
});
