import { describe, it, expect } from 'vitest';

const { calculerCfeCvae, cfeXml, cvaeXml } = await import('../../../app/static/js/cfe.js');

const comptes = [
  { id: 1, numero: '211000', libelle: 'Terrain' },
  { id: 2, numero: '215000', libelle: 'Matériel' },
  { id: 3, numero: '707000', libelle: 'Ventes' },
];

const ex = { date_debut: '2026-01-01', date_fin: '2026-12-31' };

describe('cfe.js — CFE (1447) / CVAE (1335)', () => {
  it('calcule la CFE depuis la base immo (classe 2) et le taux saisi', () => {
    const ecritures = [
      { date: '2026-03-01', compte_id: 1, debit: 100000, credit: 0 },
      { date: '2026-04-01', compte_id: 2, debit: 50000, credit: 0 },
      { date: '2026-05-01', compte_id: 3, credit: 600000, debit: 0 }, // CA 600k
    ];
    const r = calculerCfeCvae(ecritures, comptes, ex, { tauxCfe: 0.02 });
    expect(r.base_immo).toBe(150000);
    expect(r.cfe).toBe(3000);
    expect(r.ca_ht).toBe(600000);
    expect(r.cvae).toBe(1500); // (600000 - 500000) * 1,5 %
  });

  it('pas de CVAE sous 500 000 € de CA ; écritures hors exercice ignorées', () => {
    const ecritures = [
      { date: '2026-06-01', compte_id: 3, credit: 400000, debit: 0 },
      { date: '2025-06-01', compte_id: 1, debit: 999999, credit: 0 }, // N-1
    ];
    const r = calculerCfeCvae(ecritures, comptes, ex, { tauxCfe: 0.02 });
    expect(r.base_immo).toBe(0);
    expect(r.ca_ht).toBe(400000);
    expect(r.cvae).toBe(0);
  });

  it('génère les XML 1447-CFE et 1335-CVAE', () => {
    const r = calculerCfeCvae([], comptes, ex, {});
    expect(cfeXml(r, { siren: '123456789' })).toContain('numero="1447-CFE"');
    expect(cvaeXml(r, { siren: '123456789' })).toContain('numero="1335-CVAE"');
  });
});
