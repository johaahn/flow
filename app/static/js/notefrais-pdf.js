// Génération du PDF d'une note de frais « session » (rôle salarié / client) :
// listing des lignes (date, nature, HT, TVA, TTC, indication, compte analytique
// = « affection »), total, annexes = pièces justificatives image numérotées
// (une page par image), et un espace pour la signature du salarié.
// Zéro connaissance serveur : tout est lu en local (IndexedDB chiffré).

import { buildPdf, downloadBlob } from './pdf.js';
import { getSession, listerPiecesSession } from './notefrais-session.js';
import { listerSections } from './analytique.js';

const NF = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v) => NF.format(Number(v) || 0);
const fmtDate = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

const STATUT_LABELS = {
  brouillon: 'Brouillon', soumis: 'Soumise', approuve: 'Approuvée',
  refuse: 'Refusée', traite: 'Comptabilisée',
};
const TYPE_LABELS = { justificatif: 'Justificatif', km: 'Ind. km', panier: 'Panier repas' };

// Construit le PDF (Uint8Array) d'une session de note de frais.
export async function pdfNoteFrais(sessionId) {
  const session = await getSession(sessionId);
  if (!session) throw new Error('session introuvable');
  const [sections, pieces] = await Promise.all([listerSections(), listerPiecesSession(sessionId)]);
  const sectionParId = (id) => (sections.find((s) => s.id === id) || {}).code || '—';
  const pieceParId = (id) => pieces.find((p) => p.id === id) || null;

  const lines = [];
  lines.push({ text: `Note de frais — ${session.titre}`, bold: true });
  lines.push({ text: `Salarié : ${session.user_id}` });
  lines.push({ text: `Statut : ${STATUT_LABELS[session.statut] || session.statut} — créée le ${fmtDate(session.created_at)}` });
  if (session.approuve_at) lines.push({ text: `Approuvée le ${fmtDate(session.approuve_at)}${session.approuve_par ? ` par ${session.approuve_par}` : ''}` });
  lines.push({ text: '' });
  lines.push({ text: 'N°  Date        Nature        HT        TVA%  TTC       Indication                    Affectation analytique', bold: true });
  (session.lignes || []).forEach((l, i) => {
    lines.push({
      text: `${i + 1}   ${fmtDate(l.date)}  ${String(TYPE_LABELS[l.type] || l.type) + '/' + (l.categorie || '')}  ${fmt(l.montant_ht)}  ${l.tva_taux}  ${fmt(l.montant_ttc)}  ${l.indication || ''}  ${sectionParId(l.section_analytique_id)}`,
    });
    if (l.type === 'km') lines.push({ text: `      ${l.km} km × ${fmt(l.bareme_km)} €/km (${l.cv || ''})` });
    if (l.type === 'panier') lines.push({ text: `      ${l.nb} panier(s) repas` });
  });
  lines.push({ text: '' });
  lines.push({ text: `Total HT ${fmt(session.total_ht)} € — TVA ${fmt(session.total_tva)} € — Total TTC ${fmt(session.total_ttc)} €`, bold: true });
  lines.push({ text: '' });

  // Annexes : pièces justificatives numérotées (images en pages dédiées).
  const annexes = [];
  let numAnnexe = 0;
  for (const l of (session.lignes || [])) {
    const p = l.piece_id ? pieceParId(l.piece_id) : null;
    if (!p) continue;
    numAnnexe += 1;
    const label = `Annexe ${numAnnexe} — ${l.categorie || l.type} du ${fmtDate(l.date)} (${p.nom})`;
    lines.push({ text: label });
    if (p.type === 'image/png' || p.type === 'image/jpeg') {
      annexes.push({ data: new Uint8Array(p.bytes), type: p.type, label });
    } else {
      lines.push({ text: '      (fichier PDF joint — non intégrable dans un PDF, conservé dans la note)' });
    }
  }
  if (!numAnnexe) lines.push({ text: 'Aucune pièce justificative jointe.' });
  lines.push({ text: '' });
  lines.push({ text: `Fait le ${fmtDate(new Date().toISOString())},` });
  lines.push({ text: '' });
  lines.push({ text: 'Signature du salarié :' });
  lines.push({ text: '' });
  lines.push({ text: '' });
  lines.push({ text: '_______________________________' });

  // Thème + logo client (comme les PDF de documents commerciaux, EF-64/65).
  const td = await import('./theme-doc.js');
  const theme = await td.getThemeDoc();
  const logoRow = await td.getLogo();
  let logo = null;
  if (logoRow && logoRow.type !== 'image/svg+xml') {
    const bytes = td.dataUrlToBytes(logoRow.data);
    const { width, height } = td.imageDimensions(logoRow.type, bytes);
    logo = { data: bytes, type: logoRow.type, width, height };
  }
  return buildPdf(`Note de frais — ${session.titre}`, lines, { couleur: theme.couleur, police: theme.police, logo, annexes });
}

export async function telechargerPdfNoteFrais(sessionId) {
  const session = await getSession(sessionId);
  const pdf = await pdfNoteFrais(sessionId);
  const nom = `note-frais-${(session && session.titre ? session.titre.toLowerCase().replace(/[^a-z0-9]+/g, '-') : sessionId)}.pdf`;
  downloadBlob(nom, new Blob([pdf], { type: 'application/pdf' }));
}
