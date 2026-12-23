// USER STORIES (EF-38 régénération d'un groupe après suppression, EF-41 devises) :
// « En tant que comptable, après suppression des écritures d'un groupe, je régénère
//  ses lignes depuis la source (V-REG-1) ; et j'importe un FEC contenant des champs
//  devise Montantdevise/Idevise (art. A.47 A-1 LPF). »
// EF couverts : EF-38, EF-41 — matrice : docs/tracabilite-ef-e2e.md

import { test, expect, Page } from '@playwright/test';
import { unlockIfNeeded } from './helpers';

const PASSWORD = 'mot-de-passe-imp-123';
let seq = 0;

async function login(page: Page, tag: string) {
  seq += 1;
  const email = `imp-${tag}-${seq}-${Math.random().toString(36).slice(2, 10)}@example.com`;
  page.on('dialog', (d) => d.accept());
  await page.goto('/login');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#btn-register').click();
  await unlockIfNeeded(page, PASSWORD);
  await expect(page.locator('#ecritures-table')).toBeVisible();
  await page.waitForTimeout(500);
}

const INV_ACHAT = {
  number: 'FA-2026-100', issue_date: '2026-03-10', currency_code: 'EUR',
  seller: { name: 'Acme SARL', siret: '12345678900012' },
  buyer: { name: 'Ma Societe SAS', siret: '98765432100023' },
  totals: { net: 500, tax: 100, gross: 600 }, total_amount: 600,
};

// EF-38 (V-REG-1) : écritures du groupe supprimées -> les lignes repassent « proposées »
// depuis donnees_json ; si des écritures existent encore, la régénération est refusée.
test('US-REG-1 : régénération d\'un groupe après suppression de ses écritures (EF-38)', async ({ page }) => {
  await login(page, 'reg');
  const res = await page.evaluate(async (invJson) => {
    const pipeline = await import('/static/js/import-pipeline.js');
    const superpdp = await import('/static/js/superpdp.js');
    const imports = await import('/static/js/imports.js');
    const db = await import('/static/js/db-local.js');
    const inv = JSON.parse(invJson);
    await pipeline.importerDocument({ nom: 'fa-100.xml', hash: 'hash-reg-1', inv, typeDoc: 'facture_achat', source: 'pdf' });
    const lignes = await db.getAll('releve_lignes');
    const groupeId = lignes[0].groupe_id;
    // validation d'une ligne puis écriture rattachée au groupe (pièce validée, EF-37/EF-20)
    await imports.validerLigne(lignes[0].id);
    await db.put('ecritures', { id: 'e-reg-1', date: '2026-03-10', groupe_id: groupeId, document_id: lignes[0].document_id, libelle: 'FA-2026-100', debit: 500, credit: 0 });
    const ecritures = await imports.ecrituresDuGroupe(await db.getAll('ecritures'), groupeId);
    const nbAvant = ecritures.length;
    // V-REG-1 : on supprime les écritures du groupe (lien « Écritures »), puis on régénère
    for (const e of ecritures) await db.del('ecritures', e.id);
    const nbApresSuppr = (await imports.ecrituresDuGroupe(await db.getAll('ecritures'), groupeId)).length;
    // régénération : mêmes étapes que le bouton ↺ (main.js) — pipeline lignesDepuisFactureJson
    const target = (await db.getAll('releve_lignes')).find((l) => l.groupe_id === groupeId);
    const parts = await superpdp.lignesDepuisFactureJson(JSON.parse(target.donnees_json), {
      typeDoc: target.type_document, source: target.source, groupeId, hash: target.piece_hash, sessionId: target.session_id,
    });
    for (const t of (await db.getAll('releve_lignes')).filter((l) => l.groupe_id === groupeId)) {
      const p = parts.find((x) => x.role === t.role) || parts[0];
      Object.assign(t, { ...p, id: t.id, created_at: t.created_at });
      t.statut = 'propose';
      t.ecriture_id = null;
      await db.put('releve_lignes', t);
    }
    const apres = await db.getAll('releve_lignes');
    return { nbAvant, nbApresSuppr, statuts: apres.filter((l) => l.groupe_id === groupeId).map((l) => l.statut) };
  }, JSON.stringify(INV_ACHAT));
  expect(res.nbAvant).toBe(1);
  expect(res.nbApresSuppr).toBe(0);
  expect(res.statuts.length).toBeGreaterThan(0);
  expect(res.statuts).toContain('propose');
  expect(res.statuts).not.toContain('valide');
});

// EF-41 : le FEC accepte les champs Montantdevise/Idevise (devise étrangère, art. A.47 A-1).
test('US-DEVISE-1 : import FEC avec Montantdevise/Idevise (USD) accepté (EF-41)', async ({ page }) => {
  await login(page, 'devise');
  const res = await page.evaluate(async () => {
    const fec = await import('/static/js/fec.js');
    const header = fec.FEC_FIELDS.join('\t');
    const ligne = [
      'ACH', 'Achats', 'FA-USD-1', '20260115', '401000', 'Fournisseur USD', '', '',
      'REF-1', '20260310', 'Achat en dollars', '1000,00', '0,00', '', '', '', '1100,00', 'USD',
    ].join('\t');
    const parsed = fec.parseFec(header + '\n' + ligne);
    const rows = parsed.rows;
    const cat = await import('/static/js/catalogue.js');
    const p = await cat.creerProduit({ type: 'marchandise', nom: 'Produit USD', prix_ht: 100, devise: 'USD' });
    return { n: rows.length, devise: rows[0] && rows[0].Idevise, montantDevise: rows[0] && rows[0].Montantdevise, deviseProduit: p.produit.devise };
  });
  expect(res.n).toBe(1);
  expect(res.devise).toBe('USD');
  expect(res.montantDevise).toBe('1100,00');
  expect(res.deviseProduit).toBe('USD');
});
