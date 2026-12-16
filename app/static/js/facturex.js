// Sous-section « Facture-X » (EF-35) : insertion de factures XML (Factur-X/UBL/CII)
// ou PDF. Tout passe par le pipeline unique import-pipeline.js (parse XML local,
// PDF via OCR/LLM serveur zéro rétention, document attaché, lignes HT+TVA+tiers).
// Les lignes restent éditables (IMP-11) et non validées = rouge.

// Le parse XML et le pipeline vivent dans import-pipeline.js (pipeline unique).
export { parseFactureXXml } from './import-pipeline.js';
import { importerDocument } from './import-pipeline.js';
import { sha256File } from './documents-store.js';

// Import d'une facture Factur-X (XML) — délègue au pipeline unique.
export async function importerFactureX({ nom, hash, inv, lignesOcr = null, typeDoc }) {
  return importerDocument({ nom, hash, inv, lignesOcr, typeDoc, source: 'facturex', contenu: null });
}

export async function hashFichier(file) {
  return sha256File(file);
}
