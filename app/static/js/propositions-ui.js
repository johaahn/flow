// EF-53 : vue « Propositions » — liste des actions proposées par les modules de
// traitement (banque, factures, notes de frais, connecteurs, FEC) et validation
// par l'expert (seul endroit où etat='valide' est posé, via validerAction).

import { listerPropositions, validerAction, validerProposition, corrigerAction } from './propositions.js';
import { notifyChanged } from './bus.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUT_LABELS = {
  propose: 'Proposé', brouillon: 'Brouillon', valide: 'Validé',
  erreur: 'Erreur', obsolete: 'Obsolète', duplicata: 'Duplicata',
};
const OP_LABELS = {
  insert_tiers: 'Créer tiers', update_tiers: 'Maj tiers',
  insert_compte: 'Créer compte', insert_ecriture: 'Écriture',
};

function resumeData(a) {
  const d = a.data || {};
  if (a.op === 'insert_tiers') return `${d.nom || ''} ${d.siret || ''}`.trim();
  if (a.op === 'update_tiers') return `tiers #${d.tiers_id} : ${Object.keys(d).filter((k) => k !== 'tiers_id').join(', ')}`;
  if (a.op === 'insert_compte') return `${d.numero || ''} ${d.libelle || ''}`.trim();
  const m = (Number(d.debit) || 0) - (Number(d.credit) || 0);
  return `${d.date || ''} ${d.compte || d.compte_id || ''} ${d.libelle || ''} ${m.toFixed(2)} ${d.piece_ref || ''}`.trim();
}

export async function renderPropositions() {
  const liste = $('propositions-liste');
  if (!liste) return;
  const statut = $('flt-prop-statut')?.value || '';
  const type = $('flt-prop-type')?.value || '';
  const props = await listerPropositions({ statut: statut || undefined, type_document: type || undefined });
  const nbOuvertes = props.filter((p) => (p.actions || []).some((a) => a.statut === 'propose' || a.statut === 'brouillon')).length;
  const badge = $('propositions-count');
  if (badge) badge.textContent = String(nbOuvertes);

  if (!props.length) {
    liste.innerHTML = '<p class="hint">Aucune proposition.</p>';
    return;
  }
  const html = [];
  for (const p of props) {
    html.push(`<fieldset class="proposition" data-id="${p.id}">
      <legend>Proposition #${p.id} — ${esc(p.type_document || '')} — ${esc(p.groupe_id || '')} <span class="badge">${esc(STATUT_LABELS[p.statut] || p.statut)}</span></legend>`);
    html.push('<table class="grid"><thead><tr><th>Action</th><th>Détail</th><th>Justification</th><th>Statut</th><th></th></tr></thead><tbody>');
    for (const a of p.actions || []) {
      const st = a.statut || 'propose';
      const disabled = (st === 'valide' || st === 'obsolete') ? 'disabled' : '';
      html.push(`<tr data-action="${a.id}" class="${st === 'obsolete' ? 'obsolete' : ''}">
        <td>${esc(OP_LABELS[a.op] || a.op)}</td>
        <td>${esc(resumeData(a))}</td>
        <td>${esc(a.justification || '')}</td>
        <td>${esc(STATUT_LABELS[st] || st)}${a.remplace ? ` (remplace ${esc(a.remplace)})` : ''}</td>
        <td>
          <button type="button" class="btn-valider" data-action="${a.id}" ${disabled}>Valider</button>
          <button type="button" class="btn-corriger" data-action="${a.id}" ${st === 'valide' ? 'disabled' : ''}>Corriger</button>
        </td></tr>`);
    }
    html.push('</tbody></table>');
    html.push(`<button type="button" class="btn-valider-prop" data-id="${p.id}">Valider toute la proposition</button>`);
    html.push('</fieldset>');
  }
  liste.innerHTML = html.join('\n');

  liste.querySelectorAll('.btn-valider').forEach((b) => b.addEventListener('click', async () => {
    await validerAction(b.dataset.action);
    notifyChanged();
    await renderPropositions();
  }));
  liste.querySelectorAll('.btn-corriger').forEach((b) => b.addEventListener('click', async () => {
    const lib = window.prompt('Nouveau libellé / commentaire de correction :');
    if (lib == null) return;
    await corrigerAction(b.dataset.action, { justification: lib });
    await renderPropositions();
  }));
  liste.querySelectorAll('.btn-valider-prop').forEach((b) => b.addEventListener('click', async () => {
    await validerProposition(Number(b.dataset.id));
    notifyChanged();
    await renderPropositions();
  }));
  const btn = $('btn-prop-refresh');
  if (btn) btn.onclick = () => renderPropositions();
}
