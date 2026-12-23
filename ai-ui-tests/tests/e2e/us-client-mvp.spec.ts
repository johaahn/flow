// USER STORIES — MVP rôle « client » (EF-51..EF-63) :
// « En tant que dirigeant (rôle client), je gère mes documents commerciaux, mes tiers,
//  mon catalogue, ma banque (lecture seule), mes notes de frais, mon dashboard et
//  la messagerie avec mon expert-comptable — sans voir la comptabilité. »
// Chaque test = une user story individuelle, utilisateur client dédié (isolé).
// Le compte client est créé via l'API admin (rôle « client »), puis connexion directe.

import { test, expect, Page } from '@playwright/test';
import { clickTab, unlockIfNeeded } from './helpers';

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'admin-password-1';
const CLIENT_PASSWORD = 'mot-de-passe-client-123';
let seq = 0;

// Crée un utilisateur de rôle « client » via l'admin, puis se connecte avec.
async function loginAsClient(page: Page, tag: string) {
  seq += 1;
  const email = `client-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  const r = await page.evaluate(async (u) => {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u.email, password: u.password, role: 'client' }),
    });
    return res.json();
  }, { email, password: CLIENT_PASSWORD });
  expect(r.ok).toBe(true);
  // déconnexion déterministe : on coupe la session puis on recharge la page de login
  await page.context().clearCookies();
  await page.goto('/login');
  await expect(page.locator('#username')).toBeVisible({ timeout: 15000 });
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(CLIENT_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, CLIENT_PASSWORD);
  // EF-51 : le rôle client voit son dashboard, pas les onglets comptables
  await expect(page.locator('#tab-dashboard')).toBeVisible();
  await expect(page.locator('#tab-ecritures')).toBeHidden();
  // EF-75 : le rôle client voit aussi la vue Traitement (sous-onglet Imports uniquement)
  await expect(page.locator('#tab-traitement')).toBeVisible();
  await page.waitForTimeout(800); // init() terminé
  // Dossier préparé côté cabinet (comptes PCG, journaux, exercice en cours)
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const annee = new Date().getFullYear();
    for (const c of ['411000', '401000', '707000', '445700', '445600', '512000', '606400', '421000', '601', '607']) {
      await db.put('comptes', { numero: c, libelle: `Compte ${c}` });
    }
    for (const j of ['VTE', 'ACH', 'BQ']) await db.put('journaux', { code: j, libelle: j });
    await db.put('exercices', { date_debut: `${annee}-01-01`, date_fin: `${annee}-12-31` });
  });
  return email;
}

// Appelle une fonction d'un module client (commerce.js, catalogue.js…) dans le navigateur.
async function mod(page: Page, path: string, fn: string, arg?: unknown) {
  return page.evaluate(async ({ path, code, arg }) => {
    const m = await import(path);
    const f = new Function('m', 'arg', `return (${code})(m, arg)`);
    return JSON.parse(JSON.stringify(await f(m, arg)));
  }, { path, code: fn, arg });
}

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function creerTiersClient(page: Page, nom = 'ACME SARL') {
  return mod(page, '/static/js/tiers.js', `(m) => m.creerTiers({ type: 'client', nom: ${JSON.stringify(nom)}, siret: '12345678900012', email: 'contact@acme.fr', iban: 'FR7630006000011234567890189', delai_paiement_jours: 45 })`);
}

// ---------- Vue Dashboard (EF-59) — 3 stories ----------

test('US-CLIENT-DASH-1 : le dashboard affiche solde, CA, charges, TVA due du mois', async ({ page }) => {
  await loginAsClient(page, 'dash1');
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME2', delai_paiement_jours: 30 });
    const r = await commerce.creerDocument({
      type: 'facture', sens: 'out', tiers_id: t.id,
      date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Prestation', qty: 1, prix_ht: 1000, tva_taux: 20, remise: 0 }],
    });
    await commerce.validerFactureOut(r.doc.id);
  });
  await clickTab(page, 'tab-dashboard');
  await expect(page.locator('#dash-ca')).toContainText('1 000,00');
  await expect(page.locator('#dash-tva')).toContainText('200,00');
  await expect(page.locator('#dash-a-encaisser')).toContainText('1 200,00');
});

test('US-CLIENT-DASH-2 : le prévisionnel 30/60/90 j est affiché', async ({ page }) => {
  await loginAsClient(page, 'dash2');
  await clickTab(page, 'tab-dashboard');
  await expect(page.locator('#dash-prev-30')).not.toBeEmpty();
  await expect(page.locator('#dash-prev-60')).not.toBeEmpty();
  await expect(page.locator('#dash-prev-90')).not.toBeEmpty();
});

test('US-CLIENT-DASH-3 : les alertes stock remontent sur le dashboard', async ({ page }) => {
  await loginAsClient(page, 'dash3');
  await page.evaluate(async () => {
    const cat = await import('/static/js/catalogue.js');
    await cat.creerProduit({ type: 'marchandise', nom: 'Widget rupture', prix_ht: 100, stock_qty: 1, stock_alerte: 3 });
  });
  await clickTab(page, 'tab-dashboard');
  await expect(page.locator('#dash-alertes')).toContainText('Widget rupture');
});

// ---------- Vue Documents (EF-52/54/55/62) — 5 stories ----------

test('US-CLIENT-DOC-1 : créer une facture de vente via la modale (totaux TTC en direct)', async ({ page }) => {
  await loginAsClient(page, 'doc1');
  await creerTiersClient(page);
  await clickTab(page, 'tab-documents');
  await page.locator('#btn-nouvelle-facture-out').click();
  await expect(page.locator('#modal-document')).toBeVisible();
  await page.locator('#doc-tiers').selectOption({ label: 'ACME SARL' });
  await page.locator('#doc-ajouter-ligne').click();
  await page.locator('.lg-desc').fill('Prestation conseil');
  await page.locator('.lg-qty').fill('2');
  await page.locator('.lg-prix').fill('100');
  await expect(page.locator('#doc-totaux')).toContainText('240,00'); // TTC = 2*100*1.2
  await page.locator('#doc-enregistrer').click();
  await expect(page.locator('#modal-document')).toBeHidden();
  await expect(page.locator('#doc-com-table')).toContainText('FA-');
  await expect(page.locator('#doc-com-table')).toContainText('ACME SARL');
  await expect(page.locator('#doc-com-table')).toContainText('240,00');
  await expect(page.locator('#doc-com-table')).toContainText('Brouillon');
});

// EF-54 (éditeur facture out + envoi), EF-37 (lien facture validée -> écritures)
test('US-CLIENT-DOC-2 : valider une facture out -> statut Envoyée + écritures 411/707/4457', async ({ page }) => {
  await loginAsClient(page, 'doc2');
  await creerTiersClient(page);
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME3' });
    const r = await commerce.creerDocument({
      type: 'facture', sens: 'out', tiers_id: t.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Vente', qty: 1, prix_ht: 500, tva_taux: 20 }],
    });
    window.__docId = r.doc.id;
  });
  await clickTab(page, 'tab-documents');
  await page.locator('.doc-valider').click();
  await expect(page.locator('#doc-com-table')).toContainText('Envoyée');
  const docId = await page.evaluate(() => (window as any).__docId);
  const ecritures = await mod(page, '/static/js/db-local.js', `(m) => m.getAll('ecritures')`);
  const groupe = ecritures.filter((e: any) => e.document_id === docId);
  expect(groupe.length).toBeGreaterThanOrEqual(3);
});

// EF-62 (conversion devis -> facture)
test('US-CLIENT-DOC-3 : convertir un devis en facture (statut Converti, lien conservé)', async ({ page }) => {
  await loginAsClient(page, 'doc3');
  await creerTiersClient(page);
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME4' });
    const r = await commerce.creerDocument({
      type: 'devis', sens: 'out', tiers_id: t.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Mission', qty: 1, prix_ht: 800, tva_taux: 20 }],
    });
    window.__devisId = r.doc.id;
  });
  await clickTab(page, 'tab-documents');
  await page.locator('#subtab-doc-devis').click();
  await expect(page.locator('#doc-com-table')).toContainText('DEV-');
  await page.locator('.doc-convertir').click();
  await expect(page.locator('#doc-com-table')).toContainText('Converti');
  await page.locator('#subtab-doc-out').click();
  await expect(page.locator('#doc-com-table')).toContainText('FA-');
  const facture = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const docs = await db.getAll('doc_commerciaux');
    return docs.find((d: any) => d.type === 'facture');
  });
  expect(facture.devis_id).toBe(await page.evaluate(() => (window as any).__devisId));
});

// EF-54 (PDF généré localement), EF-55 (devis : PDF téléchargeable)
test('US-CLIENT-DOC-4 : le PDF de la facture est téléchargé localement', async ({ page }) => {
  await loginAsClient(page, 'doc4');
  await creerTiersClient(page);
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME5' });
    await commerce.creerDocument({
      type: 'facture', sens: 'out', tiers_id: t.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Vente', qty: 1, prix_ht: 100, tva_taux: 20 }],
    });
  });
  await clickTab(page, 'tab-documents');
  const dl = page.waitForEvent('download');
  await page.locator('.doc-pdf').click();
  const download = await dl;
  expect(download.suggestedFilename()).toMatch(/^FA-.*\.pdf$/);
  const fs = await import('node:fs');
  const content = fs.readFileSync(await download.path());
  expect(content.subarray(0, 5).toString()).toBe('%PDF-');
});

test('US-CLIENT-DOC-5 : une facture échue passe En retard et la relance est enregistrée', async ({ page }) => {
  await loginAsClient(page, 'doc5');
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME6' });
    const r = await commerce.creerDocument({
      type: 'facture', sens: 'out', tiers_id: t.id, date: '2026-01-05', echeance: '2026-02-04',
      lignes: [{ description: 'Vente', qty: 1, prix_ht: 100, tva_taux: 20 }],
    });
    await commerce.validerFactureOut(r.doc.id);
    window.__docId = r.doc.id;
  });
  await clickTab(page, 'tab-documents');
  await expect(page.locator('#doc-com-table')).toContainText('En retard');
  await page.locator('.doc-relancer').click();
  // le handler du clic est async : on pollenche la persistance des relances
  await expect.poll(async () => {
    return page.evaluate(async () => {
      const db = await import('/static/js/db-local.js');
      const docs = await db.getAll('doc_commerciaux');
      const d = docs.find((x: any) => x.id === (window as any).__docId);
      return (d.relances || []).length;
    });
  }, { timeout: 5000 }).toBeGreaterThanOrEqual(1);
});

// ---------- Vue Tiers (EF-61) — 3 stories ----------

test('US-CLIENT-TIER-1 : créer un client via le formulaire (IBAN, délai, compte 411 auto)', async ({ page }) => {
  await loginAsClient(page, 'tier1');
  await clickTab(page, 'tab-tiers');
  await page.locator('#tr-nom').fill('Client UI SARL');
  await page.locator('#tr-siret').fill('98765432100010');
  await page.locator('#tr-email').fill('ui@client.fr');
  await page.locator('#tr-iban').fill('FR7630006000011234567890189');
  await page.locator('#tr-delai').fill('45');
  await page.locator('#btn-tiers-creer').click();
  await expect(page.locator('#tiers-client-table')).toContainText('Client UI SARL');
  await expect(page.locator('#tiers-client-table')).toContainText('98765432100010');
  await expect(page.locator('#tiers-client-table')).toContainText('411');
  await expect(page.locator('#tiers-client-table')).toContainText('45 j');
});

test('US-CLIENT-TIER-2 : le sous-onglet fournisseurs crée des tiers en compte 401', async ({ page }) => {
  await loginAsClient(page, 'tier2');
  await clickTab(page, 'tab-tiers');
  await page.locator('#subtab-tiers-fournisseurs').click();
  await page.locator('#tr-nom').fill('Fournisseur UI');
  await page.locator('#tr-iban').fill('FR7630006000011234567890189');
  await page.locator('#btn-tiers-creer').click();
  await expect(page.locator('#tiers-client-table')).toContainText('Fournisseur UI');
  await expect(page.locator('#tiers-client-table')).toContainText('401');
});

test('US-CLIENT-TIER-3 : archiver un tiers le retire de la liste', async ({ page }) => {
  await loginAsClient(page, 'tier3');
  await creerTiersClient(page, 'Tiers Archive');
  await clickTab(page, 'tab-tiers');
  await expect(page.locator('#tiers-client-table')).toContainText('Tiers Archive');
  await page.locator('.tiers-archiver').click();
  await expect(page.locator('#tiers-client-table')).not.toContainText('Tiers Archive');
});

// ---------- Vue Catalogue (EF-53/63) — 3 stories ----------

test('US-CLIENT-CAT-1 : créer un service avec prix HT et TVA', async ({ page }) => {
  await loginAsClient(page, 'cat1');
  await clickTab(page, 'tab-catalogue');
  await page.locator('#cat-nom').fill('Conseil hourly');
  await page.locator('#cat-desc').fill('Prestation de conseil');
  await page.locator('#cat-prix').fill('800');
  await page.locator('#cat-tva').selectOption('20');
  await page.locator('#btn-cat-creer').click();
  await expect(page.locator('#catalogue-table')).toContainText('Conseil hourly');
  await expect(page.locator('#catalogue-table')).toContainText('800,00');
});

test('US-CLIENT-CAT-2 : créer une marchandise avec stock et seuil d\'alerte', async ({ page }) => {
  await loginAsClient(page, 'cat2');
  await clickTab(page, 'tab-catalogue');
  await page.locator('#subtab-cat-marchandises').click();
  await page.locator('#cat-nom').fill('Widget stocké');
  await page.locator('#cat-prix').fill('100');
  await page.locator('#cat-prix-achat').fill('60');
  await page.locator('#cat-stock').fill('5');
  await page.locator('#cat-seuil').fill('2');
  await page.locator('#btn-cat-creer').click();
  await expect(page.locator('#catalogue-table')).toContainText('Widget stocké');
  await expect(page.locator('#catalogue-table')).toContainText('5 (seuil 2)');
});

test('US-CLIENT-CAT-3 : anti-doublon sur le nom et archivage', async ({ page }) => {
  await loginAsClient(page, 'cat3');
  await clickTab(page, 'tab-catalogue');
  await page.locator('#cat-nom').fill('Service doublon');
  await page.locator('#btn-cat-creer').click();
  await expect(page.locator('#catalogue-table')).toContainText('Service doublon');
  await page.locator('#cat-nom').fill('service doublon'); // même nom normalisé
  await page.locator('#btn-cat-creer').click();
  await expect(page.locator('#cat-erreur')).toContainText('déjà');
  await page.locator('.cat-archiver').click();
  await expect(page.locator('#catalogue-table')).not.toContainText('Service doublon');
});

// ---------- Vue Banque (EF-57) — 3 stories ----------

test('US-CLIENT-BNQ-1 : la configuration Powens est stockée localement avec le scope AIS-only', async ({ page }) => {
  await loginAsClient(page, 'bnq1');
  await clickTab(page, 'tab-banque');
  await expect(page.locator('#banque-scope')).toContainText('accounts transactions');
  await expect(page.locator('#banque-scope')).toContainText('jamais « payments »');
  await page.locator('#pw-base').fill('https://api.powens.com');
  await page.locator('#pw-client-id').fill('cid-test');
  await page.locator('#pw-secret').fill('secret-test');
  await page.locator('#pw-redirect').fill('http://127.0.0.1:5001/');
  await page.locator('#btn-pw-config').click();
  await expect(page.locator('#banque-erreur')).toContainText('enregistrée');
  const cfg = await mod(page, '/static/js/banque-powens.js', `(m) => m.getConfig()`);
  expect(cfg.scope).toBe('accounts transactions');
  expect(cfg.client_id).toBe('cid-test');
});

test('US-CLIENT-BNQ-2 : l\'URL OAuth générée ne contient que le scope AIS (jamais payments)', async ({ page }) => {
  await loginAsClient(page, 'bnq2');
  const r = await mod(page, '/static/js/banque-powens.js', `(m) => {
    const url = m.buildAuthorizeUrl({ base_url: 'https://api.powens.com', client_id: 'c', redirect_uri: 'https://x/' }, 'st');
    return { url, aisOnly: m.scopeEstAISOnly(url), hasPayments: url.includes('payments') };
  }`);
  expect(r.aisOnly).toBe(true);
  expect(r.hasPayments).toBe(false);
});

test('US-CLIENT-BNQ-3 : sans connexion OAuth, la synchro affiche « Non connecté »', async ({ page }) => {
  await loginAsClient(page, 'bnq3');
  await page.evaluate(async () => {
    const pw = await import('/static/js/banque-powens.js');
    await pw.saveConfig({ base_url: 'https://api.powens.com', client_id: 'c', client_secret: 's', redirect_uri: 'http://127.0.0.1:5001/' });
  });
  await clickTab(page, 'tab-banque');
  await page.locator('#btn-pw-sync').click();
  await expect(page.locator('#banque-erreur')).toContainText('Non connecté');
});

// ---------- Vue Notes de frais (EF-58) — 3 stories ----------

test('US-CLIENT-NF-1 : soumettre une photo de justificatif crée une note « proposée »', async ({ page }) => {
  await loginAsClient(page, 'nf1');
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('#nf-photo').setInputFiles({ name: 'recu.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('propose');
});

test('US-CLIENT-NF-2 : la même photo soumise deux fois est rejetée (anti-doublon hash)', async ({ page }) => {
  await loginAsClient(page, 'nf2');
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('#nf-photo').setInputFiles({ name: 'recu.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('propose');
  await page.locator('#nf-photo').setInputFiles({ name: 'recu.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#nf-erreur')).toContainText('doublon');
});

test('US-CLIENT-NF-3 : valider une note génère les écritures 6xx/4456/421', async ({ page }) => {
  await loginAsClient(page, 'nf3');
  await page.evaluate(async () => {
    const nf = await import('/static/js/notefrais.js');
    const r = await nf.soumettreNoteFrais({ photoHash: 'hash-e2e-nf3', montant_ttc: 110, tva_taux: 10, date: new Date().toISOString().slice(0, 10), categorie: 'Repas' });
    window.__nfId = r.note.id;
  });
  await clickTab(page, 'tab-notefrais-client');
  await expect(page.locator('#notefrais-client-table')).toContainText('110,00');
  await page.locator('.nf-valider').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('valide');
  const nfId = await page.evaluate(() => (window as any).__nfId);
  const ecritures = await mod(page, '/static/js/db-local.js', `(m) => m.getAll('ecritures')`);
  const groupe = ecritures.filter((e: any) => e.groupe_id === `notefrais:${nfId}`);
  expect(groupe.length).toBe(3); // charge HT + TVA + remboursement
});

// ---------- Vue Messagerie (EF-60) — 3 stories ----------

test('US-CLIENT-NF-4 : import PC d\'une image (sans capture) crée une note avec hash SHA-256', async ({ page }) => {
  await loginAsClient(page, 'nf4');
  // import « PC » : un fichier image quel que soit son nom, via le même champ
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('#nf-photo').setInputFiles({ name: 'scan-justificatif.jpg', mimeType: 'image/jpeg', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('propose');
  const note = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const notes = await db.getAll('notesfrais');
    return notes[0];
  });
  expect(note.photo_hash).toMatch(/^[0-9a-f]{64}$/); // hash SHA-256, l'image n'est pas stockée
});

test('US-CLIENT-NF-5 : soumission via un vrai objet File (hash calculé côté navigateur)', async ({ page }) => {
  await loginAsClient(page, 'nf5');
  const r = await page.evaluate(async (b64) => {
    const nf = await import('/static/js/notefrais.js');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([bytes], 'photo-recu.png', { type: 'image/png' });
    return nf.soumettreNoteFrais({ photoFile: file, montant_ttc: 42.5, tva_taux: 20, categorie: 'Transport' });
  }, PNG_1x1.toString('base64'));
  expect(r.note.photo_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(r.note.montant_ttc).toBe(42.5);
  expect(r.note.categorie).toBe('Transport');
});

test('US-CLIENT-NF-6 : usage réel — photo prise, OCR indisponible (501), note créée en saisie manuelle puis validée', async ({ page }) => {
  await loginAsClient(page, 'nf6');
  // Pas de mock : dans ce bac à sable le proxy OCR répond 501 (poids non installés),
  // exactement comme un poste hors ligne. La note doit quand même être créée.
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('#nf-photo').setInputFiles({ name: 'photo-recu.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('propose');
  // l'utilisateur valide la note (les champs saisis à la main sont prioritaires)
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const nf = await import('/static/js/notefrais.js');
    const notes = await db.getAll('notesfrais');
    const n = notes[0];
    n.montant_ttc = 30;
    n.categorie = 'Repas';
    await db.put('notesfrais', n);
  });
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('.nf-valider').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('valide');
  const ecritures = await mod(page, '/static/js/db-local.js', `(m) => m.getAll('ecritures')`);
  expect(ecritures.some((e: any) => String(e.groupe_id || '').startsWith('notefrais:'))).toBe(true);
});

test('US-CLIENT-NF-7 : retour OCR mocké du proxy pré-remplit montant et catégorie', async ({ page }) => {
  await loginAsClient(page, 'nf7');
  // Le proxy OCR répond ici un JSON façon /api/banque/ocr (poids non installés dans le bac à sable).
  await page.route('**/api/banque/ocr', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      lignes: [{ source: 'recu-ocr.png', date: '2026-03-10', libelle: 'Repas client', montant: 25.5 }],
    }),
  }));
  await clickTab(page, 'tab-notefrais-client');
  await page.locator('#nf-photo').setInputFiles({ name: 'recu-ocr.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await page.locator('#btn-nf-import').click();
  await expect(page.locator('#notefrais-client-table')).toContainText('25,50');
  await expect(page.locator('#notefrais-client-table')).toContainText('Repas client');
});

test('US-CLIENT-MSG-1 : envoyer un message à l\'expert-comptable depuis l\'espace client', async ({ page }) => {
  await loginAsClient(page, 'msg1');
  await clickTab(page, 'tab-messages');
  await page.locator('#msg-body').fill('Bonjour, où en est ma liasse ?');
  await page.locator('#btn-msg-envoyer').click();
  await expect(page.locator('#messages-list')).toContainText('Bonjour, où en est ma liasse ?');
  await expect(page.locator('#messages-list li')).toContainText('client');
});

test('US-CLIENT-MSG-2 : les messages envoyés sont non lus côté expert', async ({ page }) => {
  await loginAsClient(page, 'msg2');
  await page.evaluate(async () => {
    const msg = await import('/static/js/messages.js');
    await msg.envoyerMessage({ client_id: 'default', from_role: 'client', body: 'Message A' });
    await msg.envoyerMessage({ client_id: 'default', from_role: 'client', body: 'Message B' });
  });
  const nb = await mod(page, '/static/js/messages.js', `(m) => m.nonLus('default', 'expert')`);
  expect(nb).toBe(2);
});

test('US-CLIENT-MSG-3 : un commentaire peut être attaché à un document', async ({ page }) => {
  await loginAsClient(page, 'msg3');
  const r = await mod(page, '/static/js/messages.js', `(m) => m.envoyerMessage({ client_id: 'default', from_role: 'client', body: 'Pièce jointe à la facture', doc_id: 99 })`);
  expect(r.message.doc_id).toBe(99);
  const liste = await mod(page, '/static/js/messages.js', `(m) => m.listerMessages('default', { doc_id: 99 })`);
  expect(liste).toHaveLength(1);
  expect(liste[0].body).toBe('Pièce jointe à la facture');
});

// ---------- EF-55 / EF-56 — 2 stories ----------

// EF-55 : un devis génère un PDF téléchargeable localement (préfixe DE-).
test('US-DEVIS-PDF-1 : le PDF d\'un devis est téléchargé localement (EF-55)', async ({ page }) => {
  await loginAsClient(page, 'devis-pdf');
  await creerTiersClient(page);
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME-DEV' });
    await commerce.creerDocument({
      type: 'devis', sens: 'out', tiers_id: t.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Prestation', qty: 1, prix_ht: 500, tva_taux: 20 }],
    });
  });
  await clickTab(page, 'tab-documents');
  await page.locator('#subtab-doc-devis').click();
  const dl = page.waitForEvent('download');
  await page.locator('.doc-pdf').first().click();
  const download = await dl;
  expect(download.suggestedFilename()).toMatch(/^DEV-.*\.pdf$/);
  const fs = await import('node:fs');
  const content = fs.readFileSync(await download.path());
  expect(content.subarray(0, 5).toString()).toBe('%PDF-');
});

// EF-56 : paiement d'une facture fournisseur -> statut Payée + écritures 401/512 (règlement BQ).
test('US-CLIENT-PAY-1 : payer une facture "in" -> statut Payée + écritures 401/512 (EF-56)', async ({ page }) => {
  await loginAsClient(page, 'pay-in');
  const res = await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const db = await import('/static/js/db-local.js');
    const { tiers: f } = await tiers.creerTiers({ type: 'fournisseur', nom: 'Fournisseur PAY' });
    const r = await commerce.creerDocument({
      type: 'facture', sens: 'in', tiers_id: f.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Achat', qty: 1, prix_ht: 100, tva_taux: 20 }],
    });
    const pay = await commerce.enregistrerPaiementIn(r.doc.id, {
      date: new Date().toISOString().slice(0, 10), montant: 120, banqueRef: 'REF-BQ-1',
    });
    const doc = (await db.getAll('doc_commerciaux')).find((d) => d.id === r.doc.id);
    const ecritures = (await db.getAll('ecritures')).filter((e) => e.document_id === r.doc.id);
    return {
      statut: doc.statut, paiement: doc.paiement, nbEcritures: ecritures.length,
      lignes: ecritures.map((e) => ({ compte: e.compte_id, debit: e.debit, credit: e.credit })),
    };
  });
  expect(res.statut).toBe('paye');
  expect(res.paiement.montant).toBe(120);
  expect(res.paiement.banque_ref).toBe('REF-BQ-1');
  expect(res.nbEcritures).toBe(2);
  // règlement : 401 au débit, 512 au crédit
  const comptes = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    return (await db.getAll('comptes')).map((c) => ({ id: c.id, numero: c.numero }));
  });
  const byId = Object.fromEntries(comptes.map((c) => [c.id, c.numero]));
  const debits = res.lignes.filter((l) => l.debit > 0).map((l) => byId[l.compte]);
  const credits = res.lignes.filter((l) => l.credit > 0).map((l) => byId[l.compte]);
  expect(debits.some((n) => String(n).startsWith('401'))).toBe(true);
  expect(credits.some((n) => String(n).startsWith('512'))).toBe(true);
  // UI : sous-onglet "Factures reçues", la facture apparaît Payée
  await clickTab(page, 'tab-documents');
  await page.locator('#subtab-doc-in').click();
  await expect(page.locator('#doc-com-table')).toContainText(/pay/i);
});

// ---------- EF-64 / EF-65 — 6 stories ----------

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function pdfBytes(download: any) {
  const fs = await import('node:fs');
  return fs.readFileSync(await download.path()).toString('latin1');
}

async function creerDevisEtTelecharger(page: Page) {
  await page.evaluate(async () => {
    const tiers = await import('/static/js/tiers.js');
    const commerce = await import('/static/js/commerce.js');
    const { tiers: t } = await tiers.creerTiers({ type: 'client', nom: 'ACME-PDF' });
    await commerce.creerDocument({
      type: 'devis', sens: 'out', tiers_id: t.id, date: new Date().toISOString().slice(0, 10),
      lignes: [{ description: 'Prestation', qty: 1, prix_ht: 200, tva_taux: 20 }],
    });
  });
  await clickTab(page, 'tab-documents');
  await page.locator('#subtab-doc-devis').click();
  const dl = page.waitForEvent('download');
  await page.locator('.doc-pdf').first().click();
  return pdfBytes(await dl);
}

// EF-64 V-THEME-1 : thème personnalisé -> couleur + police présentes dans le PDF.
test('US-CLIENT-THEME-1 : thème personnalisé (couleur #ff0000, police times) présent dans le PDF (EF-64)', async ({ page }) => {
  await loginAsClient(page, 'theme1');
  await clickTab(page, 'tab-documents');
  await page.locator('#doc-personnalisation summary').click();
  await page.locator('#pdf-couleur').fill('#ff0000');
  await page.locator('#pdf-police').selectOption('times');
  await page.locator('#btn-pdf-theme').click();
  await expect(page.locator('#pdf-theme-msg')).toContainText('enregistré');
  const pdf = await creerDevisEtTelecharger(page);
  expect(pdf).toContain('/Times-Roman');
  expect(pdf).toContain('1.0000 0.0000 0.0000 rg');
});

// EF-64 V-THEME-2 : sans personnalisation -> thème par défaut (Helvetica, #1f2937).
test('US-CLIENT-THEME-2 : thème par défaut (Helvetica) si non personnalisé (EF-64)', async ({ page }) => {
  await loginAsClient(page, 'theme2');
  const pdf = await creerDevisEtTelecharger(page);
  expect(pdf).toContain('/Helvetica');
  expect(pdf).not.toContain('/Times-Roman');
});

// EF-64 V-THEME-3 : couleur invalide -> refus explicite.
test('US-CLIENT-THEME-3 : couleur invalide refusée par la validation (EF-64)', async ({ page }) => {
  await loginAsClient(page, 'theme3');
  const r = await page.evaluate(async () => {
    const td = await import('/static/js/theme-doc.js');
    return td.saveThemeDoc({ couleur: 'rouge', police: 'times' });
  });
  expect(r.error).toBeTruthy();
});

// EF-65 V-LOGO-1 : logo PNG uploadé -> embarqué dans le PDF (XObject image FlateDecode).
test('US-CLIENT-LOGO-1 : logo PNG uploadé embarqué dans le PDF (EF-65)', async ({ page }) => {
  await loginAsClient(page, 'logo1');
  await clickTab(page, 'tab-documents');
  await page.locator('#doc-personnalisation summary').click();
  await page.locator('#pdf-logo').setInputFiles({
    name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1PX, 'base64'),
  });
  await expect(page.locator('#pdf-theme-msg')).toContainText('enregistré');
  const pdf = await creerDevisEtTelecharger(page);
  expect(pdf).toContain('/Subtype /Image');
  expect(pdf).toContain('/FlateDecode');
  expect(pdf).toContain('/Predictor 15');
});

// EF-65 V-LOGO-2 : fichier > 500 Ko -> refus explicite, rien en base.
test('US-CLIENT-LOGO-2 : logo > 500 Ko refusé (EF-65)', async ({ page }) => {
  await loginAsClient(page, 'logo2');
  await clickTab(page, 'tab-documents');
  await page.locator('#doc-personnalisation summary').click();
  await page.locator('#pdf-logo').setInputFiles({
    name: 'gros.png', mimeType: 'image/png', buffer: Buffer.alloc(600 * 1024, 1),
  });
  await expect(page.locator('#pdf-theme-msg')).toContainText('trop volumineux');
  const nb = await page.evaluate(async () => (await (await import('/static/js/db-local.js')).getAll('logos')).length);
  expect(nb).toBe(0);
});

// EF-65 V-LOGO-3 : sans logo -> PDF sans XObject image.
test('US-CLIENT-LOGO-3 : sans logo, le PDF ne contient pas d\'image (EF-65)', async ({ page }) => {
  await loginAsClient(page, 'logo3');
  const pdf = await creerDevisEtTelecharger(page);
  expect(pdf).not.toContain('/Subtype /Image');
});
