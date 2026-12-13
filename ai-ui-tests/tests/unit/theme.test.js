import { describe, it, expect } from 'vitest';
import {
  resolveTheme,
  contrastRatio,
  luminance,
} from '../../../app/static/js/theme.js';

describe('resolveTheme (EF-15)', () => {
  it('le choix enregistré prime sur le système', () => {
    expect(resolveTheme('sombre', false)).toBe('sombre');
    expect(resolveTheme('clair', true)).toBe('clair');
  });

  it('sans choix enregistré, suit prefers-color-scheme', () => {
    expect(resolveTheme(null, true)).toBe('sombre');
    expect(resolveTheme(null, false)).toBe('clair');
    expect(resolveTheme('invalide', true)).toBe('sombre');
  });
});

describe('contraste WCAG 2.2 (EF-15)', () => {
  // Palettes définies dans style.css (:root clair / [data-theme='sombre'])
  const palettes = {
    clair: { fg: '#1a1a2e', bg: '#f6f7f9', accent: '#3b5bdb', btnText: '#ffffff', card: '#ffffff', border: '#dee2e6' },
    sombre: { fg: '#e8eaf0', bg: '#14161c', accent: '#7aa2ff', btnText: '#14161c', card: '#1e2230', border: '#333a4d' },
  };

  it('ratio de contraste calcul correctement (noir/blanc = 21:1)', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
  });

  for (const [name, p] of Object.entries(palettes)) {
    it(`thème ${name} : texte/fond >= 4.5:1 (SC 1.4.3)`, () => {
      expect(contrastRatio(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.fg, p.card)).toBeGreaterThanOrEqual(4.5);
    });

    it(`thème ${name} : bouton (texte/accent) >= 4.5:1`, () => {
      expect(contrastRatio(p.btnText, p.accent)).toBeGreaterThanOrEqual(4.5);
    });

    it(`thème ${name} : séparations visibles (fg/border) >= 3:1 (SC 1.4.11)`, () => {
      expect(contrastRatio(p.fg, p.border)).toBeGreaterThanOrEqual(3);
    });
  }
});
