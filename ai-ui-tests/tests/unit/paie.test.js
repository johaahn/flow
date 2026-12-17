import { describe, it, expect } from 'vitest';

const { calculerPaie, dsnXml } = await import('../../../app/static/js/paie.js');

describe('paie.js — paie simplifiée + DSN', () => {
  it('calcule net et charges, et produit des écritures équilibrées', () => {
    const p = calculerPaie({ salaireBrut: 3000, tauxSalarial: 0.22, tauxPatronal: 0.42 });
    expect(p.salaire_brut).toBe(3000);
    expect(p.charges_salariales).toBe(660);
    expect(p.charges_patronales).toBe(1260);
    expect(p.net_a_payer).toBe(2340);
    const debit = p.ecritures.reduce((s, e) => s + e.debit, 0);
    const credit = p.ecritures.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit); // écritures équilibrées
    expect(p.ecritures.map((e) => e.compte)).toEqual(['641000', '645000', '421000', '437000']);
  });

  it('génère un résumé DSN XML', () => {
    const p = calculerPaie({ salaireBrut: 3000 });
    const xml = dsnXml(p, { siren: '123456789', societe: 'Ma Société', periode: '2026-06' });
    expect(xml).toContain('type="paie"');
    expect(xml).toContain('periode="2026-06"');
    expect(xml).toContain('siren="123456789"');
    expect(xml).toContain('net_a_payer="2340.00"');
  });
});
