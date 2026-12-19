// Test « agentique » : exécuté avec un agent de code (Claude Code, Cursor…)
// EF couverts : EF-23 (contrôle MCP de l'app par LLM externe)
// connecté au serveur MCP Playwright (voir mcp/playwright-mcp.json).
//
// Consigne à donner à l'agent en langage naturel :
// « Ouvre http://localhost:5173, remplis le formulaire de connexion avec
//  jui@example.com / supersecret, clique sur « Se connecter », puis dis-moi
//  ce qui s'affiche dans le statut. »
//
// L'agent enchaîne browser_navigate → browser_snapshot (il « voit » les champs)
// → browser_type / browser_click → browser_snapshot pour lire le résultat.
// Pour en faire un test rejouable, demande-lui ensuite de générer un spec
// Playwright déterministe à partir de son exploration
// (pattern « l'agent explore, le script vérifie »).
//
// L'assertion finale de ce fichier reste déterministe.

import { test, expect } from '@playwright/test';

test('parcours agentique : connexion puis lecture du statut', async ({ page }) => {
  // Ce spec est le résultat « rejouable » généré par l'agent après exploration.
  // Il rejoue le parcours que l'agent a découvert via le snapshot d'accessibilité.
  await page.goto('/demo/');
  await page.getByLabel('Email').fill('jui@example.com');
  await page.getByLabel('Mot de passe').fill('supersecret');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('status')).toHaveText('Connexion réussie');
});
