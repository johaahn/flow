import { describe, it, expect } from 'vitest';

import {
  DPI_MAX, A4_PX, TAILLE_MAX_STOCKAGE, TAILLE_MAX_LLM,
  estImage, estPdf, dimensionsCible, normaliserPourLlm, normaliserPiecePourStockage,
} from '../../../app/static/js/image-norm.js';

describe('image-norm — constantes EF-67', () => {
  it('DPI max = dpi des ebooks (150), A4 à 150 dpi = 1240x1754', () => {
    expect(DPI_MAX).toBe(150);
    expect(A4_PX).toEqual({ w: 1240, h: 1754 });
    expect(TAILLE_MAX_STOCKAGE).toBe(1 * 1024 * 1024);
    expect(TAILLE_MAX_LLM).toBe(2 * 1024 * 1024);
  });
});

describe('image-norm — estImage / estPdf', () => {
  it('reconnaît les extensions et types MIME', () => {
    expect(estImage('scan.PNG')).toBe(true);
    expect(estImage('photo.jpg')).toBe(true);
    expect(estImage('photo.jpeg', '')).toBe(true);
    expect(estImage('img.webp')).toBe(true);
    expect(estImage('doc', 'image/png')).toBe(true);
    expect(estImage('releve.pdf')).toBe(false);
    expect(estPdf('releve.pdf')).toBe(true);
    expect(estPdf('doc', 'application/pdf')).toBe(true);
    expect(estPdf('photo.png')).toBe(false);
  });
});

describe('image-norm — dimensionsCible (plafond A4 à 150 dpi, ratio conservé)', () => {
  it('ne grossit jamais', () => {
    expect(dimensionsCible(800, 600)).toEqual({ width: 800, height: 600, reduit: false });
  });
  it('réduit une image plus grande que A4 en conservant le ratio', () => {
    const r = dimensionsCible(2480, 3508); // A4 à 300 dpi
    expect(r.reduit).toBe(true);
    expect(r.width).toBe(1240);
    expect(r.height).toBe(1754);
  });
  it('plafonne la largeur seule si besoin (image très panoramique)', () => {
    const r = dimensionsCible(5000, 1000);
    expect(r.width).toBe(1240);
    expect(r.height).toBe(248);
    expect(r.reduit).toBe(true);
  });
  it('plafonne la hauteur seule si besoin (image très verticale)', () => {
    const r = dimensionsCible(1000, 5000);
    expect(r.height).toBe(1754);
    expect(r.width).toBe(351);
  });
  it('dimensions nulles -> 0', () => {
    expect(dimensionsCible(0, 0).width).toBe(0);
  });
});

describe("image-norm — normaliserPourLlm (limite d'octets avant injection LLM)", () => {
  it('laisse passer un blob sous la limite LLM tel quel', async () => {
    const b = new Blob([new Uint8Array(1024)], { type: 'image/png' });
    expect(await normaliserPourLlm(b, 'image/png')).toBe(b);
  });
  it('laisse un PDF au-delà de la limite tel quel (rendu serveur déjà plafonné)', async () => {
    const b = new Blob([new Uint8Array(TAILLE_MAX_LLM + 1)], { type: 'application/pdf' });
    expect(await normaliserPourLlm(b, 'application/pdf')).toBe(b);
  });
});

describe('image-norm — normaliserPiecePourStockage (plafond de stockage)', () => {
  it('refuse un PDF supérieur au plafond de stockage', async () => {
    const f = { name: 'gros.pdf', type: 'application/pdf', size: TAILLE_MAX_STOCKAGE + 1 };
    await expect(normaliserPiecePourStockage(f)).rejects.toThrow(/trop volumineuse/);
  });
  it('accepte un PDF sous le plafond sans le modifier', async () => {
    const f = { name: 'releve.pdf', type: 'application/pdf', size: 1024 };
    const r = await normaliserPiecePourStockage(f);
    expect(r.blob).toBe(f);
    expect(r.reduit).toBe(false);
    expect(r.typeMime).toBe('application/pdf');
  });
});
