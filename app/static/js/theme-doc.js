// EF-64 / EF-65 — personnalisation des PDF devis/factures (100 % côté client,
// chiffrés dans le blob de synchro comme tous les stores locaux).
// - thème : couleur principale (hex #RRGGBB) + police (liste préétablie, polices système)
// - logo : PNG/JPEG/SVG, ≤ 500 Ko, stocké en dataURL dans le store `logos`

import { getAll, put } from './db-local.js';

export const POLICES = ['helvetica', 'times', 'courier'];
export const POLICE_LABELS = { helvetica: 'Sans-serif (Helvetica)', times: 'Serif (Times)', courier: 'Monospace (Courier)' };
export const COULEUR_DEFAUT = '#1f2937';
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml'];
export const LOGO_TAILLE_MAX = 500 * 1024;

export function validerCouleur(c) {
  return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
}

export function couleurVersRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export async function getThemeDoc() {
  const rows = await getAll('theme_doc');
  return rows[0] || { id: 'default', couleur: COULEUR_DEFAUT, police: 'helvetica' };
}

// Retourne { ok } ou { error } — jamais d'exception silencieuse.
export async function saveThemeDoc({ couleur, police }) {
  if (!validerCouleur(couleur)) return { error: 'Couleur invalide (format #RRGGBB attendu)' };
  if (!POLICES.includes(police)) return { error: 'Police non supportée' };
  await put('theme_doc', { id: 'default', couleur, police });
  return { ok: true };
}

export async function getLogo() {
  const rows = await getAll('logos');
  return rows[0] || null;
}

// file : objet File du navigateur. Retourne { ok, logo } ou { error }.
export async function saveLogo(file) {
  if (!file) return { error: 'Aucun fichier' };
  if (!LOGO_TYPES.includes(file.type)) {
    return { error: 'Type non accepté (PNG, JPEG ou SVG uniquement)' };
  }
  if (file.size > LOGO_TAILLE_MAX) {
    return { error: `Logo trop volumineux (max ${LOGO_TAILLE_MAX / 1024} Ko)` };
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('lecture du fichier'));
    r.readAsDataURL(file);
  });
  const logo = { id: 'logo', nom: file.name, type: file.type, taille: file.size, data: dataUrl };
  await put('logos', logo);
  return { ok: true, logo };
}

export async function deleteLogo() {
  const { del } = await import('./db-local.js');
  const rows = await getAll('logos');
  for (const r of rows) await del('logos', r.id);
  return { ok: true };
}

export function dataUrlToBytes(dataUrl) {
  const b64 = dataUrl.split(',')[1] || '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Dimensions d'une image PNG/JPEG à partir de ses octets (pour le placement PDF).
export function imageDimensions(type, bytes) {
  if (type === 'image/png') {
    return {
      width: (bytes[16] << 24 | bytes[17] << 16 | bytes[18] << 8 | bytes[19]) >>> 0,
      height: (bytes[20] << 24 | bytes[21] << 16 | bytes[22] << 8 | bytes[23]) >>> 0,
    };
  }
  if (type === 'image/jpeg') {
    let pos = 2;
    while (pos + 9 < bytes.length) {
      if (bytes[pos] !== 0xff) { pos++; continue; }
      const marker = bytes[pos + 1];
      const len = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (bytes[pos + 5] << 8) | bytes[pos + 6], width: (bytes[pos + 7] << 8) | bytes[pos + 8] };
      }
      pos += 2 + len;
    }
  }
  return { width: 100, height: 100 };
}
