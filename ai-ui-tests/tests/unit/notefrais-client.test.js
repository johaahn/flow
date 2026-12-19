// Tests unitaires MVP client — notes de frais par photo/import (EF-58, V-NF-1/2/3).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import { soumettreNoteFrais, listerNotesFrais, validerNoteFrais, ocrPhotoNoteFrais } from '../../../app/static/js/notefrais.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.notesfrais = [];
  stores.comptes = [
    { id: 1, numero: '606400' }, { id: 2, numero: '445660' }, { id: 3, numero: '421000' },
  ];
  stores.journaux = [{ id: 10, code: 'ACH' }];
  stores.exercices = [{ id: 100, date_debut: '2026-01-01', date_fin: '2026-12-31' }];
  stores.ecritures = [];
  stores.tiers = [{ id: 7, type: 'salarie', nom: 'Jean', compte_aux: '421000' }];
});

describe('EF-58 notes de frais (V-NF-1/3)', () => {
  it('soumet une note depuis une photo (hash) avec champs OCR extraits', async () => {
    const r = await soumettreNoteFrais({
      photoHash: 'abc123',
      ocr: { montant_ttc: 25.5, tva_taux: 10, date: '2026-03-10', categorie: 'Repas' },
      tiers_id: 7,
    });
    expect(r.note.statut).toBe('propose');
    expect(r.note.montant_ttc).toBe(25.5);
    expect(r.note.categorie).toBe('Repas');
  });
  it('rejette le doublon photo (même hash SHA-256) (V-NF-3)', async () => {
    await soumettreNoteFrais({ photoHash: 'deadbeef', montant_ttc: 10 });
    const r = await soumettreNoteFrais({ photoHash: 'deadbeef', montant_ttc: 10 });
    expect(r.error).toMatch(/doublon/);
  });
  it('exige une photo ou un hash', async () => {
    expect((await soumettreNoteFrais({})).error).toMatch(/photo/);
  });
});

describe('EF-58 OCR mocké (proxy /api/banque/ocr)', () => {
  it('ocrPhotoNoteFrais agrège les lignes reconnues (fetch mocké)', async () => {
    const fetchMock = async (url, opts) => ({
      ok: true,
      json: async () => ({
        ok: true,
        lignes: [
          { source: 'recu.png', date: '2026-03-10', libelle: 'Repas client', montant: 25.5 },
          { source: 'recu.png', date: '2026-03-10', libelle: 'Taxi', montant: 12 },
        ],
      }),
    });
    const ocr = await ocrPhotoNoteFrais({ name: 'recu.png' }, fetchMock);
    expect(ocr.montant_ttc).toBe(37.5);
    expect(ocr.categorie).toBe('Repas client');
    expect(ocr.date).toBe('2026-03-10');
  });
  it('ocrPhotoNoteFrais retourne null si le moteur est indisponible (501)', async () => {
    const fetchMock = async () => ({ ok: false, status: 501, json: async () => ({ ok: false, error: 'indisponible' }) });
    expect(await ocrPhotoNoteFrais({ name: 'recu.png' }, fetchMock)).toBeNull();
  });
  it('soumettreNoteFrais avec photoFile utilise l\'OCR mocké quand aucun ocr fourni', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const file = new File([bytes], 'recu.png', { type: 'image/png' });
    const fetchMock = async () => ({
      ok: true,
      json: async () => ({ ok: true, lignes: [{ source: 'recu.png', date: '2026-03-11', libelle: 'Hôtel', montant: 90 }] }),
    });
    const r = await soumettreNoteFrais({ photoFile: file, fetchImpl: fetchMock });
    expect(r.note.montant_ttc).toBe(90);
    expect(r.note.categorie).toBe('Hôtel');
    expect(r.note.photo_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('EF-58 validation -> écritures (V-NF-2)', () => {
  it('génère charge 6xx + TVA 4456 au débit, crédit 421', async () => {
    const { note } = await soumettreNoteFrais({ photoHash: 'h1', montant_ttc: 110, tva_taux: 10, date: '2026-03-10', tiers_id: 7 });
    const r = await validerNoteFrais(note.id);
    expect(r.note.statut).toBe('valide');
    const e = stores.ecritures;
    const charge = e.find((x) => x.compte_id === 1);
    const tva = e.find((x) => x.compte_id === 2);
    const remb = e.find((x) => x.compte_id === 3);
    expect(charge.debit).toBe(100); // HT
    expect(tva.debit).toBe(10);
    expect(remb.credit).toBe(110);
    expect((await validerNoteFrais(note.id)).error).toMatch(/traitée/);
  });
});
