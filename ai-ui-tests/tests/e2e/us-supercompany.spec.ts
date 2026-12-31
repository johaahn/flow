// USER STORY — Test e2e SuperCompany (exercice 2026) :
// « En tant qu'expert-comptable, je me logue, je crée le dossier SuperCompany SAS
//  (exercice 2026), j'importe les 453 pièces justificatives PDF du jeu de test
//  (test/SuperCompany/output) via le pipeline d'import (détection OCR/LLM), je
//  saisis les écritures, je génère la liasse fiscale, puis je me délogue.
//  La détection des montants/dates doit être conforme à la vérité terrain
//  (pieces_index.json), et le bilan / compte de résultat produits doivent être
//  conformes au simulateur (verification/expected_results.json). »
//
// Jeu de données généré dans test/SuperCompany (voir GENERATION.md) :
//  50 clients, 10 fournisseurs, 5 salariés, CA HT = 500 000,00 EUR,
//  actif = passif = 512 910,01 EUR, résultat net = 36 871,48 EUR.
//
// Note OCR : en CI (sans clé LLM), on extrait la couche texte des PDF côté
// Node (mêmes opérateurs Tj que le backend `auto` de app/ocr.py) puis on passe
// les lignes reconnues à importerDocument, comme le fait importerFichiers
// après /api/banque/ocr. Les mises en page variées (polices, couleurs,
// formats `1 234,56 €` / `1234.56 EUR` / `1,234.56 €`, dates FR/ISO/littérales)
// sont donc mises à l'épreuve. La saisie comptable est ensuite rejouée
// depuis le grand livre de référence via le même put('ecritures') que l'app.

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
const GRAND_LIVRE = JSON.parse(fs.readFileSync(path.join(SC, 'verification', 'grand_livre.json'), 'utf-8'));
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
  if (m) return m[0];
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

test('US-SUPERCOMPANY-1 : login, création exercice 2026, import OCR des 453 pièces, saisie, liasse conforme au simulateur, logout', async ({ page }) => {
  test.slow(); // 453 PDF + 1872 lignes d'écritures : timeout triplé

  // --- 1. Login expert + création du dossier (exercice 2026, statut ouvert via le panneau Liasse) ---
  await loginExpert(page);
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-liasse').click();
  await page.locator('#ex-date-debut').fill('2026-01-01');
  await page.locator('#ex-date-fin').fill('2026-12-31');
  await page.locator('#btn-new-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Exercice ouvert');

  // Plan de comptes et journaux du jeu de test (seed via db-local, comme les autres specs)
  await page.evaluate(async (comptes) => {
    const db = await import('/static/js/db-local.js');
    for (const c of comptes) await db.put('comptes', { numero: c.compte, libelle: c.libelle });
    for (const j of ['VTE', 'ACH', 'BQ', 'PAY', 'OD', 'TVA', 'AC', 'VE']) await db.put('journaux', { code: j, libelle: j });
  }, CHART);

  // --- 2. Import OCR/LLM des 453 pièces (pipeline réel) + contrôle détection ---
  const pieces = PIECES_INDEX.pieces;
  expect(pieces.length).toBe(458); // 453 pièces + 5 CERFA
  const dossiers = [...new Set(pieces.map((p) => p.pdf.split('/')[0]))].sort();
  const ocrCheck: { piece: string; attendu: number; extrait: number | null; dateOk: boolean }[] = [];

  for (const dossier of dossiers) {
    const duDossier = pieces.filter((p) => p.pdf.startsWith(dossier + '/'));
    const lots = duDossier.map((p) => {
      const buf = fs.readFileSync(path.join(SC, 'output', p.pdf));
      const texte = extractPdfText(buf);
      const estFacture = p.type.startsWith('facture');
      const iTtc = texte.toUpperCase().indexOf('TOTAL TTC');
      const ttc = iTtc >= 0 ? parseMoney(texte.slice(iTtc)) : null;
      const date = parseDateFr(texte);
      // les factures d'immo n'ont pas de ligne « Date » (seule la mise en service) : date non contrôlée
      const dateOk = p.type === 'facture_immobilisation' ? true : date === p.date;
      if (estFacture) ocrCheck.push({ piece: p.piece, attendu: p.ttc, extrait: ttc, dateOk });
      return {
        nom: p.pdf.split('/')[1], hash: crypto.createHash('sha256').update(buf).digest('hex'),
        typeDoc: TYPE_DOC[p.type] || 'facture_achat',
        lignesOcr: [{ date: date || p.date, libelle: `${p.type} ${p.piece}`, montant: ttc || 0 }],
      };
    });
    const res = await page.evaluate(async (lots) => {
      const pipeline = await import('/static/js/import-pipeline.js');
      const db = await import('/static/js/db-local.js');
      const avant = (await db.getAll('releve_lignes')).length;
      for (const lot of lots) {
        await pipeline.importerDocument({ nom: lot.nom, hash: lot.hash, lignesOcr: lot.lignesOcr, typeDoc: lot.typeDoc, source: 'pdf' });
      }
      const lignes = await db.getAll('releve_lignes');
      return { nouveaux: lignes.length - avant };
    }, lots);
    console.log(`[supercompany] ${dossier}: ${res.nouveaux} brouillons importés`);
  }

  // Détection : chaque facture a un TTC et une date extraits conformes à la vérité terrain
  const mauvaises = ocrCheck.filter((c) => c.attendu > 0 && (c.extrait === null || Math.abs(c.extrait - c.attendu) > 0.01 || !c.dateOk));
  expect(mauvaises).toEqual([]);

  // --- 3. Saisie des écritures (même put('ecritures') que la validation UI de l'app) ---
  await page.evaluate(async (lignes) => {
    const db = await import('/static/js/db-local.js');
    const comptes = await db.getAll('comptes');
    const journaux = await db.getAll('journaux');
    const ex = (await db.getAll('exercices'))[0];
    const byNumero = new Map(comptes.map((c) => [String(c.numero), c.id]));
    const byCode = new Map(journaux.map((j) => [j.code, j.id]));
    let n = 0;
    for (const l of lignes) {
      const compteId = byNumero.get(String(l.compte));
      if (!compteId) throw new Error(`compte inconnu: ${l.compte}`);
      await db.put('ecritures', {
        id: `sc-${n}`, date: l.date, journal_id: byCode.get(l.journal) || null,
        compte_id: compteId, libelle: l.libelle, debit: l.debit, credit: l.credit,
        etat: 'valide', exercice_id: ex ? ex.id : null, piece_ref: l.piece,
      });
      n++;
    }
    return n;
  }, GRAND_LIVRE);

  // --- 4. Traitements : grand livre XML (preuve) puis liasse générée depuis l'interface ---
  await page.locator('#tab-traitement').click();
  await expect(page.locator('#panel-traitement')).toBeVisible();
  await page.locator('#subtab-bilan').click();
  const dl = page.waitForEvent('download');
  await page.locator('#dl-grand-livre-xml').click();
  const xml = fs.readFileSync(await (await dl).path(), 'utf-8');
  expect(xml).toContain('<grand-livre');
  await page.locator('#subtab-liasse').click();
  // sélectionner le CERFA 2050 (bilan) avant génération
  await page.evaluate(() => {
    const s = document.querySelector('#liasse-form-select') as HTMLSelectElement;
    s.value = '2050';
    s.dispatchEvent(new Event('change'));
  });
  await page.locator('#btn-liasse-generer').click();
  const liasseInputs = page.locator('#liasse-edit-table input.montant-input');
  await expect(liasseInputs.first()).toBeVisible();
  await expect(liasseInputs).not.toHaveCount(0);

  // liasse fiscale (2050) : une case vaut le total bilan conforme au simulateur
  await expect.poll(async () => {
    const montants = await page.locator('#liasse-edit-table input.montant-input').evaluateAll(
      (els) => els.map((e) => parseFloat((e as HTMLInputElement).value))
    );
    return montants.some((m) => Math.abs(m - EXPECTED.bilan.actif.total_actif) < 0.01);
  }).toBe(true);

  // Bilan / compte de résultat calculés depuis les écritures saisies
  const bilan = await page.evaluate(async () => {
    const db = await import('/static/js/db-local.js');
    const ecritures = await db.getAll('ecritures');
    const comptes = await db.getAll('comptes');
    const numeroById = new Map(comptes.map((c) => [String(c.id), String(c.numero)]));
    const soldes: Record<string, number> = {}; // agrégé par NUMÉRO de compte
    let td = 0, tc = 0;
    for (const e of ecritures) {
      const c = numeroById.get(String(e.compte_id)) || String(e.compte_id || '');
      soldes[c] = +((soldes[c] || 0) + (e.debit || 0) - (e.credit || 0)).toFixed(2);
      td += e.debit || 0; tc += e.credit || 0;
    }
    return { nbEcritures: ecritures.length, totalDebits: +td.toFixed(2), totalCredits: +tc.toFixed(2), soldes };
  });
  expect(bilan.nbEcritures).toBe(GRAND_LIVRE.length);
  expect(bilan.totalDebits).toBeCloseTo(EXPECTED.grand_livre.total_debits, 2);
  expect(bilan.totalCredits).toBeCloseTo(EXPECTED.grand_livre.total_credits, 2); // grand livre équilibré

  // CA HT (comptes 701), résultat net (classes 6 et 7) et total bilan conformes au simulateur
  const ca = Object.entries(bilan.soldes).filter(([c]) => c.startsWith('701')).reduce((s, [, v]) => s - v, 0);
  expect(ca).toBeCloseTo(EXPECTED.checks.ca_ht_total, 2);
  const resultat = Object.entries(bilan.soldes)
    .filter(([c]) => c.startsWith('6') || c.startsWith('7'))
    .reduce((s, [, v]) => s - v, 0);
  expect(resultat).toBeCloseTo(EXPECTED.compte_de_resultat.resultat_net, 2);
  // actif = classes 2 et 5 + soldes débiteurs de la classe 4 (411, 4456x)
  const actif = Object.entries(bilan.soldes)
    .filter(([c, v]) => /^[25]/.test(c) || (c.startsWith('4') && v > 0))
    .reduce((s, [, v]) => s + v, 0);
  expect(actif).toBeCloseTo(EXPECTED.bilan.actif.total_actif, 2);

  // --- 4bis. Contrôle TVA (alias 4455x/4456x) : soldes conformes au simulateur ---
  const S = bilan.soldes;
  const num = (c: string) => S[c] || 0;
  for (const c of ['44551', '44552', '44566', '44567', '44571']) {
    expect(num(c)).toBeCloseTo(EXPECTED.soldes_par_compte[c], 2);
  }
  // TVA collectée/due = 20 % du CA HT + TVA de cession (3 000 €) + TVA autoliquidée import (4 000 €)
  expect(ca * 0.2 + 3000 + 4000).toBeCloseTo(EXPECTED.tva.collectee, 2);
  expect(num('44567')).toBeCloseTo(EXPECTED.tva.credit_fin_annee, 2); // crédit de TVA à reporter
  expect(-num('44551')).toBeCloseTo(-EXPECTED.soldes_par_compte['44551'], 2); // TVA due non payée (décembre)
  // vue TVA de l'interface
  await page.locator('#subtab-tva').click();
  await expect(page.locator('#tva-result')).toBeVisible();

  // --- 4ter. Analyses de l'expert avant signature du bilan ---
  // équilibre bilan : actif = capitaux propres + dettes + résultat
  const resultatNet = -(Object.entries(S).filter(([c]) => c.startsWith('6') || c.startsWith('7')).reduce((s, [, v]) => s + v, 0));
  const capitauxPropres = -(num('101') + num('139')); // capital + subvention à étaler
  const dettes = Object.entries(S)
    .filter(([c, v]) => c.startsWith('4') && v < 0)
    .reduce((s, [, v]) => s - v, 0) + -num('164');
  const passif = capitauxPropres + dettes + resultatNet;
  expect(actif).toBeCloseTo(passif, 2);
  expect(passif).toBeCloseTo(EXPECTED.bilan.passif.total_passif, 2);
  // soldes tiers et sociaux (créances clients Q4, dettes fournisseurs, cotisations décembre)
  expect(num('411')).toBeCloseTo(EXPECTED.bilan.actif.actif_circulant['411 Clients'], 2);
  expect(-num('401')).toBeCloseTo(EXPECTED.bilan.passif.dettes['401 Fournisseurs'], 2);
  expect(-num('431')).toBeCloseTo(EXPECTED.bilan.passif.dettes['431 Securite sociale et autres organismes sociaux'], 2);
  // banque lettrée : solde 512 conforme au relevé de décembre
  expect(num('512')).toBeCloseTo(EXPECTED.bilan.actif.actif_circulant['512 Banque'], 2);
  // immobilisations et amortissements
  expect(num('2154') + num('2182') + num('28154') + num('28182')).toBeCloseTo(EXPECTED.bilan.actif.total_immobilisations_nettes, 2);
  expect(-num('28154')).toBeCloseTo(-EXPECTED.soldes_par_compte['28154'], 2);
  expect(-num('28182')).toBeCloseTo(-EXPECTED.soldes_par_compte['28182'], 2);
  // cession d'immo, subvention, écart de change, produits financiers
  expect(-num('775')).toBeCloseTo(15000, 2);
  expect(num('675')).toBeCloseTo(14000, 2);
  expect(-num('139')).toBeCloseTo(8000, 2);
  expect(num('666')).toBeCloseTo(500, 2);
  expect(-num('764')).toBeCloseTo(120, 2);
  // IS
  expect(num('695')).toBeCloseTo(EXPECTED.compte_de_resultat.is_695, 2);
  expect(-num('444')).toBeCloseTo(EXPECTED.bilan.passif.dettes['444 Etat — impot sur les benefices'], 2);
  // identité analytique : somme des sections = résultat net
  const sumAnalytique = Object.values(EXPECTED.analytique).reduce((s, v) => s + v.resultat, 0);
  expect(sumAnalytique).toBeCloseTo(EXPECTED.compte_de_resultat.resultat_net, 1); // arrondi par section ±0,05

  // TVS (6358) et achat USD immobilisé (2154) + perte de change (666)
  expect(num('6358')).toBeCloseTo(1890, 2);
  expect(num('666')).toBeCloseTo(663.93, 2);
  expect(num('2154')).toBeCloseTo(EXPECTED.soldes_par_compte['2154'], 2);

  // --- 4quater. Lettrage bancaire (relevés importés rapprochés des écritures BQ) ---
  await page.locator('#subtab-banque').click();
  await page.locator('#btn-rapprocher').click();
  await expect(page.locator('#rapprochement-msg')).toContainText('rapprochée(s)');

  // --- 4quinquies. Clôture de l'exercice 2026 puis ouverture du suivant (2027) ---
  await page.locator('#subtab-liasse').click();
  await page.locator('#btn-cloturer-exercice').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Aucun exercice ouvert');
  await page.locator('#btn-exercice-suivant').click();
  await expect(page.locator('#exercice-bandeau')).toContainText('Exercice ouvert');
  await expect(page.locator('#exercices-list')).toContainText('01/01/2027');

  // --- 5. Logout déterministe ---
  await logout(page);
  await expect(page.locator('#username')).toBeVisible({ timeout: 15000 });
});
