// USER STORIES (EF-19 pipeline Documents OCR→LLM→brouillons, EF-20 lien document↔écriture) :
// « En tant que comptable, j'importe un document (OCR/LLM) : il est stocké, les lignes
//  sont proposées, un réimport est marqué duplicata, et chaque écriture reste liée
import { unlockIfNeeded } from './helpers';
//  à sa pièce. »
// EF couverts : EF-19, EF-20, EF-21 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';

const PASSWORD = 'mot-de-passe-doc-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `doc-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

// EF-19 : import d'un document -> lignes proposées ; même hash -> duplicata (EF-21).
test('US-DOC-OCR-1 : import document -> lignes proposées, réimport -> duplicata (EF-19, EF-21)', async ({ page }) => {
  await login(page, 'ocr');
  const res = await page.evaluate(async () => {
    const pipeline = await import('/static/js/import-pipeline.js');
    const db = await import('/static/js/db-local.js');
    const inv = {
      number: 'FA-2026-042', issue_date: '2026-03-10', currency_code: 'EUR',
      seller: { name: 'Acme SARL', siret: '12345678900012' },
      buyer: { name: 'Ma Societe SAS', siret: '98765432100023' },
      totals: { net: 1000, tax: 200, gross: 1200 }, total_amount: 1200,
    };
    const r1 = await pipeline.importerDocument({
      nom: 'facture-acme.xml', hash: 'hash-abc-123', inv, typeDoc: 'facture_achat', source: 'pdf',
    });
    const lignes1 = await db.getAll('releve_lignes');
    // EF-21 : le duplicata est détecté via le hash des ÉCRITURES existantes (pièce déjà validée)
    await db.put('ecritures', { id: 'e-dup', date: '2026-03-10', piece_hash: 'hash-abc-123', libelle: 'FA-2026-042', debit: 1000, credit: 0 });
    const r2 = await pipeline.importerDocument({
      nom: 'facture-acme.xml', hash: 'hash-abc-123', inv, typeDoc: 'facture_achat', source: 'pdf',
    });
    const lignes2 = await db.getAll('releve_lignes');
    return { n1: lignes1.length, statuts1: lignes1.map((l) => l.statut), n2: lignes2.length, statuts2: lignes2.map((l) => l.statut) };
  });
  expect(res.n1).toBeGreaterThan(0);
  expect(res.statuts1).toContain('propose');
  expect(res.n2).toBeGreaterThan(res.n1);
  expect(res.statuts2.filter((s) => s === 'duplicata').length).toBeGreaterThan(0);
  // la vue Documents existe et expose le pipeline (bouton Analyser + table)
  await page.locator('#tab-traitement').click();
  await page.locator('#subtab-documents').click();
  await expect(page.locator('#sub-documents')).toBeVisible();
  await expect(page.locator('#btn-doc-analyser')).toBeVisible();
  await expect(page.locator('#doc-table')).toBeVisible();
});

// EF-20 : une écriture peut être liée à un document (pièce jointe) et retrouvée via ecrituresLiees.
test('US-DOC-LIEN-1 : lien document ↔ écriture retrouvé par ecrituresLiees (EF-20)', async ({ page }) => {
  await login(page, 'lien');
  const res = await page.evaluate(async () => {
    const store = await import('/static/js/documents-store.js');
    const db = await import('/static/js/db-local.js');
    const { document } = await store.ajouterDocument({ filename: 'recu.pdf', fournisseur: 'Bureau+', hash: 'hash-xyz', contenu: null });
    const compteId = 'c-606';
    await db.put('ecritures', { id: 'e1', date: '2026-03-10', compte_id: compteId, libelle: 'Achat', debit: 100, credit: 0, document_id: document.id, piece_hash: 'hash-xyz' });
    const liees = await store.ecrituresLiees(compteId);
    const memeFourn = await store.documentsDuFournisseur('Bureau+');
    return { nbLiees: liees.length, idDoc: liees[0] && liees[0].document_id, nbDocs: memeFourn.length };
  });
  expect(res.nbLiees).toBe(1);
  expect(res.idDoc).toBeTruthy();
  expect(res.nbDocs).toBe(1);
});
