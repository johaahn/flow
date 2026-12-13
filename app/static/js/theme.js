// EF-15 : gestion de thème clair/sombre (persistance + préférence système)
// + calcul du ratio de contraste WCAG 2.2 (SC 1.4.3 / 1.4.11).

export const THEMES = ['clair', 'sombre'];
const KEY = 'flow-theme';

export function resolveTheme(saved, systemPrefersDark) {
  if (saved === 'clair' || saved === 'sombre') return saved;
  return systemPrefersDark ? 'sombre' : 'clair';
}

export function getSavedTheme() {
  try {
    return localStorage.getItem(KEY);
  } catch (e) {
    return null;
  }
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch (e) { /* stockage indisponible */ }
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  saveTheme(theme);
}

export function toggleTheme() {
  const current = document.documentElement.dataset.theme === 'sombre' ? 'sombre' : 'clair';
  const next = current === 'sombre' ? 'clair' : 'sombre';
  applyTheme(next);
  return next;
}

// --- Contraste WCAG 2.2 ---

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hex1, hex2) {
  const l1 = luminance(hex1);
  const l2 = luminance(hex2);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
