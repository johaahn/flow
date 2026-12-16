// Sous-section « Notes de frais » (EF-36) : PDF de notes de frais d'un
// salarié / gérant / associé (tiers de type salarie ou actionnaire).
// Même pipeline que Facture-X : drop répertoire/multifichier -> OCR/LLM serveur
// (proxy zéro rétention) -> lignes proposées groupées -> édition libre ->
// validation groupée. Traitement comptable FR : débit charge 6xx + TVA 4456,
// crédit remboursement 421 (salarié/gérant) ou 455 (associé, via compte_aux).

import { getAll, put } from './db-local.js';
import { creerSession, proposerCompteEtTiers } from './imports.js';

export const TYPE_NOTE_FRAIS = 'note_frais';

// Importe une note de frais PDF (lignes reconnues par OCR/LLM) pour un tiers.
export async function importerNoteDeFrais({ nom, hash, lignesOcr, tiers }) {
  const session = await creerSession({ type_document: TYPE_NOTE_FRAIS, source: 'pdf', reference: nom });
  const groupeId = `notefrais:${hash || nom}`;
  const lignes = lignesOcr || [];
  const total = lignes.reduce((s, l) => s + Math.abs(Number(l.montant) || 0), 0);
  const comptes = await getAll('comptes');
  const compteByNumero = (num) => {
    const c = comptes.find((x) => x.numero === num || String(x.numero || '').startsWith(num));
    return c ? c.id : null;
  };
  let nb = 0;
  const base = {
    source: groupeId, statut: 'propose', ecriture_id: null, session_id: session.id,
    type_document: TYPE_NOTE_FRAIS, piece_hash: hash, groupe_id: groupeId,
    tiers_id: tiers ? tiers.id : null,
    donnees_json: JSON.stringify({ fichier: nom, lignes }),
  };
  // Une ligne de charge par ligne de dépense reconnue (débit 6xx, compte appris)
  for (const ln of lignes) {
    const prop = await proposerCompteEtTiers({ libelle: ln.libelle, fournisseur: tiers?.nom || nom });
    await put('releve_lignes', {
      id: Date.now() + Math.floor(Math.random() * 1e6) + nb,
      ...base,
      date: ln.date, libelle: ln.libelle, montant: Math.abs(Number(ln.montant) || 0),
      role: 'charge', compte_id: prop.compte_id, confiance: prop.confiance,
      created_at: new Date().toISOString(),
    });
    nb++;
  }
  // Ligne de remboursement du salarié/gérant/associé (crédit 421, ou 455 via compte_aux)
  let compteRemb = compteByNumero(tiers?.compte_aux || '421');
  if (!compteRemb) compteRemb = compteByNumero('455');
  await put('releve_lignes', {
    id: Date.now() + Math.floor(Math.random() * 1e6) + nb,
    ...base,
    date: lignes[0]?.date || '', libelle: `Remboursement — ${tiers?.nom || nom}`,
    montant: -total, role: 'tiers', compte_id: compteRemb, confiance: 0,
    created_at: new Date().toISOString(),
  });
  nb++;
  return { session, groupeId, nb };
}

// Tiers éligibles à une note de frais : salariés, gérants et associés.
export async function tiersNoteDeFrais() {
  const tous = await getAll('tiers');
  return tous.filter((t) => t.type === 'salarie' || t.type === 'actionnaire');
}
