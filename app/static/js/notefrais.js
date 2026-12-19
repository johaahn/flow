// Sous-section « Notes de frais » (EF-36) : PDF de notes de frais d'un
// salarié / gérant / associé (tiers de type salarie ou actionnaire).
// Même pipeline que Facture-X : drop répertoire/multifichier -> OCR/LLM serveur
// (proxy zéro rétention) -> lignes proposées groupées -> édition libre ->
// validation groupée. Traitement comptable FR : débit charge 6xx + TVA 4456,
// crédit remboursement 421 (salarié/gérant) ou 455 (associé, via compte_aux).

import { getAll, put } from './db-local.js';
import { importerDocument } from './import-pipeline.js';
import { sha256File } from './documents-store.js';

export const TYPE_NOTE_FRAIS = 'note_frais';

const nouvelId = () => Date.now() + Math.floor(Math.random() * 1e6);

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

// --- EF-58 (MVP client) : notes de frais par photo (mobile web) ou import image (PC) ---

// OCR d'une photo de justificatif via le proxy zéro rétention /api/banque/ocr
// (fetch injectable pour les tests). Retourne null si le moteur est indisponible
// (501) : la note est alors créée sans extraction et l'utilisateur saisit à la main.
export async function ocrPhotoNoteFrais(file, fetchImpl = fetch) {
  const fd = new FormData();
  fd.append('files', file);
  fd.append('type_document', TYPE_NOTE_FRAIS);
  try {
    const res = await fetchImpl('/api/banque/ocr', { method: 'POST', body: fd });
    if (!res.ok) return null;
    const body = await res.json();
    if (!body.ok) return null;
    const lignes = (body.lignes || []).filter((l) => l.source === file.name && !l.erreur);
    if (!lignes.length) return null;
    const total = lignes.reduce((s, l) => s + Math.abs(Number(l.montant) || 0), 0);
    return {
      montant_ttc: Math.round(total * 100) / 100,
      date: lignes[0].date || null,
      categorie: lignes[0].libelle || '',
      lignes,
    };
  } catch (e) {
    return null; // hors ligne / moteur indisponible
  }
}

// Hash SHA-256 de la photo + anti-doublon (V-NF-3) : la même photo soumise deux
// fois est rejetée. Le hash suffit : l'image elle-même n'est pas conservée.
export async function soumettreNoteFrais({ user_id = null, tiers_id = null, photoFile = null, photoHash = null, ocr = null, montant_ttc = null, tva_taux = 20, date = null, categorie = '', km = null, fetchImpl = fetch }) {
  let hash = photoHash;
  if (photoFile) {
    hash = await sha256File(photoFile);
    // extraction OCR via le proxy zéro rétention (mockable via fetchImpl)
    if (!ocr) ocr = await ocrPhotoNoteFrais(photoFile, fetchImpl);
  }
  if (!hash) return { error: 'photo ou hash requis' };
  const toutes = await getAll('notesfrais');
  if (toutes.some((n) => n.photo_hash === hash)) {
    return { error: 'note de frais déjà soumise (doublon photo)', note: toutes.find((n) => n.photo_hash === hash) };
  }
  const ttc = ocr && ocr.montant_ttc !== undefined ? Number(ocr.montant_ttc) : (Number(montant_ttc) || 0);
  const taux = ocr && ocr.tva_taux !== undefined ? Number(ocr.tva_taux) : (Number(tva_taux) || 20);
  const note = {
    id: nouvelId(),
    user_id, tiers_id,
    date: (ocr && ocr.date) || date || new Date().toISOString().slice(0, 10),
    montant_ttc: Math.round(ttc * 100) / 100,
    tva_taux: taux,
    categorie: (ocr && ocr.categorie) || categorie || '',
    km: km !== null ? Number(km) : (ocr && ocr.km) || null,
    photo_hash: hash,
    ocr_json: ocr || null,
    statut: 'propose',
    piece_ref: null,
    created_at: new Date().toISOString(),
  };
  await put('notesfrais', note);
  return { note };
}

export async function listerNotesFrais({ statut = null } = {}) {
  const toutes = await getAll('notesfrais');
  return toutes
    .filter((n) => !statut || n.statut === statut)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// V-NF-2 : validation -> écritures (charge 6xx + TVA 4456 au débit, crédit 421
// remboursement salarié/gérant, 455 via compte_aux pour un associé).
export async function validerNoteFrais(id, { compte_charge_id = null } = {}) {
  const toutes = await getAll('notesfrais');
  const note = toutes.find((n) => n.id === id);
  if (!note) return { error: 'note introuvable' };
  if (note.statut !== 'propose') return { error: 'note déjà traitée' };
  const [comptes, journaux, exercices, ecritures, tiersList] = await Promise.all([
    getAll('comptes'), getAll('journaux'), getAll('exercices'), getAll('ecritures'), getAll('tiers'),
  ]);
  const compteParNumero = (prefix) => {
    const c = comptes.find((x) => String(x.numero || '') === prefix)
      || comptes.find((x) => String(x.numero || '').startsWith(prefix));
    return c ? c.id : null;
  };
  const journal = journaux.find((j) => j.code === 'ACH') || journaux[0] || null;
  const exercice = exercices.find((e) => e.date_debut <= note.date && note.date <= e.date_fin) || null;
  const tiers = tiersList.find((t) => t.id === note.tiers_id) || null;
  const compteTiers = (tiers && tiers.compte_aux)
    ? (compteParNumero(String(tiers.compte_aux).slice(0, 3)) || compteParNumero('421'))
    : compteParNumero('421');
  const ht = Math.round(note.montant_ttc / (1 + note.tva_taux / 100) * 100) / 100;
  const tva = Math.round((note.montant_ttc - ht) * 100) / 100;
  const groupe = `notefrais:${note.id}`;
  const base = {
    date: note.date, journal_id: journal ? journal.id : null,
    exercice_id: exercice ? exercice.id : null, tiers_id: note.tiers_id,
    groupe_id: groupe, etat: 'valide',
  };
  const add = async (extra) => {
    const e = { id: nouvelId(), ...base, ...extra };
    await put('ecritures', e);
    ecritures.push(e);
  };
  await add({ compte_id: compte_charge_id || compteParNumero('6'), libelle: `Note de frais ${note.categorie || note.date}`, debit: ht, credit: 0 });
  if (tva > 0) await add({ compte_id: compteParNumero('4456'), libelle: `Note de frais ${note.date} — TVA`, debit: tva, credit: 0 });
  await add({ compte_id: compteTiers, libelle: `Note de frais ${note.date} — Remboursement`, debit: 0, credit: note.montant_ttc });
  note.statut = 'valide';
  note.piece_ref = groupe;
  await put('notesfrais', note);
  return { note };
}
