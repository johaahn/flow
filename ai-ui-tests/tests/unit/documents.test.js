import { describe, it, expect } from 'vitest';
import { grandLivreXml, compteResultatXml, plaquetteXml, cerfaXml, documentTexte } from '../../../app/static/js/documents.js';
import { buildPdf } from '../../../app/static/js/pdf.js';

const comptes = [
  { id: 1, numero: '707000', libelle: 'Ventes' },
  { id: 2, numero: '606400', libelle: 'Achats' },
  { id: 3, numero: '512000', libelle: 'Banque' },
];
const journaux = [{ id: 1, code: 'VTE', libelle: 'Ventes' }];
const ecritures = [
  { id: 1, date: '2026-03-01', journal_id: 1, compte_id: 1, libelle: 'Vente', debit: 0, credit: 1000, etat: 'valide' },
  { id: 2, date: '2026-03-02', journal_id: 1, compte_id: 2, libelle: 'Achat', debit: 300, credit: 0, etat: 'valide' },
  { id: 3, date: '2026-03-02', journal_id: 1, compte_id: 3, libelle: 'Règlement', debit: 700, credit: 0, etat: 'valide' },
];
const meta = { siren: '123456789', societe: 'Ma Société' };

describe('documents comptables (XML)', () => {
  it('grand livre : solde par compte en XML', () => {
    const xml = grandLivreXml(ecritures, comptes, journaux, meta);
    expect(xml).toContain('<grand-livre');
    expect(xml).toContain('siren="123456789"');
    expect(xml).toContain('solde compte="707000"');
    expect(xml).toContain('solde="-1000.00"');
  });

  it('compte de résultat : résultat = produits - charges', () => {
    const xml = compteResultatXml(ecritures, comptes, meta);
    expect(xml).toContain('produits total="1000.00"');
    expect(xml).toContain('charges total="300.00"');
    expect(xml).toContain('resultat valeur="700.00"');
  });

  it('plaquette : actif/passif + CR', () => {
    const xml = plaquetteXml(ecritures, comptes, meta);
    expect(xml).toContain('actif total="700.00"'); // banque 700
    expect(xml).toContain('resultat="700.00"');
  });

  it('cerfa 2065 : IS à 15% sous 42 500 €', () => {
    const xml = cerfaXml('2065', ecritures, comptes, meta);
    expect(xml).toContain('formulaire numero="2065"');
    expect(xml).toContain('montant="105.00"'); // 700 * 15%
  });

  it('cerfa 2052/2053 : charges et produits', () => {
    const c2052 = cerfaXml('2052', ecritures, comptes, meta);
    expect(c2052).toContain('code="60"');
    expect(c2052).toContain('montant="300.00"');
    const c2053 = cerfaXml('2053', ecritures, comptes, meta);
    expect(c2053).toContain('code="70"');
    expect(c2053).toContain('montant="1000.00"');
  });
});

describe('pdf.js (générateur PDF pur JS)', () => {
  it('produit un PDF valide avec xref', () => {
    const bytes = buildPdf('Test', ['ligne 1', 'ligne 2']);
    const head = new TextDecoder().decode(bytes.slice(0, 8));
    const tail = new TextDecoder().decode(bytes.slice(-6));
    expect(head).toBe('%PDF-1.4');
    expect(tail.trim()).toBe('%%EOF');
    const all = new TextDecoder().decode(bytes);
    expect(all).toContain('xref');
    expect(all).toContain('/Type /Catalog');
    expect(all).toContain('ligne 1');
  });
});

describe('documentTexte', () => {
  it('grand livre en lignes texte', () => {
    const lignes = documentTexte('grand-livre', ecritures, comptes, journaux, meta);
    expect(lignes.join('\n')).toContain('Compte 707000');
    expect(lignes.join('\n')).toContain('Vente');
  });
});
