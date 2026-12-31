// EF couverts : EF-11 (rôles utilisateurs et droits d'accès)
// Démo statique : plus de mot de passe, identification par certificat ou clé
// de sécurité — la démo ne valide donc plus que l'email.
import { test, expect } from '@playwright/test';

test('connexion réussie affiche le message de bienvenue', async ({ page }) => {
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('jui@example.com');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  // L'assertion reste DÉTERMINISTE : c'est elle qui valide le test,
  // pas l'opinion de l'IA (évite les faux positifs).
  await expect(page.getByRole('status')).toHaveText('Connexion réussie');
});

test('email invalide affiche une erreur', async ({ page }) => {
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('pas-un-email');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('status')).toContainText('Email invalide');
});
