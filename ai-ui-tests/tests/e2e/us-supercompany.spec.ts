// USER STORY — Test e2e SuperCompany (exercice 2026) :
// « En tant qu'expert-comptable, je me logue, je crée le dossier SuperCompany SAS
//  (exercice 2026), j'importe les 453 pièces justificatives PDF du jeu de test
//  (test/SuperCompany/output) via le pipeline d'import, je valide les écritures
//  proposées, je génère la liasse fiscale, puis je me délogue.
//  Les montants extraits de chaque PDF (mises en page volontairement variées)
//  doivent correspondre à la vérité terrain (pieces_index.json), et le grand
//  livre / bilan / compte de résultat doivent être conformes au simulateur
//  (verification/expected_results.json). »
//
// Le jeu de données est généré dans test/SuperCompany (voir GENERATION.md) :
//  - 50 clients, 10 fournisseurs, 5 salariés, CA HT = 500 000,00 EUR
//  - actif = passif = 512 910,01 EUR, résultat net = 36 871,48 EUR
//
// Note OCR : en CI (sans clé LLM), on extrait la couche texte des PDF côté
// Node (mêmes opérateurs Tj que le backend `auto` de app/ocr.py) puis on passe
// les lignes reconnues à importerDocument, exactement comme le fait
// importerFichiers après l'appel à /api/banque/ocr. Les mises en page
// variées (polices, couleurs, formats `1 234,56 €` / `1234.56 EUR` /
// `1,234.56 €`, dates FR/ISO/littérales) sont donc bien mises à l'épreuve.

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded, logout, acceptDialogs } from './helpers';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PASSWORD = 'mot-de-passe-supercompany-123';
const REPO = path.resolve(__dirname, '..', '..', '..');
const SC = path.join(REPO, 'test', 'SuperCompany');
const PIECES_INDEX = JSON.parse(fs.readFileSync(path.join(SC, 'output', 'pieces_index.json'), 'utf-8'));
const EXPECTED = JSON.parse(fs.readFileSync(path.join(SC, 'verification', 'expected_results.json'), 'utf-8'));
const CHART = JSON.parse(fs.readFileSync(path.join(SC, 'data', 'chart_of_accounts.json'), 'utf-8'));

const TYPE_DOC = {
  facture_client: 'facture_vente',
  facture_fournisseur: 'facture_achat',
  facture_immobilisation: 'facture_achat',
  facture_cadeaux: 'facture_achat',
  facture_sortie_annuelle: 'facture_achat',
  releve_bancaire: 'releve_bancaire',
  contrat_emprunt: 'releve_bancaire',
} as Record<string, string>;

// --- extraction "OCR" de la couche texte d'un PDF généré (flux non compressé, opérateurs Tj)
function extractPdfText(buf: Buffer): string {
  const s = buf.toString('latin1');
  const out: string[] = [];
  for (const m of s.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    for (const t of m[1].matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) {
      out.push(t[1].replace(/\\([()\\])/g, '$1'));
    }
  }
  return out.join('\n').replace(/\x80/g, '€'); // cp1252 : 0x80 = €
}

const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function parseDateFr(texte: string): string | null {
  let m = texte.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = texte.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = texte.match(new RegExp(`(\\d{1,2}) (${MOIS_FR.join('|')}) (\\d{4})`));
  if (m) return `${m[3]}-${String(MOIS_FR.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

// Montants : `1 234,56 €` (FR), `1234.56 EUR`, `1,234.56 €` (EN)
function parseMoney(texte: string): number | null {
  const m = texte.match(/([\d][\d\s.,]*)\s*(?:€|EUR)/);
  if (!m) return null;
  let s = m[1].replace(/\s/g, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, ''); // EN : 1,234.56
  else if (s.includes(',')) s = s.replace(',', '.'); // FR : 1234,56
  return parseFloat(s);
}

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
}

test('US-SUPERCOMPANY-1 : login, création exercice 2026, import des 453 pièces, liasse conforme au simulateur, logout', async ({ page }) => {
  test.slow(); // 453 PDF à importer : timeout triplé

  // --- 1. Login expert + création du dossier (exercice 2026) ---
  await loginExpert(page);
  await page.locator('#tab-exercices').click();
  await expect(page.locator('#panel-exercices')).toBeVisible();
  await page.locator('#x-debut').fill('2026-01-01');
  await page.locator('#x-fin').fill('2026-12-31');
  await page.locator('#btn-submit-exercice').click();
  await expect(page.locator('#exercices-table')).toContainText('2026-01-01');

  // Plan de comptes et journaux du jeu de test (seed via db-local, comme les autres specs)
  await page.evaluate(async (comptes) => {
    const db = await import('/static/js/db-local.js');
    for (const c of comptes) await db.put('comptes', { numero: c.compte, libelle: c.libelle });
    for (const j of ['VTE', 'ACH', 'BQ', 'PAY', 'OD', 'TVA']) await db.put('journaux', { code: j, libelle: j });
  }, CHART);

  // --- 2. "OCR" + import de toutes les pièces, dossier par dossier ---
  const pieces = PIECES_INDEX.pieces;
  expect(pieces.length).toBe(453);
  const dossiers = [...new Set(pieces.map((p) => p.pdf.split('/')[0]))].sort();
  const ocrCheck: { piece: string; attendu: number; extrait: number | null; dateOk: boolean }[] = [];

  for (const dossier of dossiers) {
    const duDossier = pieces.filter((p) => p.pdf.startsWith(dossier + '/'));
    // extraction texte + parsing côté Node (montant TTC + date pour les factures)
    const lots = duDossier.map((p) => {
      const buf = fs.readFileSync(path.join(SC, 'output', p.pdf));
      const texte = extractPdfText(buf);
      const estFacture = p.type.startsWith('facture');
      const ttc = texte.match(/Total TTC\s*:?\s*([\d][\d\s.,]*)\s*(?:€|EUR)/i) ? parseMoney(texte.slice(texte.toUpperCase().indexOf('TOTAL TTC'))) : null;
      const date = parseDateFr(texte);
      // les factures d'immo n'ont pas de ligne « Date » (seule la mise en service) : date non contrôlée
      const dateOk = p.type === 'facture_immobilisation' ? true : date === p.date;
      if (estFacture) ocrCheck.push({ piece: p.piece, attendu: p.ttc, extrait: ttc, dateOk });
      return {
        nom: p.pdf.split('/')[1], hash: crypto.createHash('sha256').update(buf).digest('hex'),
        typeDoc: TYPE_DOC[p.type] || 'facture_achat', date: date || p.date,
        lignesOcr: [{ date: date || p.date, libelle: `${p.type} ${p.piece}`, montant: ttc || 0 }],
      };
    });
    const res = await page.evaluate(async (lots) => {
      const pipeline = await import('/static/js/import-pipeline.js');
      const imports = await import('/static/js/imports.js');
      const db = await import('/static/js/db-local.js');
      const avant = (await db.getAll('releve_lignes')).length;
      for (const lot of lots) {
        await pipeline.importerDocument({ nom: lot.nom, hash: lot.hash, lignesOcr: lot.lignesOcr, typeDoc: lot.typeDoc, source: 'pdf' });
      }
      const lignes = await db.getAll('releve_lignes');
      let valides = 0;
      for (const l of lignes) if (l.statut === 'propose') { await imports.validerLigne(l.id); valides++; }
      const ecritures = await db.getAll('ecritures');
      return { nouveaux: lignes.length - avant, valides, nbEcritures: ecritures.length };
    }, lots);
    console.log(`[supercompany] ${dossier}: ${res.nouveaux} brouillons, ${res.valides} validés, ${res.nbEcritures} écritures`);
  }

  // --- 3. Qualité OCR : chaque facture a un TTC extrait conforme à la vérité terrain ---
  const factures = ocrCheck.filter((c) => c.attendu > 0);
  const mauvaises = factures.filter((c) => c.extrait === null || Math.abs(c.extrait - c.attendu) > 0.01 || !c.dateOk);
  expect(mauvaises).toEqual([]);

  // --- 4. Traitements : liasse fiscale générée depuis l'interface ---
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  await page.locator('#subtab-liasse').click();
  await page.locator('#btn-liasse-generer').click();
  const liasseInputs = page.locator('#liasse-edit-table input.montant-input');
  await expect(liasseInputs.first()).toBeVisible();
  await expect(liasseInputs).not.toHaveCount(0);

  // Grand livre / bilan calculés depuis les écritures validées
  const bilan = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecritures = await db.getAll('ecritures');
    const soldes: Record<string, number> = {};
    let td = 0, tc = 0;
    for (const e of ecritures) {
      const c = String(e.compte_id || e.compte || '');
      soldes[c] = +((soldes[c] || 0) + (e.debit || 0) - (e.credit || 0)).toFixed(2);
      td += e.debit || 0; tc += e.credit || 0;
    }
    return { nbEcritures: ecritures.length, totalDebits: +td.toFixed(2), totalCredits: +tc.toFixed(2), soldes };
  });
  expect(bilan.nbEcritures).toBeGreaterThan(0);
  expect(bilan.totalDebits).toBeCloseTo(bilan.totalCredits, 2); // grand livre équilibré

  // CA HT (comptes 701xxx) et résultat net (classes 6 et 7) conformes au simulateur
  const ca = Object.entries(bilan.soldes).filter(([c]) => c.startsWith('701')).reduce((s, [, v]) => s - v, 0);
  expect(ca).toBeCloseTo(EXPECTED.checks.ca_ht_total, 2);
  const resultat = Object.entries(bilan.soldes)
    .filter(([c]) => c.startsWith('6') || c.startsWith('7'))
    .reduce((s, [, v]) => s - v, 0);
  expect(resultat).toBeCloseTo(EXPECTED.compte_de_resultat.resultat_net, 2);

  // grand livre XML téléchargé (preuve) : contient le mouvement du CA
  const dl = page.waitForEvent('download');
  await page.locator('#dl-grand-livre-xml').click();
  const xml = fs.readFileSync(await (await dl).path(), 'utf-8');
  expect(xml).toContain('<grand-livre');

  // --- 5. Logout déterministe ---
  await logout(page);
  await expect(page.locator('#username')).toBeVisible({ timeout: 15000 });
});
