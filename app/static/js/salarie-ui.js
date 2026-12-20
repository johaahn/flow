// Interface du rôle « salarié » : UNE seule vue — ses notes de frais (et
// uniquement les siennes). Dépôt de justificatifs PDF/PNG/JPEG (conservés et
// consultables tout au long de la note), édition HT/TTC, indication et compte
// analytique par ligne, frais forfaitaires (indemnités km, panier repas), listing
// PDF avec annexes et espace de signature, puis soumission au client.
// Le salarié ne voit aucune écriture comptable (rôle sans onglet Écritures).

import { notifyChanged, onRemoteChange } from './bus.js';
import { listerSections } from './analytique.js';
import { tiersNoteDeFrais } from './notefrais.js';
import {
  creerSession, listerSessionsSalarie, getSession,
  ajouterLigne, modifierLigne, supprimerLigne,
  joindrePiece, getPiece, getConfigNF, calculerForfait, soumettreSession,
  CATEGORIES,
} from './notefrais-session.js';
import { telechargerPdfNoteFrais } from './notefrais-pdf.js';

const $ = (id) => document.getElementById(id);
const NF = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v) => NF.format(Number(v) || 0);
const fmtEur = (v) => `${fmt(v)}\u00A0€`;
const fmtDate = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUT_LABELS = {
  brouillon: 'Brouillon', soumis: 'Soumise', approuve: 'Approuvée',
  refuse: 'Refusée', traite: 'Comptabilisée',
};
const TYPE_LABELS = { justificatif: 'Justificatif', km: 'Ind. km', panier: 'Panier repas' };

let monUser = null;
let sessionEnCours = null;
let sections = [];
let config = null;

// Visibilité : le rôle « salarie » ne voit QUE son onglet notes de frais.
export function applySalarieRoleVisibility(role) {
  if (role === 'salarie') {
    document.querySelectorAll('button.tab').forEach((t) => { t.hidden = t.id !== 'tab-notefrais-salarie'; });
  } else {
    const tab = $('tab-notefrais-salarie');
    if (tab) tab.hidden = true;
  }
}

async function renderSessions() {
  const tbody = document.querySelector('#nf-sessions-table tbody');
  if (!tbody || !monUser) return;
  const sessions = await listerSessionsSalarie(monUser);
  tbody.innerHTML = sessions.map((s) => `<tr>
      <td>${esc(s.titre)}</td><td>${fmtDate(s.created_at)}</td>
      <td>${(s.lignes || []).length}</td><td>${fmtEur(s.total_ttc)}</td>
      <td>${STATUT_LABELS[s.statut] || s.statut}</td>
      <td>
        <button type="button" class="nf-ouvrir" data-id="${s.id}">Ouvrir</button>
        <button type="button" class="nf-pdf" data-id="${s.id}">PDF</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="6">Aucune note de frais.</td></tr>';
  tbody.querySelectorAll('.nf-ouvrir').forEach((b) => b.addEventListener('click', () => ouvrirSession(Number(b.dataset.id))));
  tbody.querySelectorAll('.nf-pdf').forEach((b) => b.addEventListener('click', () => telechargerPdfNoteFrais(Number(b.dataset.id)).catch((e) => alert(e.message))));
}

async function ouvrirSession(id) {
  sessionEnCours = await getSession(id);
  if (!sessionEnCours) return;
  $('nf-session-edit').hidden = false;
  $('nf-edit-titre').textContent = `${sessionEnCours.titre} — ${STATUT_LABELS[sessionEnCours.statut] || sessionEnCours.statut}`;
  await renderLignes();
}

async function renderLignes() {
  if (!sessionEnCours) return;
  sessionEnCours = await getSession(sessionEnCours.id); // recharge (ajouts/modifs entre-temps)
  const session = sessionEnCours;
  if (!session) return;
  sections = await listerSections();
  config = await getConfigNF();
  const editable = session.statut === 'brouillon';
  const tbody = document.querySelector('#nf-lignes-table tbody');
  const optionsSections = '<option value="">— Aucun —</option>' + sections
    .map((s) => `<option value="${s.id}">${esc(s.code)} — ${esc(s.libelle)}</option>`).join('');
  tbody.innerHTML = (session.lignes || []).map((l, i) => {
    const cat = l.type === 'justificatif'
      ? `<select class="lg-cat" ${editable ? '' : 'disabled'}>${CATEGORIES.map((c) => `<option value="${c}" ${c === l.categorie ? 'selected' : ''}>${c}</option>`).join('')}</select>`
      : esc(l.categorie);
    const extra = l.type === 'km'
      ? `<input type="number" min="0" step="1" class="lg-km" value="${l.km ?? 0}" ${editable ? '' : 'disabled'} title="km" />
         <select class="lg-cv" ${editable ? '' : 'disabled'}>${(config.bareme_km || []).map((b) => `<option value="${esc(b.cv)}" ${b.cv === l.cv ? 'selected' : ''}>${esc(b.cv)}</option>`).join('')}</select>`
      : l.type === 'panier'
        ? `<input type="number" min="0" step="1" class="lg-nb" value="${l.nb ?? 0}" ${editable ? '' : 'disabled'} title="nb repas" />`
        : '';
    const piece = l.piece_id
      ? `<button type="button" class="lg-voir" data-ligne="${l.id}">Voir</button>`
      : `<input type="file" class="lg-piece" data-ligne="${l.id}" accept="application/pdf,image/png,image/jpeg" ${editable ? '' : 'disabled'} />`;
    return `<tr data-ligne="${l.id}">
      <td>${TYPE_LABELS[l.type] || l.type} ${i + 1}${extra}</td>
      <td>${cat}</td>
      <td><input type="date" class="lg-date" value="${l.date}" ${editable ? '' : 'disabled'} /></td>
      <td><input type="number" min="0" step="0.01" class="lg-ht" value="${l.montant_ht}" ${editable ? '' : 'disabled'} /></td>
      <td><input type="number" min="0" step="0.01" class="lg-tva" value="${l.tva_taux}" ${editable ? '' : 'disabled'} /></td>
      <td><input type="number" min="0" step="0.01" class="lg-ttc" value="${l.montant_ttc}" ${editable ? '' : 'disabled'} /></td>
      <td><input type="text" class="lg-ind" value="${esc(l.indication)}" placeholder="ex. trajet du 23/05 et 24/05" ${editable ? '' : 'disabled'} /></td>
      <td><select class="lg-sec" ${editable ? '' : 'disabled'}>${optionsSections.replace(`value="${l.section_analytique_id}"`, `value="${l.section_analytique_id}" selected`)}</select></td>
      <td>${piece}</td>
      <td>${editable ? `<button type="button" class="lg-suppr">✕</button>` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="10">Aucune ligne.</td></tr>';

  $('nf-total').textContent = `Total HT ${fmtEur(session.total_ht)} — TVA ${fmtEur(session.total_tva)} — Total TTC ${fmtEur(session.total_ttc)}`;
  $('btn-nf-soumettre').disabled = !editable;
  document.querySelectorAll('#nf-add-justificatif, #nf-add-km, #nf-add-panier').forEach((b) => { b.disabled = !editable; });

  const maj = async () => {
    sessionEnCours = await getSession(sessionEnCours.id);
    await renderLignes();
  };
  tbody.querySelectorAll('tr[data-ligne]').forEach((tr) => {
    const id = Number(tr.dataset.ligne);
    const champ = (patch) => modifierLigne(session.id, id, patch).then(() => { if (patch.montant_ht !== undefined || patch.montant_ttc !== undefined) maj(); });
    const date = tr.querySelector('.lg-date');
    if (date) date.addEventListener('change', () => champ({ date: date.value }));
    const ht = tr.querySelector('.lg-ht');
    if (ht) ht.addEventListener('change', () => champ({ montant_ht: ht.value }));
    const tva = tr.querySelector('.lg-tva');
    if (tva) tva.addEventListener('change', () => champ({ tva_taux: tva.value }));
    const ttc = tr.querySelector('.lg-ttc');
    if (ttc) ttc.addEventListener('change', () => champ({ montant_ttc: ttc.value }));
    const ind = tr.querySelector('.lg-ind');
    if (ind) ind.addEventListener('change', () => champ({ indication: ind.value }));
    const sec = tr.querySelector('.lg-sec');
    if (sec) sec.addEventListener('change', () => champ({ section_analytique_id: sec.value ? Number(sec.value) : null }));
    const cat = tr.querySelector('.lg-cat');
    if (cat) cat.addEventListener('change', () => champ({ categorie: cat.value }));
    const km = tr.querySelector('.lg-km');
    if (km) km.addEventListener('change', async () => {
      const cv = tr.querySelector('.lg-cv').value;
      const f = calculerForfait('km', { km: km.value, cv }, config);
      await champ({ km: Number(km.value) || 0, cv, ...f });
    });
    const cv = tr.querySelector('.lg-cv');
    if (cv) cv.addEventListener('change', async () => {
      const km = Number(tr.querySelector('.lg-km').value) || 0;
      const f = calculerForfait('km', { km, cv: cv.value }, config);
      await champ({ cv: cv.value, ...f });
    });
    const nb = tr.querySelector('.lg-nb');
    if (nb) nb.addEventListener('change', async () => {
      const f = calculerForfait('panier', { nb: nb.value }, config);
      await champ({ nb: Number(nb.value) || 0, ...f });
    });
    const piece = tr.querySelector('.lg-piece');
    if (piece) piece.addEventListener('change', async () => {
      const file = piece.files && piece.files[0];
      if (!file) return;
      const r = await joindrePiece(session.id, id, file);
      $('nf-edit-erreur').textContent = r.error || '';
      await maj();
    });
    const voir = tr.querySelector('.lg-voir');
    if (voir) voir.addEventListener('click', async () => {
      const ligne = (sessionEnCours.lignes || []).find((l) => l.id === Number(voir.dataset.ligne));
      const p = ligne ? await getPiece(ligne.piece_id) : null;
      if (!p) return;
      const url = URL.createObjectURL(new Blob([p.bytes], { type: p.type }));
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    const suppr = tr.querySelector('.lg-suppr');
    if (suppr) suppr.addEventListener('click', async () => { await supprimerLigne(session.id, id); await maj(); });
  });
}

async function ajouterLigneEtMaj(type, extra = {}) {
  const r = await ajouterLigne(sessionEnCours.id, { type, date: new Date().toISOString().slice(0, 10), ...extra });
  if (r.error) { $('nf-edit-erreur').textContent = r.error; return; }
  $('nf-edit-erreur').textContent = '';
  await renderLignes();
}

export async function setupSalarieViews() {
  const me = await (await fetch('/api/me')).json().catch(() => ({}));
  monUser = me.user || null;

  for (const v of ['nf-add-justificatif', 'nf-add-km', 'nf-add-panier']) {
    const b = $(v);
    if (!b) continue;
    b.addEventListener('click', () => {
      if (v === 'nf-add-justificatif') return ajouterLigneEtMaj('justificatif', { categorie: 'peage', tva_taux: 20 });
      if (v === 'nf-add-km') return ajouterLigneEtMaj('km', { categorie: 'km', tva_taux: 0, km: 0, cv: ((config || {}).bareme_km || [])[0]?.cv || '' });
      return ajouterLigneEtMaj('panier', { categorie: 'panier', tva_taux: (config || {}).panier_repas_tva ?? 10, nb: 0 });
    });
  }

  const tiers = await tiersNoteDeFrais();
  $('nf-tiers').innerHTML = '<option value="">— Choisir —</option>' + tiers
    .map((t) => `<option value="${t.id}">${esc(t.nom)}</option>`).join('');

  $('btn-nf-nouvelle').addEventListener('click', async () => {
    if (!monUser) { $('nf-salarie-erreur').textContent = 'Utilisateur non identifié.'; return; }
    const tiersId = Number($('nf-tiers').value) || null;
    const r = await creerSession({ user_id: monUser, tiers_id: tiersId, titre: $('nf-titre').value });
    if (r.error) { $('nf-salarie-erreur').textContent = r.error; return; }
    $('nf-salarie-erreur').textContent = '';
    $('nf-titre').value = '';
    notifyChanged();
    await renderSessions();
    await ouvrirSession(r.session.id);
  });

  $('btn-nf-soumettre').addEventListener('click', async () => {
    const r = await soumettreSession(sessionEnCours.id);
    if (r.error) { $('nf-edit-erreur').textContent = r.error; return; }
    $('nf-edit-erreur').textContent = '';
    notifyChanged();
    sessionEnCours = r.session;
    await renderSessions();
    await renderLignes();
  });

  $('btn-nf-fermer').addEventListener('click', () => {
    $('nf-session-edit').hidden = true;
    sessionEnCours = null;
    renderSessions();
  });

  $('tab-notefrais-salarie').addEventListener('click', renderSessions);

  onRemoteChange(() => {
    if (!$('panel-notefrais-salarie').hidden) {
      renderSessions();
      if (sessionEnCours) renderLignes();
    }
  });

  await renderSessions();
}
