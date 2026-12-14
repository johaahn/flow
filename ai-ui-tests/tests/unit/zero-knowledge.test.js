import { describe, it, expect } from 'vitest';
import { parseFecFlat, parseFec, fecKey } from '../../../app/static/js/fec.js';
import { grandLivre, compteResultat, plaquetteBilan, tva, impotSocietes } from '../../../app/static/js/traitements.js';
import { deriveKey, encryptJson, decryptJson, sha256B64 } from '../../../app/static/js/crypto-client.js';

// --- Crypto client (zéro connaissance) ---

describe('crypto-client (Web Crypto)', () => {
  it('dérive une clé AES-256 depuis mot de passe + sel, puis chiffre/déchiffre', async () => {
    const key = await deriveKey('password123', 'c2FsdC1wdWJsaWMtMTIzNA==');
    const secret = { ecritures: [{ libelle: 'SECRET', debit: 42 }] };
    const blob = await encryptJson(key, secret);
    expect(blob).not.toContain('SECRET');
    const back = await decryptJson(key, blob);
    expect(back).toEqual(secret);
  });

  it('une mauvaise clé ne déchiffre pas', async () => {
    const k1 = await deriveKey('password123', 'c2FsdC1wdWJsaWMtMTIzNA==');
    const k2 = await deriveKey('autre-mot-de-passe', 'c2FsdC1wdWJsaWMtMTIzNA==');
    const blob = await encryptJson(k1, { a: 1 });
    await expect(decryptJson(k2, blob)).rejects.toThrow();
  });

  it('sha256B64 est déterministe', async () => {
    expect(await sha256B64('x')).toBe(await sha256B64('x'));
  });
});

// --- Parse FEC côté client ---

describe('parseFec (flat)', () => {
  it('parse un fichier à plat tabulé (18 champs)', () => {
    const header = ['JournalCode','JournalLib','EcritureNum','EcritureDate','CompteNum','CompteLib','CompAuxNum','CompAuxLib','PieceRef','PieceDate','EcritureLib','Debit','Credit','EcritureLet','DateLet','ValidDate','Montantdevise','Idevise'].join('\t');
    const line = ['VTE','Ventes','VTE001','20260315','707000','Ventes','','','','','Vente mars','0,00','1000,00','','','20260331','',''].join('\t');
    const { rows, error } = parseFecFlat(header + '\n' + line);
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0].CompteNum).toBe('707000');
    expect(rows[0].Credit).toBe('1000,00');
  });

  it('parseFec détecte le XML (navigateur uniquement — DOMParser)', () => {
    if (typeof DOMParser === 'undefined') return; // hors navigateur : couvert par les tests E2E
    const xml = `<?xml version="1.0"?><comptabilite><exercice><journal><JournalCode>AC</JournalCode><JournalLib>Achats</JournalLib><ecriture><EcritureNum>A1</EcritureNum><EcritureDate>2026-01-10</EcritureDate><EcritureLib>Achat</EcritureLib><ligne><CompteNum>606400</CompteNum><Debit>50.00</Debit><Credit>0.00</Credit></ligne></ecriture></journal></exercice></comptabilite>`;
    const { rows, error } = parseFec(xml);
    expect(error).toBeNull();
    expect(rows[0].CompteNum).toBe('606400');
    expect(rows[0].JournalCode).toBe('AC');
  });

  it('fecKey est stable pour le dédup', () => {
    const r = { JournalCode: 'V', EcritureNum: '1', CompteNum: '707', Debit: '0', Credit: '10,00', EcritureLib: 'X' };
    expect(fecKey(r)).toBe(fecKey({ ...r }));
  });
});

// --- Traitements comptables locaux ---

const comptes = [
  { id: 1, numero: '707000', libelle: 'Ventes' },
  { id: 2, numero: '606400', libelle: 'Achats' },
  { id: 3, numero: '445700', libelle: 'TVA collectée' },
  { id: 4, numero: '445660', libelle: 'TVA déductible' },
  { id: 5, numero: '512000', libelle: 'Banque' },
];
const journaux = [{ id: 1, code: 'VTE', libelle: 'Ventes' }];
const ecritures = [
  { id: 1, date: '2026-03-01', journal_id: 1, compte_id: 1, libelle: 'Vente', debit: 0, credit: 1000, etat: 'valide' },
  { id: 2, date: '2026-03-01', journal_id: 1, compte_id: 5, libelle: 'Vente', debit: 1000, credit: 0, etat: 'valide' },
  { id: 3, date: '2026-03-02', journal_id: 1, compte_id: 2, libelle: 'Achat', debit: 300, credit: 0, etat: 'valide' },
  { id: 4, date: '2026-03-02', journal_id: 1, compte_id: 3, libelle: 'TVA', debit: 0, credit: 60, etat: 'valide' },
  { id: 5, date: '2026-03-02', journal_id: 1, compte_id: 4, libelle: 'TVA', debit: 20, credit: 0, etat: 'valide' },
];

describe('traitements locaux', () => {
  it('grand livre solde par compte', () => {
    const gl = grandLivre(ecritures, comptes, journaux);
    const c707 = gl.find((g) => g.compte === '707000');
    expect(c707.credit).toBe(1000);
    expect(c707.solde).toBe(-1000);
  });

  it('compte de résultat : produits - charges', () => {
    const cr = compteResultat(ecritures, comptes);
    expect(cr.produits).toBe(1000);
    expect(cr.charges).toBe(300);
    expect(cr.resultat).toBe(700);
  });

  it('plaquette bilan : actif (banque + TVA déductible), passif (TVA collectée)', () => {
    const b = plaquetteBilan(ecritures, comptes);
    expect(b.actif).toBe(1020); // banque 1000 + TVA déductible 20
    expect(b.passif).toBe(60); // TVA collectée 60
  });

  it('TVA à payer = collectée - déductible', () => {
    const t = tva(ecritures, comptes);
    expect(t.tva_collectee).toBe(60);
    expect(t.tva_deductible).toBe(20);
    expect(t.tva_a_payer).toBe(40);
  });

  it('IS : taux réduit 15% jusqu\'à 42 500 € puis 25%', () => {
    expect(impotSocietes(10000).is).toBe(1500);
    expect(impotSocietes(100000).is).toBeCloseTo(42500 * 0.15 + 57500 * 0.25);
    expect(impotSocietes(-5).is).toBe(0);
  });
});
