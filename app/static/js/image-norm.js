// EF-67 : normalisation des pièces justificatives (PDF / PNG / JPG) côté client.
// - DPI max = celui des ebooks (150 dpi) -> dimensions max = A4 à 150 dpi (1240x1754 px)
// - taille max = A4 multipage ; au stockage, l'image est réduite si elle dépasse
//   le plafond (dimensions A4 ou plafond d'octets) ;
// - avant injection LLM/OCR, l'image est encore réduite si la limite d'octets LLM
//   est dépassée (le rendu serveur des PDF est déjà plafonné : vision.py
//   RENDER_DPI=150, MAX_PAGES=5).

export const DPI_MAX = 150; // dpi des ebooks
export const A4_PX = { w: 1240, h: 1754 }; // A4 (210x297 mm) à DPI_MAX
export const TAILLE_MAX_STOCKAGE = 5 * 1024 * 1024; // 5 Mo stockés en local (IndexedDB)
export const TAILLE_MAX_LLM = 4 * 1024 * 1024; // 4 Mo envoyés au proxy OCR/LLM

const RE_IMAGE = /\.(png|jpe?g|webp)$/i;
const RE_PDF = /\.pdf$/i;

export function estImage(nom, type = '') {
  return RE_IMAGE.test(nom || '') || /^image\//.test(type || '');
}

export function estPdf(nom, type = '') {
  return RE_PDF.test(nom || '') || type === 'application/pdf';
}

// Dimensions cibles : ratio conservé, jamais de grossissement.
// Pure (testable hors navigateur) : max 1, sinon homothétie sous le plafond.
export function dimensionsCible(w, h, maxW = A4_PX.w, maxH = A4_PX.h) {
  const W = Number(w) || 0;
  const H = Number(h) || 0;
  if (!W || !H) return { width: 0, height: 0, reduit: false };
  const s = Math.min(1, maxW / W, maxH / H);
  return { width: Math.max(1, Math.round(W * s)), height: Math.max(1, Math.round(H * s)), reduit: s < 1 };
}

function canvasPour(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function canvasToBlob(canvas, mime, qualite) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: mime, quality: qualite });
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encodage image impossible'))), mime, qualite);
  });
}

// Réduction d'une image : homothétie sous le plafond de dimensions (A4 à DPI_MAX),
// puis qualité décroissante (JPEG) puis paliers de réduction si le plafond d'octets
// n'est toujours pas atteint. Retourne { blob, width, height, reduit }.
export async function normaliserImage(blob, {
  maxW = A4_PX.w, maxH = A4_PX.h, maxBytes = TAILLE_MAX_STOCKAGE, mimeSortie = 'image/jpeg',
} = {}) {
  const bmp = await createImageBitmap(blob);
  let { width, height } = dimensionsCible(bmp.width, bmp.height, maxW, maxH);
  const reduitDim = width !== bmp.width || height !== bmp.height;
  bmp.close && bmp.close();
  const qualites = [0.85, 0.7, 0.55, 0.4];
  for (let palier = 0; ; palier++) {
    const canvas = canvasPour(width, height);
    const ctx = canvas.getContext('2d');
    const bmp2 = await createImageBitmap(blob);
    ctx.drawImage(bmp2, 0, 0, width, height);
    bmp2.close && bmp2.close();
    for (const q of qualites) {
      const out = await canvasToBlob(canvas, mimeSortie, q);
      if (out.size <= maxBytes) {
        return { blob: out, width, height, reduit: reduitDim || out.size < blob.size };
      }
    }
    if (palier >= 3) {
      // dernier recours : on rend le blob tel quel plutôt que de boucler
      const out = await canvasToBlob(canvas, mimeSortie, qualites[qualites.length - 1]);
      return { blob: out, width, height, reduit: true };
    }
    const c = dimensionsCible(width, height, Math.round(maxW * 0.8), Math.round(maxH * 0.8));
    width = c.width;
    height = c.height;
  }
}

// Normalisation d'un fichier pièce justificative AVANT STOCKAGE (IndexedDB).
// Image -> réduction sous plafond A4/DPI + octets. PDF -> plafond d'octets seul
// (pas de recompression PDF côté client ; le rendu serveur est déjà plafonné).
export async function normaliserPiecePourStockage(file) {
  if (estImage(file.name, file.type)) {
    const r = await normaliserImage(file, { maxBytes: TAILLE_MAX_STOCKAGE });
    return { blob: r.blob, typeMime: r.blob.type || 'image/jpeg', width: r.width, height: r.height, reduit: r.reduit };
  }
  if (file.size > TAILLE_MAX_STOCKAGE) {
    throw new Error(`Pièce trop volumineuse : ${(file.size / 1048576).toFixed(1)} Mo > ${TAILLE_MAX_STOCKAGE / 1048576} Mo`);
  }
  return { blob: file, typeMime: file.type || 'application/pdf', width: null, height: null, reduit: false };
}

// Normalisation AVANT INJECTION LLM/OCR : si l'image dépasse la limite d'octets
// LLM, elle est réduite (dimensions + qualité). PDF inchangé (rendu serveur plafonné).
export async function normaliserPourLlm(blob, typeMime = '') {
  if (!blob || blob.size <= TAILLE_MAX_LLM) return blob;
  if ((typeMime || blob.type || '').startsWith('image/')) {
    const r = await normaliserImage(blob, { maxBytes: TAILLE_MAX_LLM });
    return r.blob;
  }
  return blob;
}
