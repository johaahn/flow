// USER STORIES — rôle « salarié » et workflow notes de frais en session (EF-71..EF-74) :
// « En tant que salarié, je dépose mes justificatifs (PDF/PNG/JPEG conservés), je saisis
//  HT/TTC, une indication et un compte analytique par ligne (ou des forfaits km/panier),
//  je valide : mon client approuve, puis l'expert-comptable valide les écritures. »
// Chaque test = une user story, utilisateur dédié (isolé). Spec exécutée sur le projet flask.

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';
import fs from 'fs';

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'admin-password-1';
let seq = 0;

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

// Crée un utilisateur du rôle donné via l'admin, puis se connecte avec.
async function loginAsRole(page: Page, tag: string, role: 'salarie' | 'client', password = 'mot-de-passe-123') {
  seq += 1;
  const email = `${role}-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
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
      body: JSON.stringify({ username: u.email, password: u.password, role: u.role }),
    });
    return res.json();
  }, { email, password, role });
  expect(r.ok).toBe(true);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, password);
  await page.waitForTimeout(800); // init() terminé
  return email;
}

// Appelle une fonction d'un module client dans le navigateur.
async function mod(page: Page, path: string, code: string, arg?: unknown) {
  return page.evaluate(async ({ path, code, arg }) => {
    const m = await import(path);
    const f = new Function('m', 'arg', `return (${code})(m, arg)`);
    return JSON.parse(JSON.stringify(await f(m, arg)));
  }, { path, code, arg });
}

// Dossier préparé côté client : comptes PCG, journaux, exercice, tiers salarié, section analytique.
async function seedDossier(page: Page) {
  await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const annee = new Date().getFullYear();
    for (const [numero, libelle] of [
      ['625100', 'Voyages et déplacements'], ['625400', 'Frais de repas'],
      ['445660', 'TVA récupérable'], ['421000', 'Rémunérations du personnel'],
    ]) await db.put('comptes', { numero, libelle });
    await db.put('journaux', { code: 'ACH', libelle: 'Achats' });
    await db.put('exercices', { date_debut: `${annee}-01-01`, date_fin: `${annee}-12-31` });
    await db.put('tiers', { type: 'salarie', nom: 'Jean Dupont', compte_aux: '421000' });
    const an = await import('/static/js/analytique.js');
    await an.creerSection({ code: 'PROJ1', libelle: 'Projet 1', type: 'projet' });
  });
}

async function ouvrirVueSalarie(page: Page) {
  await page.locator('#tab-notefrais-salarie').click();
  await expect(page.locator('#panel-notefrais-salarie')).toBeVisible();
}

async function creerSessionUI(page: Page, titre: string) {
  await ouvrirVueSalarie(page);
  await page.locator('#nf-titre').fill(titre);
  await page.locator('#btn-nf-nouvelle').click();
  await expect(page.locator('#nf-session-edit')).toBeVisible();
}

// ---------- EF-71 : rôle salarié, vue unique, scoping ----------

test('US-SAL-1 : le rôle salarie ne voit que « Mes notes de frais » et y atterrit', async ({ page }) => {
  await loginAsRole(page, 'sal1', 'salarie');
  await expect(page.locator('#tab-notefrais-salarie')).toBeVisible();
  await expect(page.locator('#tab-ecritures')).toBeHidden();
  await expect(page.locator('#tab-dashboard')).toBeHidden();
  await expect(page.locator('#tab-notefrais-client')).toBeHidden();
  await expect(page.locator('#panel-notefrais-salarie')).toBeVisible(); // atterrissage direct
});

test('US-SAL-2 : le salarié ne liste que ses propres notes de frais', async ({ page }) => {
  const email = await loginAsRole(page, 'sal2', 'salarie');
  await seedDossier(page);
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: 'autre@example.com', titre: 'Note de l autre' })`, {});
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: a.email, titre: 'Ma note' })`, { email });
  await ouvrirVueSalarie(page);
  const rows = page.locator('#nf-sessions-table tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#nf-sessions-table')).toContainText('Ma note');
  await expect(page.locator('#nf-sessions-table')).not.toContainText('l autre');
});

test('US-SAL-3 : le salarié a 403 sur les routes compta et les autres dossiers', async ({ page }) => {
  await loginAsRole(page, 'sal3', 'salarie');
  const codes = await page.evaluate(async () => {
    const r1 = await fetch('/api/users');
    const r2 = await fetch('/api/cerfa/transmissions');
    const r3 = await fetch('/api/sync/pull?client=autre-dossier');
    return [r1.status, r2.status, r3.status];
  });
  expect(codes).toEqual([403, 403, 403]);
});

// ---------- EF-72 : lignes, pièces justificatives, forfaits ----------

test('US-SAL-4 : créer une note de frais (titre) -> session « Brouillon » dans la liste', async ({ page }) => {
  await loginAsRole(page, 'sal4', 'salarie');
  await seedDossier(page);
  await creerSessionUI(page, 'Note de frais juin');
  await expect(page.locator('#nf-sessions-table')).toContainText('Note de frais juin');
  await expect(page.locator('#nf-sessions-table')).toContainText('Brouillon');
});

test('US-SAL-5 : pièce justificative PDF/PNG/JPEG conservée et rouvrable ; doublon et mauvais format refusés', async ({ page }) => {
  await loginAsRole(page, 'sal5', 'salarie');
  await seedDossier(page);
  await creerSessionUI(page, 'NF pièces');
  await page.locator('#nf-add-justificatif').click();
  await expect(page.locator('#nf-lignes-table tbody tr')).toHaveCount(1);
  // joint un PNG -> bouton « Voir » (pièce conservée)
  await page.locator('.lg-piece').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await expect(page.locator('.lg-voir')).toHaveCount(1);
  // même fichier sur une 2e ligne -> doublon
  await page.locator('#nf-add-justificatif').click();
  await expect(page.locator('#nf-lignes-table tbody tr')).toHaveCount(2);
  await page.locator('.lg-piece').last().setInputFiles({ name: 'ticket2.png', mimeType: 'image/png', buffer: PNG_1x1 });
  await expect(page.locator('#nf-edit-erreur')).toContainText('doublon');
  // .txt -> format refusé
  await page.locator('#nf-add-justificatif').click();
  await expect(page.locator('#nf-lignes-table tbody tr')).toHaveCount(3);
  await page.locator('.lg-piece').last().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') });
  await expect(page.locator('#nf-edit-erreur')).toContainText('PDF, PNG, JPEG');
});

test('US-SAL-6 : HT/TTC, indication et compte analytique éditables, totaux recalculés', async ({ page }) => {
  await loginAsRole(page, 'sal6', 'salarie');
  await seedDossier(page);
  await creerSessionUI(page, 'NF édition');
  await page.locator('#nf-add-justificatif').click();
  await page.locator('.lg-ht').fill('10');
  await page.locator('.lg-ht').dispatchEvent('change');
  await expect(page.locator('#nf-total')).toContainText('10,00'); // attend le re-render
  await page.locator('.lg-ttc').fill('12');
  await page.locator('.lg-ttc').dispatchEvent('change');
  await expect(page.locator('#nf-total')).toContainText('12,00'); // attend le re-render
  await page.locator('.lg-ind').fill('trajet du 23/05 et 24/05');
  await page.locator('.lg-ind').dispatchEvent('change');
  await page.locator('.lg-sec').selectOption({ label: 'PROJ1 — Projet 1' });
  await expect(page.locator('#nf-total')).toContainText('12,00');
  const saved = await mod(page, '/static/js/notefrais-session.js',
    `(m) => m.listerSessionsSalarie(m).then(() => null)`, null);
  const lignes = await page.evaluate(async () => {
    const m = await import('/static/js/notefrais-session.js');
    const db = await import('/static/js/db-local.js');
    const s = (await db.getAll('sessions_nf'))[0];
    return s.lignes[0];
  });
  expect(lignes.montant_ttc).toBe(12);
  expect(lignes.indication).toMatch(/23\/05/);
  expect(lignes.section_analytique_id).toBeTruthy();
  void saved;
});

test('US-SAL-7 : forfaits km (km x barème) et panier repas calculés depuis la config', async ({ page }) => {
  await loginAsRole(page, 'sal7', 'salarie');
  await seedDossier(page);
  await creerSessionUI(page, 'NF forfaits');
  await page.locator('#nf-add-km').click();
  await page.locator('.lg-km').fill('100');
  await page.locator('.lg-km').dispatchEvent('change');
  await expect(page.locator('.lg-ht').first()).toHaveValue('60'); // 100 km x 0,60 (3 CV par défaut)
  await page.locator('#nf-add-panier').click();
  await page.locator('.lg-nb').fill('2');
  await page.locator('.lg-nb').dispatchEvent('change');
  await expect(page.locator('.lg-ht').nth(1)).toHaveValue('30'); // 2 x 15 HT
  await expect(page.locator('.lg-ttc').nth(1)).toHaveValue('33'); // +10 % TVA
});

// ---------- EF-73 : soumission, approbation, PDF, validation expert, commentaire ----------

test('US-SAL-8 : « Valider » -> session Soumise, lignes verrouillées, propositions d\'écriture par ligne', async ({ page }) => {
  const email = await loginAsRole(page, 'sal8', 'salarie');
  await seedDossier(page);
  await creerSessionUI(page, 'NF soumission');
  const sid = await page.evaluate(async () => (await (await import('/static/js/db-local.js')).getAll('sessions_nf'))[0].id);
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.ajouterLigne(a.sid, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20, indication: 'trajet du 23/05 et 24/05' })`, { sid });
  await page.locator('#btn-nf-fermer').click(); // ferme l'éditeur
  await page.locator('.nf-ouvrir').first().click(); // le rouvre (lignes à jour)
  await expect(page.locator('#nf-lignes-table tbody tr')).toHaveCount(1);
  await page.locator('#btn-nf-soumettre').click();
  await expect(page.locator('#nf-sessions-table')).toContainText('Soumise');
  await expect(page.locator('.lg-ttc')).toBeDisabled(); // verrouillée
  const nbProps = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    return (await db.getAll('actions_proposees')).filter((p) => String(p.session_id).startsWith('nf:')).length;
  });
  expect(nbProps).toBe(1); // une proposition par ligne
  const refus = await mod(page, '/static/js/notefrais-session.js',
    `(m) => m.listerSessionsSalarie ? null : null`, null);
  void refus;
  const err = await page.evaluate(async () => {
    const m = await import('/static/js/notefrais-session.js');
    const db = await import('/static/js/db-local.js');
    const s = (await db.getAll('sessions_nf')).find((x) => x.user_id);
    return (await m.modifierLigne(s.id, s.lignes[0].id, { montant_ttc: 99 })).error;
  });
  expect(err).toMatch(/soumise/);
  void email;
});

test('US-CLIENT-NF-SAL-1 : le client approuve une note soumise -> Approuvée (visible compta)', async ({ page }) => {
  const salEmail = await loginAsRole(page, 'sal9', 'salarie');
  await seedDossier(page);
  const sid = await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: a.email, titre: 'NF approbation' }).then(async (r) => {
       await m.ajouterLigne(r.session.id, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20 });
       await m.soumettreSession(r.session.id);
       return r.session.id;
     })`, { email: salEmail });
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  // reconnexion en tant que client (même dossier 'default')
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL); // admin voit tout ; on crée un vrai client ci-dessous
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  const r = await page.evaluate(async () => {
    const res = await fetch('/api/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'client-approuve-9@example.com', password: 'mot-de-passe-123', role: 'client' }),
    });
    return res.json();
  });
  expect(r.ok).toBe(true);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill('client-approuve-9@example.com');
  await page.locator('#password').fill('mot-de-passe-123');
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, 'mot-de-passe-123');
  await page.waitForTimeout(800);
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  await page.locator('#tab-plus').click(); // ouvre le menu « Plus »
  await page.locator('#tab-notefrais-client').click();
  await expect(page.locator('#nf-approbations-table')).toContainText('NF approbation');
  await expect(page.locator('#nf-approbations-table')).toContainText('Soumise');
  await page.locator('.nf-approuver').first().click();
  await expect(page.locator('#nf-approbations-table')).toContainText('Approuvée');
  expect(sid).toBeTruthy();
});

test('US-SAL-9 : le PDF du listing contient lignes, annexes numérotées (images) et espace de signature', async ({ page }) => {
  const email = await loginAsRole(page, 'sal10', 'salarie');
  await seedDossier(page);
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: a.email, titre: 'NF pdf' }).then(async (r) => {
       const l = await m.ajouterLigne(r.session.id, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20, indication: 'trajet du 23/05 et 24/05', section_analytique_id: (await (await import('/static/js/analytique.js')).listerSections())[0].id });
       const png = new Uint8Array([137,80,78,71,13,10,26,10, 0,0,0,13,73,72,68,82, 0,0,0,1,0,0,0,1,8,2,0,0,0,0,0,0,0, 0,0,0,0,73,69,78,68,174,66,96,130]);
       await m.joindrePiece(r.session.id, l.ligne.id, { name: 'ticket.png', type: 'image/png', arrayBuffer: async () => png.buffer });
       return r.session.id;
     })`, { email });
  await ouvrirVueSalarie(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.nf-pdf').first().click(),
  ]);
  const buf = fs.readFileSync(await download.path(), 'utf8');
  expect(buf.startsWith('%PDF-1.4')).toBe(true);
  expect(buf).toContain('Signature du salarié');
  expect(buf).toContain('Annexe 1');
  expect(buf).toContain('PROJ1');
  expect(buf).toContain('/Subtype /Image');
});

test('US-EXP-NF-1 : l\'expert valide les propositions -> écritures avec note_frais_id + commentaire, note Comptabilisée', async ({ page }) => {
  const salEmail = await loginAsRole(page, 'sal11', 'salarie');
  await seedDossier(page);
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: a.email, titre: 'NF expert' }).then(async (r) => {
       await m.ajouterLigne(r.session.id, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20, indication: 'trajet du 23/05 et 24/05' });
       await m.soumettreSession(r.session.id);
       await m.approuverSession(r.session.id, { user: 'client' });
       return r.session.id;
     })`, { email: salEmail });
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  // connexion admin (comptable/expert) : valider les propositions
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  const res = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const props = (await db.getAll('actions_proposees')).filter((p) => String(p.session_id).startsWith('nf:') && p.statut === 'propose');
    const pjs = await import('/static/js/propositions.js');
    for (const p of props) await pjs.validerProposition(p.id);
    const nfs = await import('/static/js/notefrais-session.js');
    const sessions = await db.getAll('sessions_nf');
    const s = sessions.find((x) => String(x.user_id).includes('sal11'));
    await nfs.marquerTraitee(s.id);
    return { nbProps: props.length, sessionId: s.id, statut: (await db.getAll('sessions_nf')).find((x) => x.id === s.id).statut };
  });
  expect(res.nbProps).toBeGreaterThanOrEqual(1);
  // charge + TVA + crédit : les écritures sont persistées de façon asynchrone, on sonde
  await expect.poll(async () => {
    return await page.evaluate(async (sid) => {
      const db = await import('/static/js/db-local.js');
      return (await db.getAll('ecritures')).filter((e) => e.note_frais_id === sid).length;
    }, res.sessionId);
  }).toBeGreaterThanOrEqual(3);
  const ecritures = await page.evaluate(async (sid) => {
    const db = await import('/static/js/db-local.js');
    return (await db.getAll('ecritures')).filter((e) => e.note_frais_id === sid)
      .map((e) => ({ commentaire: e.commentaire, piece_ref: e.piece_ref, libelle: e.libelle }));
  }, res.sessionId);
  expect(ecritures[0].commentaire).toBe('trajet du 23/05 et 24/05');
  expect(ecritures[0].piece_ref).toMatch(/^nf:/);
  expect(res.statut).toBe('traite');
});

test('US-COMMENT-1 : le comptable saisit un commentaire sur une écriture (colonne dédiée, persisté)', async ({ page }) => {
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await seedDossier(page);
  await expect(page.locator('#ecritures-table thead')).toContainText('Commentaire');
  await page.locator('#f-journal').fill('ACH');
  await page.locator('#f-compte').fill('625100');
  await page.locator('#f-libelle').fill('Péage autoroute');
  await page.locator('#f-commentaire').fill('validé par le client le 24/05');
  await page.locator('#f-debit').fill('12');
  await page.locator('#btn-submit-ecriture').click();
  await expect(page.locator('#ecritures-table tbody')).toContainText('validé par le client le 24/05');
  const saved = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const e = (await db.getAll('ecritures')).find((x) => x.libelle === 'Péage autoroute');
    return { commentaire: e.commentaire, libelle: e.libelle };
  });
  expect(saved.commentaire).toBe('validé par le client le 24/05');
  expect(saved.libelle).toBe('Péage autoroute'); // libellé = EcritureLib au FEC
});

// ---------- EF-74 : configuration analytique et forfaits ----------

test('US-CLIENT-ANA-1 : le client crée un compte analytique -> visible dans la liste déroulante des lignes', async ({ page }) => {
  await loginAsRole(page, 'cli12', 'client');
  await seedDossier(page);
  await page.locator('#tab-plus').click();
  await page.locator('#tab-analytique-client').click();
  await expect(page.locator('#panel-analytique-client')).toBeVisible();
  await page.locator('#sec-client-code').fill('PROJ9');
  await page.locator('#sec-client-libelle').fill('Projet 9');
  await page.locator('#btn-submit-section-client').click();
  await expect(page.locator('#sections-client-table')).toContainText('PROJ9');
  // la liste déroulante d'une ligne de note de frais (vue salarié) le propose
  const salEmail = 'salarie-ana-12@example.com';
  await mod(page, '/static/js/notefrais-session.js',
    `(m, a) => m.creerSession({ user_id: a.email, titre: 'NF ana' }).then(async (r) => {
       await m.ajouterLigne(r.session.id, { type: 'justificatif', categorie: 'peage', montant_ht: 1, montant_ttc: 1.2, tva_taux: 20 });
       return r.session.id;
     })`, { email: salEmail });
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  await page.context().clearCookies();
  await page.goto('/login');
  // compte salarié dédié
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.evaluate(async (email) => {
    await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: email, password: 'mot-de-passe-123', role: 'salarie' }) });
  }, salEmail);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(salEmail);
  await page.locator('#password').fill('mot-de-passe-123');
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, 'mot-de-passe-123');
  await page.waitForTimeout(800);
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  await ouvrirVueSalarie(page);
  await page.locator('.nf-ouvrir').first().click();
  await expect(page.locator('.lg-sec')).toContainText('PROJ9');
});

test('US-CLIENT-ANA-2 : le client modifie le barème km -> les indemnités km sont recalculées', async ({ page }) => {
  await loginAsRole(page, 'cli13', 'client');
  await seedDossier(page);
  await page.locator('#tab-plus').click();
  await page.locator('#tab-analytique-client').click();
  // barème par défaut : 3 CV = 0,60 -> on passe à 1,00 (saisie via evaluate : le panneau peut se re-rendre)
  await page.evaluate(() => {
    document.querySelector('.fcc-eur').value = '1.00';
    document.querySelector('#fcc-save').click();
  });
  await expect(page.locator('#fcc-msg')).toContainText('enregistrée');
  const cfg = await mod(page, '/static/js/notefrais-session.js', `(m) => m.getConfigNF()`, null);
  expect(cfg.bareme_km[0].eur_km).toBe(1);
  // côté salarié : 10 km -> 10,00 HT
  const salEmail = 'salarie-ana-13@example.com';
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(ADMIN_EMAIL);
  await page.locator('#password').fill(ADMIN_PASSWORD);
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, ADMIN_PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.evaluate(async (email) => {
    await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: email, password: 'mot-de-passe-123', role: 'salarie' }) });
  }, salEmail);
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator('#username').fill(salEmail);
  await page.locator('#password').fill('mot-de-passe-123');
  await page.locator('#btn-login').click();
  await unlockIfNeeded(page, 'mot-de-passe-123');
  await page.waitForTimeout(800);
  await mod(page, '/static/js/sync.js', `(m) => m.syncNow()`, null);
  await creerSessionUI(page, 'NF bareme');
  await page.locator('#nf-add-km').click();
  await page.locator('.lg-km').fill('10');
  await page.locator('.lg-km').dispatchEvent('change');
  await expect(page.locator('.lg-ht').first()).toHaveValue('10'); // 10 km x 1,00
});
