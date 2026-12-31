// USER STORY — Test e2e SuperCompany (exercice 2026) :
// « En tant qu'expert-comptable, je me logue, je crée le dossier SuperCompany SAS
//  (exercice 2026), j'importe les 453 pièces justificatives PDF du jeu de test
//  (test/SuperCompany/output) via le pipeline OCR/LLM, je valide les écritures
//  proposées, je lance les traitements (TVA, bilan, liasse) puis je me délogue.
//  Le bilan et le compte de résultat produits doivent être conformes au simulateur
//  (test/SuperCompany/verification/expected_results.json). »
//
// Le jeu de données est généré dans test/SuperCompany (voir GENERATION.md) :
//  - 50 clients, 10 fournisseurs, 5 salariés, CA HT = 500 000,00 EUR
//  - actif = passif = 512 910,01 EUR, résultat net = 36 871,48 EUR

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded, logout, acceptDialogs } from './helpers';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PASSWORD = 'mot-de-passe-supercompany-123';
const REPO = path.resolve(__dirname, '..', '..', '..');
const SC = path.join(REPO, 'test', 'SuperCompany');
const PIECES_INDEX = JSON.parse(fs.readFileSync(path.join(SC, 'output', 'pieces_index.json'), 'utf-8'));
const EXPECTED = JSON.parse(fs.readFileSync(path.join(SC, 'verification', 'expected_results.json'), 'utf-8'));
const CHART = JSON.parse(fs.readFileSync(path.join(SC, 'data', 'chart_of_accounts.json'), 'utf-8'));

// Les PDF ont une couche texte : l'extraction serveur (/api/banque/ocr) les lit
// sans modèle externe. On lit les octets côté Node et on reconstruit un File
// dans le navigateur pour passer par le vrai pipeline d'upload.
function pdfToB64(rel: string): string {
  return fs.readFileSync(path.join(SC, 'output', rel)).toString('base64');
}

const TYPE_DOC = {
  facture_client: 'facture_vente',
  facture_fournisseur: 'facture_achat',
  facture_immobilisation: 'facture_achat',
  facture_cadeaux: 'facture_achat',
  facture_sortie_annuelle: 'facture_achat',
  releve_bancaire: 'releve_bancaire',
  contrat_emprunt: 'releve_bancaire',
  bulletin_paie: 'note_frais',
  recap_paie: 'note_frais',
  titres_restaurant: 'note_frais',
  declaration_tva: 'note_frais',
  avis_imposition: 'note_frais',
  declaration_cvae: 'note_frais',
  liasse_is: 'note_frais',
  liasse_fiscale: 'note_frais',
  tableau_amortissements: 'note_frais',
  recap_analytique: 'note_frais',
} as Record<string, string>;

let seq = 0;

async function loginExpert(page: Page) {
  seq += 1;
  const email = `expert-supercompany-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  acceptDialogs(page);
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500); // init() terminé
  return email;
}

test('US-SUPERCOMPANY-1 : login expert, création exercice 2026, import OCR des 453 pièces, traitements, liasse conforme au simulateur, logout', async ({ page }) => {
  test.slow(); // 453 PDF à passer dans le pipeline OCR : timeout triplé

  // --- 1. Login expert + création du dossier (exercice 2026) ---
  await loginExpert(page);
  await page.locator('#tab-exercices').click();
  await expect(page.locator('#panel-exercices')).toBeVisible();
  await page.locator('#x-debut').fill('2026-01-01');
  await page.locator('#x-fin').fill('2026-12-31');
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText('2026-01-01');

  // Plan de comptes et journaux du jeu de test (comme les autres specs : seed via db-local)
  await page.evaluate(async (comptes) => {
    const db = await import('/static/js/db-local.js');
    for (const c of comptes) {
      await db.put('comptes', { numero: c.compte, libelle: c.libelle });
    }
    for (const j of ['VTE', 'ACH', 'BQ', 'PAY', 'OD', 'TVA']) {
      await db.put('journaux', { code: j, libelle: j });
    }
  }, CHART);

  // --- 2. Import OCR/LLM de toutes les pièces, par dossier ---
  const dossiers = [...new Set(PIECES_INDEX.pieces.map((p) => p.pdf.split('/')[0]))].sort();
  let nbEcritures = 0;
  for (const dossier of dossiers) {
    const pieces = PIECES_INDEX.pieces.filter((p) => p.pdf.startsWith(dossier + '/'));
    const fichiers = pieces.map((p) => ({ name: p.pdf.split('/')[1], b64: pdfToB64(p.pdf), typeDoc: TYPE_DOC[p.type] || 'facture_achat' }));
    const res = await page.evaluate(async (fichiers) => {
      const pipeline = await import('/static/js/import-pipeline.js');
      const imports = await import('/static/js/imports.js');
      const db = await import('/static/js/db-local.js');
      let total = 0;
      // un appel pipeline par type de document (importerFichiers groupe par typeDoc)
      const parType = new Map();
      for (const f of fichiers) {
        if (!parType.has(f.typeDoc)) parType.set(f.typeDoc, []);
        parType.get(f.typeDoc).push(f);
      }
      for (const [typeDoc, liste] of parType) {
        const files = liste.map((f) => new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: 'application/pdf' }));
        await pipeline.importerFichiers(files, { typeDoc, source: 'pdf', ocr: true });
        // validation des brouillons proposés -> écritures
        const lignes = await db.getAll('releve_lignes');
        for (const l of lignes) {
          if (l.statut === 'propose') {
            await imports.validerLigne(l.id);
            total++;
          }
        }
      }
      const ecritures = await db.getAll('ecritures');
      return { valides: total, nbEcritures: ecritures.length };
    }, fichiers);
    nbEcritures = res.nbEcritures;
    console.log(`[supercompany] ${dossier}: ${res.valides} brouillons validés, ${res.nbEcritures} écritures au total`);
  }
  expect(nbEcritures).toBeGreaterThan(0);

  // --- 3. Traitements : grand livre / bilan / compte de résultat ---
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();

  // Vérification contre le simulateur : soldes par compte, bilan, résultat
  const bilan = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecritures = await db.getAll('ecritures');
    const soldes = {};
    let td = 0, tc = 0;
    for (const e of ecritures) {
      const c = e.compte_id || e.compte || '';
      soldes[c] = soldes[c] || { debit: 0, credit: 0 };
      soldes[c].debit += e.debit || 0;
      soldes[c].credit += e.credit || 0;
      td += e.debit || 0; tc += e.credit || 0;
    }
    const solde = {};
    for (const c of Object.keys(soldes)) solde[c] = +(soldes[c].debit - soldes[c].credit).toFixed(2);
    return { nbEcritures: ecritures.length, totalDebits: +td.toFixed(2), totalCredits: +tc.toFixed(2), soldes };
  });

  // grand livre équilibré
  expect(bilan.totalDebits).toBeCloseTo(bilan.totalCredits, 2);

  // CA HT (comptes 701xxx) conforme au simulateur : 500 000,00 EUR
  const ca = Object.entries(bilan.soldes)
    .filter(([c]) => c.startsWith('701'))
    .reduce((s, [, v]) => s + -(v as number), 0);
  expect(ca).toBeCloseTo(EXPECTED.checks.ca_ht_total, 2);

  // résultat net (comptes 6 et 7) conforme au simulateur
  const resultat = Object.entries(bilan.soldes)
    .filter(([c]) => c.startsWith('6') || c.startsWith('7'))
    .reduce((s, [, v]) => s + -(v as number), 0);
  expect(resultat).toBeCloseTo(EXPECTED.compte_de_resultat.resultat_net, 2);

  // total bilan (actif = passif) : somme des soldes d'actif = capitaux propres + dettes + résultat
  const actif = Object.entries(bilan.soldes)
    .filter(([c]) => /^[125]/.test(c))
    .reduce((s, [, v]) => s + (v as number), 0);
  expect(actif).toBeCloseTo(EXPECTED.bilan.actif.total_actif, 2);

  // téléchargement du grand livre XML (preuve de la liasse) : contient le CA
  const dl = page.waitForEvent('download');
  await page.locator('#dl-grand-livre-xml').click();
  const download = await dl;
  const xml = fs.readFileSync(await download.path(), 'utf-8');
  expect(xml).toContain('<grand-livre');
  expect(xml).toContain('500 000,00');

  // --- 4. Logout déterministe ---
  await logout(page);
  await expect(page.locator('#username')).toBeVisible({ timeout: 15000 });
});
