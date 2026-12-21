import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js)
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

// Mock de la normalisation EF-67 : on simule une image réduite au stockage/LLM
const normCalls = [];
vi.mock('../../../app/static/js/image-norm.js', () => ({
  estImage: (n, t = '') => /\.(png|jpe?g|webp)$/i.test(n || '') || /^image\//.test(t || ''),
  estPdf: (n, t = '') => /\.pdf$/i.test(n || '') || t === 'application/pdf',
  normaliserPiecePourStockage: async (f) => {
    normCalls.push({ phase: 'stockage', name: f.name, size: f.size });
    return { blob: new Blob(['REDUIT'], { type: 'image/jpeg' }), typeMime: 'image/jpeg', width: 1240, height: 1754, reduit: true };
  },
  normaliserPourLlm: async (blob, mime) => {
    normCalls.push({ phase: 'llm', size: blob.size, mime });
    return new Blob(['POUR-LLM'], { type: mime });
  },
}));

import { importerFichiers } from '../../../app/static/js/import-pipeline.js';

function fakeFile(name, size, type) {
  return {
    name, type, size,
    arrayBuffer: async () => new Uint8Array(size).buffer,
    text: async () => '',
  };
}

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.ecritures = [];
  stores.comptes = [];
  stores.sessions_import = [];
  stores.releve_lignes = [];
  stores.releves_mensuels = [];
  stores.actions_proposees = [];
  stores.apprentissage = [];
  normCalls.length = 0;
});

describe('import-pipeline EF-67 — images acceptées et normalisées', () => {
  it('accepte une image PNG : normalisée au stockage ET avant OCR/LLM, puis stockée avec type_mime', async () => {
    const fetchImpl = vi.fn(async (url, opts) => {
      const f = opts.body.get('files');
      expect(url).toBe('/api/banque/ocr');
      expect(await f.text()).toBe('POUR-LLM'); // blob réduit envoyé au proxy, pas l'original
      return { ok: true, json: async () => ({ ok: true, lignes: [{ source: 'scan.png', date: '2026-01-10', libelle: 'Essence', montant: -50 }] }) };
    });
    const r = await importerFichiers([fakeFile('scan.png', 9 * 1024 * 1024, 'image/png')], { typeDoc: 'note_frais', source: 'pdf', fetchImpl });
    expect(r.nb).toBeGreaterThan(0);
    expect(normCalls.map((c) => c.phase)).toEqual(['stockage', 'llm']);
    const doc = stores.documents[0];
    expect(doc.type_mime).toBe('image/jpeg');
    expect(doc.reduit).toBe(true);
    expect(doc.width).toBe(1240);
    // contenu stocké = version réduite, pas l'original
    expect(new TextDecoder().decode(doc.contenu)).toBe('REDUIT');
  });

  it('ignore les fichiers non supportés (ex. .txt)', async () => {
    const fetchImpl = vi.fn();
    const r = await importerFichiers([fakeFile('notes.txt', 10, 'text/plain')], { typeDoc: 'note_frais', fetchImpl });
    expect(r.session).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
