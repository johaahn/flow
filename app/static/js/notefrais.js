// Sous-section « Notes de frais » (EF-36) : PDF de notes de frais d'un
// salarié / gérant / associé (tiers de type salarie ou actionnaire).
// Même pipeline que Facture-X : drop répertoire/multifichier -> OCR/LLM serveur
// (proxy zéro rétention) -> lignes proposées groupées -> édition libre ->
// validation groupée. Traitement comptable FR : débit charge 6xx + TVA 4456,
// crédit remboursement 421 (salarié/gérant) ou 455 (associé, via compte_aux).

import { getAll } from './db-local.js';
import { importerDocument } from './import-pipeline.js';

export const TYPE_NOTE_FRAIS = 'note_frais';

// Importe une note de frais PDF (lignes reconnues par OCR/LLM) pour un tiers.
// Délègue au pipeline unique ; affectation au niveau du GROUPE (document), comme une facture.
export async function importerNoteDeFrais({ nom, hash, lignesOcr, tiers }) {
  return importerDocument({
    nom, hash, lignesOcr, typeDoc: TYPE_NOTE_FRAIS, source: 'notefrais', tiers,
  });
}

// Tiers éligibles à une note de frais : salariés, gérants et associés.
export async function tiersNoteDeFrais() {
  const tous = await getAll('tiers');
  return tous.filter((t) => t.type === 'salarie' || t.type === 'actionnaire');
}
