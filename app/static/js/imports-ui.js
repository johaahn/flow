// EF-75 — sous-onglet « Imports » de la vue Traitement (réutilisée, pas de vue
// supplémentaire) : upload de PDF (initiable par client, expert-comptable ou
// comptable), listing de TOUTES les sessions d'import avec le % d'écritures
// validées (visible expert-comptable et client), et détail d'une session : liste
// des pièces avec affectation d'un compte analytique par pièce et retour de
// validité de la reconnaissance OCR/LLM. Zéro connaissance : tout reste en
// IndexedDB local chiffré ; les PDF ne transitent que par le proxy OCR zéro rétention.

import { notifyChanged } from './bus.js';
import { syncNow } from './sync.js';
import { importerFichiers } from './import-pipeline.js';
import {
  listerSessionsAvecStats, piecesDeSession,
  affecterSectionAnalytiquePiece, avisReconnaissancePiece,
} from './imports.js';
import { listerSections } from './analytique.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NF = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v) => NF.format(Number(v) || 0);
const fmtDate = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

const TYPE_LABELS = {
  releve_bancaire: 'Relevé bancaire', facture_achat: 'Facture d\u2019achat',
  facture_vente: 'Facture de vente', note_frais: 'Note de frais', note_de_frais: 'Note de frais',
};

let sessionOuverte = null;

export async function renderImports() {
  const tbody = document.querySelector('#imports-table tbody');
  if (!tbody) return;
  const sessions = await listerSessionsAvecStats();
  tbody.innerHTML = sessions.map((s) => `
    <tr data-session="${s.id}" class="${sessionOuverte === s.id ? 'active' : ''}">
      <td>${esc(TYPE_LABELS[s.type_document] || s.type_document)}</td>
      <td>${esc(s.periode || '—')}</td>
      <td>${fmtDate(s.date)}</td>
      <td>${s.nb_pieces}</td>
      <td>${s.nb_proposees}</td>
      <td>${s.nb_validees}</td>
      <td>${s.pct_validees === null ? '—' : `${s.pct_validees} %`}</td>
      <td><button type="button" class="import-ouvrir" data-id="${s.id}">Détail</button></td>
    </tr>`).join('') || '<tr><td colspan="8">Aucun import pour l\u2019instant.</td></tr>';
  await renderDetailSession();
}

async function renderDetailSession() {
  const el = $('imports-detail');
  if (!el) return;
  if (!sessionOuverte) { el.innerHTML = ''; return; }
  const pieces = await piecesDeSession(sessionOuverte);
  const sections = await listerSections(true);
  const options = ['<option value="">— Aucun —</option>']
    .concat(sections.map((s) => `<option value="${s.id}">${esc(s.code)} — ${esc(s.libelle)}</option>`))
    .join('');
  el.innerHTML = `
    <h4>Pièces de la session #${sessionOuverte}</h4>
    <div class="table-scroll">
      <table id="imports-pieces-table">
        <thead><tr>
          <th>Pièce</th><th>Fournisseur reconnu</th><th>Montant</th><th>Lignes</th>
          <th>Compte analytique</th><th>Reconnaissance</th><th>Correction (montant / fournisseur)</th>
        </tr></thead>
        <tbody>
          ${pieces.map((p) => {
            const reco = p.reco_statut === 'valide' ? '✅ valide' : p.reco_statut === 'a_revoir' ? '⚠️ à revoir' : '—';
            return `<tr data-doc="${p.document.id}">
              <td>${esc(p.document.filename || '')}<br><small>${esc((p.document.hash || '').slice(0, 12))}…</small></td>
              <td>${esc(p.fournisseur || '—')}</td>
              <td>${fmt(p.montant_total)} €</td>
              <td>${p.nb_lignes}</td>
              <td><select class="piece-section" data-id="${p.document.id}">${options.replace(`value="${p.section_analytique_id}"`, `value="${p.section_analytique_id}" selected`)}</select></td>
              <td>
                <span class="piece-reco">${reco}</span>
                <button type="button" class="piece-reco-ok" data-id="${p.document.id}">OK</button>
                <button type="button" class="piece-reco-ko" data-id="${p.document.id}">À revoir</button>
              </td>
              <td>
                <input type="number" step="0.01" class="piece-corr-montant" data-id="${p.document.id}" placeholder="montant" value="${p.reco_montant_corrige ?? ''}" />
                <input type="text" class="piece-corr-fournisseur" data-id="${p.document.id}" placeholder="fournisseur" value="${esc(p.reco_fournisseur_corrige || '')}" />
                <button type="button" class="piece-reco-save" data-id="${p.document.id}">Enregistrer</button>
              </td>
            </tr>`;
          }).join('') || '<tr><td colspan="7">Aucune pièce dans cette session.</td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="hint">L'affectation analytique et l'avis de reconnaissance sont repris sur les écritures validées issues de ces pièces (pièce jointe EF-21).</p>`;
}

export function setupImportsUI() {
  const form = $('import-upload-form');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const files = [...($('import-files').files || [])];
      if (!files.length) return;
      const typeDoc = $('import-type-doc').value;
      const btn = $('btn-import-analyser');
      btn.disabled = true;
      $('import-msg').textContent = 'Analyse OCR/LLM en cours…';
      try {
        const res = await importerFichiers(files, { typeDoc, source: 'pdf' });
        notifyChanged();
        syncNow();
        $('import-msg').textContent = `${res.nb} ligne(s) proposée(s) depuis ${files.length} PDF` +
          (res.nbDuplicata ? ` — ${res.nbDuplicata} en duplicata (pièce déjà connue)` : '') + '.';
        sessionOuverte = res.session ? res.session.id : sessionOuverte;
        await renderImports();
      } finally {
        btn.disabled = false;
        $('import-files').value = '';
      }
    });
  }

  const dz = $('import-dropzone');
  if (dz) {
    dz.addEventListener('dragover', (ev) => { ev.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      dz.classList.remove('dragover');
      const files = [...ev.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (!files.length) return;
      const res = await importerFichiers(files, { typeDoc: $('import-type-doc').value, source: 'pdf' });
      notifyChanged();
      syncNow();
      sessionOuverte = res.session ? res.session.id : sessionOuverte;
      await renderImports();
    });
  }

  const table = $('imports-table');
  if (table) {
    table.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('.import-ouvrir');
      if (!btn) return;
      sessionOuverte = Number(btn.dataset.id) || btn.dataset.id;
      await renderImports();
    });
  }

  const detail = $('imports-detail');
  if (detail) {
    detail.addEventListener('change', async (ev) => {
      const sel = ev.target.closest('.piece-section');
      if (!sel) return;
      await affecterSectionAnalytiquePiece(Number(sel.dataset.id) || sel.dataset.id, sel.value || null);
      notifyChanged();
      syncNow();
      await renderDetailSession();
    });
    detail.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('.piece-reco-ok, .piece-reco-ko, .piece-reco-save');
      if (!btn) return;
      const docId = Number(btn.dataset.id) || btn.dataset.id;
      const ligne = btn.closest('tr');
      const corrM = ligne.querySelector('.piece-corr-montant');
      const corrF = ligne.querySelector('.piece-corr-fournisseur');
      const statut = btn.classList.contains('piece-reco-ok') ? 'valide'
        : btn.classList.contains('piece-reco-ko') ? 'a_revoir' : null;
      if (statut) {
        await avisReconnaissancePiece(docId, { statut });
      } else {
        const montant = corrM && corrM.value !== '' ? Number(corrM.value) : null;
        await avisReconnaissancePiece(docId, {
          statut: ligne.querySelector('.piece-reco').textContent.includes('valide') ? 'valide' : 'a_revoir',
          montant_corrige: montant,
          fournisseur_corrige: corrF ? corrF.value : null,
        });
      }
      notifyChanged();
      syncNow();
      await renderDetailSession();
    });
  }
}
