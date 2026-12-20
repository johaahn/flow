// EF-67 : visionneuse de pièces justificatives embarquée dans l'appli.
// - la visionneuse s'active comme une POPUP (fenêtre nommée, déplaçable sur un
//   autre écran) ;
// - dès qu'on sélectionne une écriture, sa pièce justificative s'y affiche ;
// - si la popup est déjà ouverte, cliquer sur une autre écriture la met à jour
//   dynamiquement (postMessage, sans rouvrir de fenêtre).

import { getAll } from './db-local.js';

const NOM_FENETRE = 'flow-visionneuse';
const FEATURES = 'width=940,height=1280,resizable=yes,scrollbars=yes';

let popup = null;

// HTML minimal écrit dans la popup : écoute les messages 'flow-pj' et affiche
// l'image (img) ou le PDF (iframe) reçu, en remplaçant l'affichage précédent.
function shellHtml() {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<title>Visionneuse — pièce justificative</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #111827; color: #e5e7eb; display: flex; flex-direction: column; height: 100vh; }
  header { padding: 8px 12px; background: #1f2937; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #pj { flex: 1; display: flex; align-items: center; justify-content: center; overflow: auto; }
  #pj img { max-width: 100%; max-height: 100%; object-fit: contain; }
  #pj iframe { width: 100%; height: 100%; border: 0; background: #fff; }
  #vide { margin: auto; color: #9ca3af; }
</style></head>
<body>
<header id="titre">Pièce justificative</header>
<div id="pj"><span id="vide">Sélectionnez une écriture avec pièce jointe…</span></div>
<script>
  let urlObj = null;
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'flow-pj' || !m.blob) return;
    document.getElementById('titre').textContent = m.filename || 'Pièce justificative';
    if (urlObj) { URL.revokeObjectURL(urlObj); urlObj = null; }
    urlObj = URL.createObjectURL(m.blob);
    const pj = document.getElementById('pj');
    pj.innerHTML = '';
    if ((m.mime || '').startsWith('image/')) {
      const img = document.createElement('img');
      img.src = urlObj;
      img.alt = m.filename || 'pièce justificative';
      pj.appendChild(img);
    } else {
      const ifr = document.createElement('iframe');
      ifr.src = urlObj;
      pj.appendChild(ifr);
    }
  });
<\/script>
</body></html>`;
}

export function visionneuseOuverte() {
  return !!(popup && !popup.closed);
}

// Ouvre (ou rouvre) la popup visionneuse et la ramène au premier plan.
export function ouvrirVisionneuse() {
  if (visionneuseOuverte()) {
    popup.focus();
    return popup;
  }
  popup = window.open('', NOM_FENETRE, FEATURES);
  if (!popup) return null; // popups bloqués
  popup.document.open();
  popup.document.write(shellHtml());
  popup.document.close();
  return popup;
}

// Affiche la pièce justificative d'un document du store local dans la popup.
// Si la popup est déjà ouverte, elle est mise à jour (pas de nouvelle fenêtre).
// Retourne true si la pièce a été envoyée à la visionneuse.
export async function afficherPieceJustificative(documentId) {
  if (documentId == null) return false;
  const docs = await getAll('documents');
  const doc = docs.find((d) => d.id === Number(documentId));
  if (!doc || !doc.contenu) return false;
  const win = ouvrirVisionneuse();
  if (!win) return false;
  const blob = doc.contenu instanceof Blob
    ? doc.contenu
    : new Blob([doc.contenu], { type: doc.type_mime || 'application/pdf' });
  win.postMessage({ type: 'flow-pj', filename: doc.filename, mime: blob.type || doc.type_mime, blob }, '*');
  return true;
}
