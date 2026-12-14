// Application principale : écritures éditables (grille), comptes, exercices,
// filtres, recherche progressive, synchro multi-fenêtres, blocs de changement, historique.

import {
  getAll, put, del, replaceAll, enqueueChange, getChanges,
  getSchemaVersion, applySchemaMigrations,
} from './db-local.js';
import { syncNow, setupAutoSync } from './sync.js';
import { createAutocomplete } from './autocomplete.js';
import { renderEditableGrid } from './grid.js';
import { notifyChanged, onRemoteChange } from './bus.js';
import { resolveTheme, getSavedTheme, applyTheme, toggleTheme } from './theme.js';

const $ = (id) => document.getElementById(id);

const ETATS = [
  { value: 'brouillon', label: 'Brouillon' },
  { value: 'valide', label: 'Validé' },
  { value: 'erreur', label: 'Erreur' },
  { value: 'lettree', label: 'Lettré' },
];

const selectedIds = new Set();

function updateLettrageBar() {
  const bar = $('lettrage-bar');
  const count = $('lettrage-count');
  const btnDel = $('btn-delettrer');
  if (!bar || !count) return;
  bar.hidden = selectedIds.size === 0;
  count.textContent = `${selectedIds.size} sélectionnée(s)`;
  const allLettre = [...selectedIds].every((id) => {
    const e = state.ecritures.find((x) => x.id === id);
    return e && e.etat === 'lettree';
  });
  if (btnDel) btnDel.hidden = !(state.role === 'administrateur' && allLettre && selectedIds.size > 0);
}

function setupLettrage() {
  const selAll = $('sel-all');
  if (selAll) {
    selAll.addEventListener('change', () => {
      const rows = document.querySelectorAll('#ecritures-table tbody tr');
      rows.forEach((tr) => {
        const cb = tr.querySelector('input[type="checkbox"][data-eid]');
        if (cb) {
          cb.checked = selAll.checked;
          if (selAll.checked) selectedIds.add(Number(cb.dataset.eid));
          else selectedIds.delete(Number(cb.dataset.eid));
        }
      });
      updateLettrageBar();
    });
  }
  const btnLtr = $('btn-lettrer');
  if (btnLtr) {
    btnLtr.addEventListener('click', async () => {
      if (selectedIds.size < 2) return;
      const res = await fetch('/api/ecritures/lettrer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ecriture_ids: [...selectedIds] }),
      });
      const body = await res.json();
      if (body.ok) {
        selectedIds.clear();
        if (body.data) {
          await replaceAll('ecritures', body.data.ecritures);
          await loadLocal();
        }
        updateLettrageBar();
      } else {
        alert(body.error || 'Erreur lettrage');
      }
    });
  }
  const btnDel = $('btn-delettrer');
  if (btnDel) {
    btnDel.addEventListener('click', async () => {
      if (!selectedIds.size) return;
      if (!confirm('Délettrer ces écritures ?')) return;
      const res = await fetch('/api/ecritures/delettrer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ecriture_ids: [...selectedIds] }),
      });
      const body = await res.json();
      if (body.ok) {
        selectedIds.clear();
        if (body.data) {
          await replaceAll('ecritures', body.data.ecritures);
          await loadLocal();
        }
        updateLettrageBar();
      } else {
        alert(body.error || 'Erreur délettrage');
      }
    });
  }
}

// ---------- EF-33 : onglet Immobilisations ----------

async function renderImmos() {
  const tbody = document.querySelector('#immos-table tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  let immos = [];
  try {
    const body = await (await fetch('/api/immobilisations')).json();
    if (body.ok) immos = body.immobilisations;
  } catch (e) { /* hors ligne */ }
  const compteName = (id) => state.comptes.find((c) => c.id === id)?.numero || id;
  for (const immo of immos) {
    const tr = document.createElement('tr');
    const vnc = immo.valeur_origine; // VNC simplifiée : valeur - amortissements cumulés côté serveur non stocké ; affichage brut
    const cells = [
      compteName(immo.compte_id), immo.libelle, immo.date_mise_service,
      Number(immo.valeur_origine).toFixed(2), '—', Number(vnc).toFixed(2),
      `${immo.duree_mois} mois`, immo.statut,
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    const tdDel = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Supprimer';
    btn.addEventListener('click', async () => {
      await fetch(`/api/immobilisations/${immo.id}/delete`, { method: 'POST' });
      renderImmos();
    });
    tdDel.appendChild(btn);
    tr.appendChild(tdDel);
    tbody.appendChild(tr);
  }
  if (!immos.length) {
    tbody.innerHTML = '<tr><td colspan="9">Aucune immobilisation.</td></tr>';
  }
}

function setupImmoForm() {
  const fCompte = $('i-compte');
  createAutocomplete({
    input: fCompte,
    getItems: () => state.comptes.filter((c) => String(c.numero).startsWith('2')),
    getText: compteText,
    onSelect: (c) => { fCompte.dataset.id = c.id; },
  });
  $('immo-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const compte = state.comptes.find((c) => c.id === Number(fCompte.dataset.id))
      || state.comptes.find((c) => c.numero === fCompte.value.trim());
    if (!compte) { alert('Choisissez un compte de classe 2.'); return; }
    const res = await fetch('/api/immobilisations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        compte_id: compte.id,
        libelle: $('i-libelle').value.trim(),
        date_mise_service: $('i-date').value,
        valeur_origine: Number($('i-valeur').value) || 0,
        duree_mois: Number($('i-duree').value) || 60,
      }),
    });
    const body = await res.json();
    if (!body.ok) { alert(body.error || 'Erreur'); return; }
    $('i-libelle').value = '';
    $('i-valeur').value = '';
    renderImmos();
  });
  const btnAmort = $('btn-amortir');
  if (btnAmort) {
    btnAmort.addEventListener('click', async () => {
      const date = $('amort-date').value || new Date().toISOString().slice(0, 10);
      const res = await fetch('/api/immobilisations/amortir', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date }),
      });
      const body = await res.json();
      alert(body.ok ? `${body.nb_immos} dotation(s) générée(s).` : (body.error || 'Erreur'));
    });
  }
}

const state = {
  comptes: [],
  journaux: [],
  exercices: [],
  ecritures: [],
  role: 'comptable',
  filters: { journal_id: null, compte_id: null, montantMin: null, montantMax: null, etat: '' },
};

const journalText = (j) => `${j.code} — ${j.libelle}`;
const compteText = (c) => `${c.numero} — ${c.libelle}`;
const journalName = (id) => state.journaux.find((j) => j.id === id)?.code || id;
const compteName = (id) => state.comptes.find((c) => c.id === id)?.numero || id;
const exerciceLabel = (id) => {
  const x = state.exercices.find((e) => e.id === id);
  return x ? `${x.date_debut} → ${x.date_fin}` : 'Aucun';
};

function setConnStatus(online, extra) {
  const el = $('conn-status');
  el.textContent = online ? 'En ligne' : 'Hors ligne';
  el.className = 'badge ' + (online ? 'badge-online' : 'badge-offline');
  if (extra && extra.sent > 0) {
    el.textContent += ` — ${extra.sent} sync`;
  }
}

async function refreshChangesCount() {
  const changes = await getChanges();
  $('changes-count').textContent = String(changes.length);
  // EF-29 : nb d'opérations depuis la dernière synchro, visible à côté du statut
  const el = $('sync-status');
  if (el) {
    el.textContent = changes.length === 0
      ? 'Synchronisé — 0 opération en attente'
      : `${changes.length} opération(s) en attente de synchro`;
  }
}

// ---------- Données ----------

async function loadLocal() {
  state.comptes = await getAll('comptes');
  state.journaux = await getAll('journaux');
  state.exercices = await getAll('exercices');
  state.ecritures = await getAll('ecritures');
  renderFilters();
  renderEcritures();
  renderComptes();
  renderExercices();
  renderChanges();
  renderExerciceSelect();
  await refreshChangesCount();
}

async function loadFromServer() {
  try {
    const res = await fetch('/api/db');
    if (!res.ok) return false;
    const body = await res.json();
    if (body.ok) {
      // EF-10 : client connecté -> on applique la mise à jour de schéma si nécessaire
      const serverVersion = body.data.schema_version;
      if (serverVersion && serverVersion > getSchemaVersion()) {
        const schemaRes = await fetch('/api/schema');
        if (schemaRes.ok) {
          const schema = await schemaRes.json();
          if (schema.ok) await applySchemaMigrations(getSchemaVersion(), schema.migrations);
        }
      }
      await replaceAll('comptes', body.data.comptes);
      await replaceAll('journaux', body.data.journaux);
      await replaceAll('exercices', body.data.exercices || []);
      await replaceAll('ecritures', body.data.ecritures);
      await loadLocal();
      return true;
    }
  } catch (e) {
    // hors ligne : on garde les données locales
  }
  return false;
}

// ---------- Onglet Écritures ----------

function filteredEcritures() {
  const f = state.filters;
  return state.ecritures.filter((e) => {
    if (f.journal_id != null && e.journal_id !== f.journal_id) return false;
    if (f.compte_id != null && e.compte_id !== f.compte_id) return false;
    if (f.etat && e.etat !== f.etat) return false;
    if (f.montantMin != null || f.montantMax != null) {
      const amount = Number(e.debit) > 0 ? Number(e.debit) : Number(e.credit);
      if (f.montantMin != null && amount < f.montantMin) return false;
      if (f.montantMax != null && amount > f.montantMax) return false;
    }
    return true;
  });
}

function renderFilters() {
  if (!renderFilters._done) {
    const fj = $('flt-journal');
    createAutocomplete({
      input: fj,
      getItems: () => state.journaux,
      getText: journalText,
      onSelect: (j) => {
        state.filters.journal_id = j.id;
        renderEcritures();
      },
    });
    fj.addEventListener('input', () => {
      if (!fj.value.trim()) {
        state.filters.journal_id = null;
        renderEcritures();
      }
    });
    const fc = $('flt-compte');
    createAutocomplete({
      input: fc,
      getItems: () => state.comptes,
      getText: compteText,
      onSelect: (c) => {
        state.filters.compte_id = c.id;
        renderEcritures();
      },
    });
    fc.addEventListener('input', () => {
      if (!fc.value.trim()) {
        state.filters.compte_id = null;
        renderEcritures();
      }
    });
    $('flt-montant-min').addEventListener('input', (ev) => {
      const v = ev.target.value;
      state.filters.montantMin = v === '' ? null : Number(v);
      renderEcritures();
    });
    $('flt-montant-max').addEventListener('input', (ev) => {
      const v = ev.target.value;
      state.filters.montantMax = v === '' ? null : Number(v);
      renderEcritures();
    });
    $('flt-etat').addEventListener('change', (ev) => {
      state.filters.etat = ev.target.value;
      renderEcritures();
    });
    $('btn-flt-reset').addEventListener('click', () => {
      state.filters = { journal_id: null, compte_id: null, montantMin: null, montantMax: null, etat: '' };
      fj.value = '';
      fc.value = '';
      $('flt-montant-min').value = '';
      $('flt-montant-max').value = '';
      $('flt-etat').value = '';
      renderEcritures();
    });
    renderFilters._done = true;
  }
}

function renderExerciceSelect() {
  const sel = $('f-exercice');
  const current = sel.value;
  sel.innerHTML = '<option value="">Aucun</option>';
  for (const x of state.exercices) {
    const opt = document.createElement('option');
    opt.value = x.id;
    opt.textContent = `${x.date_debut} → ${x.date_fin}`;
    sel.appendChild(opt);
  }
  sel.value = current;
}

function autoSelectExercice(dateStr) {
  const x = state.exercices.find(
    (e) => dateStr && e.date_debut <= dateStr && dateStr <= e.date_fin,
  );
  $('f-exercice').value = x ? String(x.id) : '';
}

function ecritureColumns() {
  return [
    { key: 'date', label: 'Date', type: 'date', editable: true },
    {
      key: 'journal_id', label: 'Journal', type: 'autocomplete', editable: true,
      items: () => state.journaux,
      getText: journalText,
      format: (v) => journalName(v),
    },
    {
      key: 'compte_id', label: 'Compte', type: 'autocomplete', editable: true,
      items: () => state.comptes,
      getText: compteText,
      format: (v) => compteName(v),
    },
    { key: 'libelle', label: 'Libellé', type: 'text', editable: true },
    { key: 'debit', label: 'Débit', type: 'number', editable: true, format: (v) => Number(v).toFixed(2) },
    { key: 'credit', label: 'Crédit', type: 'number', editable: true, format: (v) => Number(v).toFixed(2) },
    {
      key: 'etat', label: 'État', type: 'select', editable: true,
      options: () => ETATS,
      format: (v) => (ETATS.find((e) => e.value === (v || 'brouillon')) || {}).label || v,
    },
    {
      key: 'lettrage_code', label: 'Lettrage', type: 'text', editable: false,
      format: (v) => v || '—',
    },
    {
      key: 'exercice_id', label: 'Exercice', type: 'select', editable: true,
      options: () => [{ value: '', label: 'Aucun' }, ...state.exercices.map((x) => ({ value: x.id, label: `${x.date_debut} → ${x.date_fin}` }))],
      format: (v) => exerciceLabel(v),
      validate: (v, row) => {
        const x = state.exercices.find((e) => e.id === v);
        if (x && row.date && !(x.date_debut <= row.date <= x.date_fin)) {
          return `date ${row.date} hors exercice (${x.date_debut}..${x.date_fin})`;
        }
        return null;
      },
    },
    { key: 'delete', label: '', type: 'delete' },
  ];
}

function renderEcritures() {
  const tbody = document.querySelector('#ecritures-table tbody');
  const rows = [...filteredEcritures()].sort((a, b) => (a.date < b.date ? 1 : -1));
  renderEditableGrid(tbody, ecritureColumns(), rows, {
    onCommit: async (row, key, value) => {
      const updated = { ...row, [key]: value };
      if (key === 'date' && row.exercice_id != null) {
        const x = state.exercices.find((e) => e.id === row.exercice_id);
        if (x && !(x.date_debut <= value <= x.date_fin)) return; // refusé par validate, garde-fou
      }
      await put('ecritures', updated);
      await enqueueChange({
        op: 'update_ecriture',
        key: `upd:ecriture:${row.id}`,
        data: {
          id: row.id,
          date: updated.date,
          journal_id: updated.journal_id,
          compte_id: updated.compte_id,
          libelle: updated.libelle,
          debit: updated.debit,
          credit: updated.credit,
          etat: updated.etat || 'brouillon',
          exercice_id: updated.exercice_id ?? null,
        },
      });
      notifyChanged();
      await loadLocal();
    },
    onDelete: async (row) => {
      await del('ecritures', row.id);
      await enqueueChange({ op: 'delete_ecriture', key: `del:ecriture:${row.id}`, data: { id: row.id } });
      notifyChanged();
      await loadLocal();
    },
  });
  tbody.querySelectorAll('tr').forEach((tr, i) => {
    if (tr.querySelector('input[data-eid]')) return;
    const td = document.createElement('td');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.eid = String(rows[i]?.id ?? '');
    cb.checked = selectedIds.has(rows[i]?.id);
    cb.addEventListener('change', () => {
      const id = Number(cb.dataset.eid);
      if (cb.checked) selectedIds.add(id); else selectedIds.delete(id);
      updateLettrageBar();
    });
    td.appendChild(cb);
    tr.insertBefore(td, tr.firstChild);
  });
  updateLettrageBar();
}

function setupEcritureForm() {
  const fj = $('f-journal');
  const fc = $('f-compte');
  createAutocomplete({
    input: fj,
    getItems: () => state.journaux,
    getText: journalText,
    onSelect: (j) => { fj.dataset.id = j.id; },
  });
  createAutocomplete({
    input: fc,
    getItems: () => state.comptes,
    getText: compteText,
    onSelect: (c) => { fc.dataset.id = c.id; },
  });
  $('f-date').addEventListener('change', (ev) => autoSelectExercice(ev.target.value));

  $('ecriture-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errEl = $('form-error');
    errEl.textContent = '';
    const date = $('f-date').value;
    let journal = state.journaux.find((j) => j.id === Number(fj.dataset.id))
      || state.journaux.find((j) => j.code === fj.value.trim());
    let compte = state.comptes.find((c) => c.id === Number(fc.dataset.id))
      || state.comptes.find((c) => c.numero === fc.value.trim());
    if (!journal) {
      const id = Date.now();
      journal = { id, code: fj.value.trim().toUpperCase().slice(0, 10), libelle: fj.value.trim() };
      await put('journaux', journal);
      await enqueueChange({ op: 'insert_journal', key: `ins:journal:${id}`, data: { code: journal.code, libelle: journal.libelle } });
    }
    if (!compte) {
      const id = Date.now() + 1;
      compte = { id, numero: fc.value.trim(), libelle: fc.value.trim() };
      await put('comptes', compte);
      await enqueueChange({ op: 'insert_compte', key: `ins:compte:${id}`, data: { numero: compte.numero, libelle: compte.libelle } });
    }
    const exerciceId = $('f-exercice').value ? Number($('f-exercice').value) : null;
    const ex = state.exercices.find((e) => e.id === exerciceId);
    if (ex && date && !(ex.date_debut <= date <= ex.date_fin)) {
      errEl.textContent = `La date ${date} dépasse les bornes de l'exercice (${ex.date_debut} → ${ex.date_fin}).`;
      return;
    }
    const data = {
      date,
      journal_id: journal.id,
      compte_id: compte.id,
      libelle: $('f-libelle').value.trim(),
      debit: Number($('f-debit').value) || 0,
      credit: Number($('f-credit').value) || 0,
      etat: $('f-etat').value,
      exercice_id: exerciceId,
    };
    if (!data.libelle) return;
    const localId = Date.now() + Math.floor(Math.random() * 1000);
    await put('ecritures', { ...data, id: localId });
    await enqueueChange({ op: 'insert_ecriture', key: `ins:ecriture:${localId}`, data });
    notifyChanged();
    $('f-libelle').value = '';
    $('f-debit').value = '0';
    $('f-credit').value = '0';
    await loadLocal();
  });
}

// ---------- Onglet Comptes ----------

function renderComptes() {
  const tbody = document.querySelector('#comptes-table tbody');
  renderEditableGrid(
    tbody,
    [
      { key: 'numero', label: 'Numéro', type: 'text', editable: true },
      { key: 'libelle', label: 'Libellé', type: 'text', editable: true },
      { key: 'delete', label: '', type: 'delete' },
    ],
    state.comptes,
    {
      onCommit: async (row, key, value) => {
        const updated = { ...row, [key]: value };
        await put('comptes', updated);
        await enqueueChange({
          op: 'update_compte',
          key: `upd:compte:${row.id}`,
          data: { id: row.id, numero: updated.numero, libelle: updated.libelle },
        });
        notifyChanged();
        await loadLocal();
      },
      onDelete: async (row) => {
        await del('comptes', row.id);
        await enqueueChange({ op: 'delete_compte', key: `del:compte:${row.id}`, data: { id: row.id } });
        notifyChanged();
        await loadLocal();
      },
    },
  );
}

function setupCompteForm() {
  $('compte-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = Date.now();
    const data = { numero: $('c-numero').value.trim(), libelle: $('c-libelle').value.trim() };
    if (!data.numero || !data.libelle) return;
    await put('comptes', { id, ...data });
    await enqueueChange({ op: 'insert_compte', key: `ins:compte:${id}`, data });
    notifyChanged();
    $('c-numero').value = '';
    $('c-libelle').value = '';
    await loadLocal();
  });
}

// ---------- Onglet Exercices ----------

function renderExercices() {
  const tbody = document.querySelector('#exercices-table tbody');
  const validateBornes = (v, row) => {
    const debut = row.date_debut;
    const fin = row.date_fin;
    if (debut && fin && debut > fin) return `date_debut (${debut}) postérieure à date_fin (${fin})`;
    return null;
  };
  renderEditableGrid(
    tbody,
    [
      { key: 'date_debut', label: 'Date de début', type: 'date', editable: true, validate: validateBornes },
      { key: 'date_fin', label: 'Date de fin', type: 'date', editable: true, validate: validateBornes },
      { key: 'delete', label: '', type: 'delete' },
    ],
    state.exercices,
    {
      onCommit: async (row, key, value) => {
        const updated = { ...row, [key]: value };
        if (updated.date_debut && updated.date_fin && updated.date_debut > updated.date_fin) return;
        await put('exercices', updated);
        await enqueueChange({
          op: 'update_exercice',
          key: `upd:exercice:${row.id}`,
          data: { id: row.id, date_debut: updated.date_debut, date_fin: updated.date_fin },
        });
        notifyChanged();
        await loadLocal();
      },
      onDelete: async (row) => {
        await del('exercices', row.id);
        await enqueueChange({ op: 'delete_exercice', key: `del:exercice:${row.id}`, data: { id: row.id } });
        notifyChanged();
        await loadLocal();
      },
    },
  );
}

function setupExerciceForm() {
  $('exercice-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = { date_debut: $('x-debut').value, date_fin: $('x-fin').value };
    if (!data.date_debut || !data.date_fin) return;
    if (data.date_debut > data.date_fin) {
      $('x-fin').classList.add('cell-error');
      return;
    }
    $('x-fin').classList.remove('cell-error');
    const id = Date.now();
    await put('exercices', { id, ...data });
    await enqueueChange({ op: 'insert_exercice', key: `ins:exercice:${id}`, data });
    notifyChanged();
    $('x-debut').value = '';
    $('x-fin').value = '';
    await loadLocal();
  });
}

// ---------- Blocs de changement / Historique ----------

async function renderChanges() {
  const list = $('changes-list');
  list.innerHTML = '';
  const changes = await getChanges();
  for (const c of changes) {
    const li = document.createElement('li');
    const label = `${c.op} — ${c.data?.libelle || c.data?.id || ''} (${c.created_at || ''})`;
    li.innerHTML = `<span>${label}</span>`;
    list.appendChild(li);
  }
  if (changes.length === 0) {
    list.innerHTML = '<li><span>Aucun changement en attente.</span></li>';
  }
}

async function renderFecImports() {
  const list = $('fec-imports-list');
  list.innerHTML = '';
  try {
    const res = await fetch('/api/fec/imports');
    if (!res.ok) throw new Error('offline');
    const body = await res.json();
    if (!body.ok) throw new Error('err');
    for (const imp of body.imports) {
      const li = document.createElement('li');
      li.innerHTML = `<span>${imp.filename} — ${imp.nb_inserees} insérée(s), ${imp.nb_doublons} doublon(s) ignoré(s) <em>(${imp.created_at})</em></span>`;
      list.appendChild(li);
    }
    if (body.imports.length === 0) {
      list.innerHTML = '<li><span>Aucun fichier FEC importé.</span></li>';
    }
  } catch (e) {
    list.innerHTML = '<li><span>Liste indisponible hors ligne.</span></li>';
  }
}

function renderFecResult(result) {
  const el = $('fec-result');
  const parts = [
    `${result.lignes} ligne(s) lue(s)`,
    `${result.inserees} insérée(s)`,
    `${result.doublons} doublon(s) ignoré(s)`,
  ];
  if (result.journaux_crees > 0) parts.push(`${result.journaux_crees} journal(x) créé(s)`);
  if (result.comptes_crees > 0) parts.push(`${result.comptes_crees} compte(s) créé(s)`);
  el.textContent = parts.join(' — ');
  el.dataset.state = result.erreurs.length > 0 ? 'error' : 'ok';
  if (result.erreurs.length > 0) {
    const ul = document.createElement('ul');
    for (const err of result.erreurs.slice(0, 20)) {
      const li = document.createElement('li');
      li.innerHTML = `<span>${err}</span>`;
      ul.appendChild(li);
    }
    el.appendChild(ul);
  }
}

async function importFec(file) {
  const el = $('fec-result');
  el.textContent = 'Import en cours…';
  el.dataset.state = '';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/fec/import', { method: 'POST', body: formData });
    const body = await res.json();
    if (!res.ok || !body.ok) {
      el.textContent = body.error || `Erreur serveur (${res.status})`;
      el.dataset.state = 'error';
      return;
    }
    renderFecResult(body.result);
    if (body.data) {
      await replaceAll('comptes', body.data.comptes);
      await replaceAll('journaux', body.data.journaux);
      await replaceAll('ecritures', body.data.ecritures);
      await loadLocal();
    }
    await renderFecImports();
  } catch (e) {
    el.textContent = 'Import impossible hors ligne.';
    el.dataset.state = 'error';
  }
}

async function renderHistory() {
  const list = $('history-list');
  list.innerHTML = '';
  try {
    const res = await fetch('/api/history');
    if (!res.ok) throw new Error('offline');
    const body = await res.json();
    if (!body.ok) throw new Error('err');
    for (const h of body.history) {
      const li = document.createElement('li');
      li.innerHTML = `<span>#${h.id} — ${h.label} <em>(${h.created_at})</em></span>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Restaurer';
      btn.addEventListener('click', () => restoreState(h.id));
      li.appendChild(btn);
      list.appendChild(li);
    }
    if (body.history.length === 0) {
      list.innerHTML = '<li><span>Aucun snapshot dans l\'historique.</span></li>';
    }
  } catch (e) {
    list.innerHTML = '<li><span>Historique indisponible hors ligne.</span></li>';
  }
}

async function restoreState(historyId) {
  const res = await fetch(`/api/restore/${historyId}`, { method: 'POST' });
  if (!res.ok) return;
  const body = await res.json();
  if (body.ok) {
    await replaceAll('comptes', body.data.comptes);
    await replaceAll('journaux', body.data.journaux);
    await replaceAll('exercices', body.data.exercices || []);
    await replaceAll('ecritures', body.data.ecritures);
    notifyChanged();
    await loadLocal();
  }
}

// ---------- Onglets ----------

// ---------- EF-11 : onglets selon le rôle ----------

const ROLE_LABELS = {
  'administrateur': 'Administrateur',
  'expert-comptable': 'Expert-comptable',
  'comptable': 'Comptable',
};

async function renderUsers() {
  const tbody = document.querySelector('#users-table tbody');
  tbody.innerHTML = '';
  const res = await fetch('/api/users');
  if (!res.ok) {
    tbody.innerHTML = '<tr><td colspan="4">Accès réservé à l\'administrateur.</td></tr>';
    return;
  }
  const body = await res.json();
  for (const u of body.users) {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td');
    tdName.textContent = u.username;
    const tdRole = document.createElement('td');
    const sel = document.createElement('select');
    for (const r of Object.keys(ROLE_LABELS)) {
      const opt = document.createElement('option');
      opt.value = r;
      opt.textContent = ROLE_LABELS[r];
      if (r === u.role) opt.selected = true;
      sel.appendChild(opt);
    }
    tdRole.appendChild(sel);
    const tdPwd = document.createElement('td');
    const pwd = document.createElement('input');
    pwd.type = 'password';
    pwd.placeholder = '(inchangé)';
    pwd.minLength = 8;
    tdPwd.appendChild(pwd);
    const tdActions = document.createElement('td');
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'Enregistrer';
    save.addEventListener('click', async () => {
      const data = { role: sel.value };
      if (pwd.value) data.password = pwd.value;
      await fetch(`/api/users/${encodeURIComponent(u.username)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      renderUsers();
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = 'Supprimer';
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/users/${encodeURIComponent(u.username)}/delete`, { method: 'POST' });
      renderUsers();
    });
    tdActions.appendChild(save);
    tdActions.appendChild(delBtn);
    tr.appendChild(tdName);
    tr.appendChild(tdRole);
    tr.appendChild(tdPwd);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  }
}

function setupUserForm() {
  $('user-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('u-username').value.trim(),
        password: $('u-password').value,
        role: $('u-role').value,
      }),
    });
    if (res.ok) {
      $('u-username').value = '';
      $('u-password').value = '';
      renderUsers();
    }
  });
}

async function renderClients() {
  const tbody = document.querySelector('#clients-table tbody');
  tbody.innerHTML = '';
  const res = await fetch('/api/clients');
  if (!res.ok) {
    tbody.innerHTML = '<tr><td colspan="9">Accès réservé à l\'administrateur ou à l\'expert-comptable.</td></tr>';
    return;
  }
  const body = await res.json();
  const canEditLegal = state.role === 'administrateur' || state.role === 'expert-comptable';
  const typesSociete = await (await fetch('/api/cerfa/types-societe')).json();
  const typeOptions = typesSociete.ok ? typesSociete.types : [];
  for (const c of body.clients) {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td');
    tdName.textContent = c.username;
    const tdRole = document.createElement('td');
    tdRole.textContent = ROLE_LABELS[c.role] || c.role;
    const tdSociete = document.createElement('td');
    const tdSiren = document.createElement('td');
    const tdType = document.createElement('td');
    if (canEditLegal) {
      const s = document.createElement('input');
      s.type = 'text';
      s.value = c.societe || '';
      s.placeholder = 'Société';
      const n = document.createElement('input');
      n.type = 'text';
      n.value = c.siren || '';
      n.placeholder = 'SIREN';
      const sel = document.createElement('select');
      sel.innerHTML = '<option value="">—</option>' + typeOptions.map(t => `<option value="${t.code}"${c.type_societe === t.code ? ' selected' : ''}>${t.label}</option>`).join('');
      const save = document.createElement('button');
      save.type = 'button';
      save.textContent = 'Enregistrer';
      save.addEventListener('click', async () => {
        await fetch(`/api/users/${encodeURIComponent(c.username)}/update`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ societe: s.value, siren: n.value, type_societe: sel.value }),
        });
        renderClients();
      });
      tdSociete.appendChild(s);
      tdSiren.appendChild(n);
      tdType.appendChild(sel);
      tdSiren.appendChild(save);
    } else {
      tdSociete.textContent = c.societe || '';
      tdSiren.textContent = c.siren || '';
      const opt = typeOptions.find(t => t.code === c.type_societe);
      tdType.textContent = opt ? opt.label : (c.type_societe || '');
    }
    const tdSize = document.createElement('td');
    tdSize.textContent = `${(c.db.size_bytes / 1024).toFixed(1)} Ko`;
    const tdNb = document.createElement('td');
    tdNb.textContent = String(c.db.nb_ecritures);
    const tdVer = document.createElement('td');
    tdVer.textContent = `v${c.db.schema_version}`;
    const tdHist = document.createElement('td');
    tdHist.textContent = c.db.last_snapshot || '—';
    for (const td of [tdName, tdRole, tdSociete, tdSiren, tdType, tdSize, tdNb, tdVer, tdHist]) tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

// ---------- EF-13 / EF-14 : vue Traitement et vue Cerfa & EDI ----------

const CERFA_LIST = [
  { type: 'liasse', label: 'Liasse (2050/2051/2052)' },
  { type: 'is', label: 'IS (2065)' },
  { type: 'tva', label: 'TVA (3310-CA3)' },
];

function setupTraitementSubTabs() {
  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.sub-panel').forEach((p) => { p.hidden = p.id !== `sub-${btn.dataset.sub}`; });
      if (btn.dataset.sub === 'is') renderIS();
      if (btn.dataset.sub === 'tva') renderTVA();
      if (btn.dataset.sub === 'banque') renderBanque();
      if (btn.dataset.sub === 'liasse') renderLiasse();
      if (btn.dataset.sub === 'documents') renderDocLignes();
    });
  });
  $('btn-go-cerfa').addEventListener('click', () => $('tab-cerfa').click());

  async function uploadPdfFiles(files) {
    const pdfs = [...files].filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length === 0) return;
    const fd = new FormData();
    for (const f of pdfs) fd.append('files', f);
    fd.append('type_document', $('banque-type-doc').value);
    const res = await fetch('/api/banque/ocr', { method: 'POST', body: fd });
    const body = await res.json();
    $('banque-msg').textContent = body.ok
      ? `${body.lignes.length} ligne(s) proposées depuis ${pdfs.length} PDF.`
      : (body.error || `Erreur (${res.status})`);
    renderBanque();
  }

  $('banque-upload-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    await uploadPdfFiles($('banque-file').files);
    $('banque-file').value = '';
  });

  const dz = $('banque-dropzone');
  dz.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dz.classList.remove('dragover');
    await uploadPdfFiles(ev.dataTransfer.files);
  });

  // EF-19 : documents comptables -> pipeline OCR -> LLM (tools) -> brouillons
  async function uploadDocuments(files) {
    if (!files || files.length === 0) return;
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    fd.append('type_document', $('doc-type-doc').value);
    const res = await fetch('/api/traitement/documents', { method: 'POST', body: fd });
    const body = await res.json();
    $('doc-msg').textContent = body.ok
      ? `${body.lignes.length} ligne(s) proposées depuis ${files.length} document(s).`
      : (body.error || `Erreur (${res.status})`);
    if (body.ok) await renderDocLignes();
  }

  $('doc-upload-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const files = [...$('doc-files').files, ...$('doc-dir').files];
    await uploadDocuments(files);
    $('doc-files').value = '';
    $('doc-dir').value = '';
  });

  const dz2 = $('doc-dropzone');
  dz2.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    dz2.classList.add('dragover');
  });
  dz2.addEventListener('dragleave', () => dz2.classList.remove('dragover'));
  dz2.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dz2.classList.remove('dragover');
    await uploadDocuments(ev.dataTransfer.files);
  });
}

// --- EF-17 / EF-19 : lignes proposées (brouillons éditables + validation/apprentissage) ---

async function fetchLignes() {
  try {
    const body = await (await fetch('/api/banque/lignes')).json();
    return body.ok ? body.lignes : [];
  } catch (e) {
    return [];
  }
}

function renderLignes(tbody, lignes, withSource) {
  const rows = lignes.map((l) => ({
    ...l,
    compte_label: l.compte_numero
      ? `${l.compte_numero} (conf. ${(l.confiance * 100).toFixed(0)}%)`
      : '—',
  }));
  const columns = [];
  if (withSource) columns.push({ key: 'source', label: 'Source', type: 'text', editable: false });
  columns.push(
    { key: 'date', label: 'Date', type: 'date', editable: true },
    { key: 'libelle', label: 'Libellé', type: 'text', editable: true },
    { key: 'montant', label: 'Montant', type: 'number', editable: true },
    {
      key: 'compte_id', label: 'Compte', type: 'select', editable: true,
      options: () => [
        { value: '', label: '—' },
        ...state.comptes.map((c) => ({ value: c.id, label: `${c.numero} — ${c.libelle}` })),
      ],
      format: (v, row) => row.compte_label || '—',
    },
    {
      key: 'etat', label: 'État', type: 'select', editable: true,
      options: () => [
        { value: 'brouillon', label: 'brouillon' },
        { value: 'valide', label: 'valide' },
        { value: 'erreur', label: 'erreur' },
        { value: 'doublon', label: 'doublon' },
        { value: 'duplicata', label: 'duplicata' },
      ],
      format: (v) => v || 'brouillon',
    },
    {
      key: 'piece', label: 'PJ', type: 'link', editable: false,
      href: (row) => `/api/banque/lignes/${row.id}/piece`, linkLabel: 'PJ',
    },
    { key: 'valider', label: '', type: 'action', actionLabel: 'Valider' },
  );
  renderEditableGrid(tbody, columns, rows, {
    onCommit: async (row, key, value) => {
      if (key === 'etat') {
        await fetch(`/api/banque/lignes/${row.id}/etat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ etat: value }),
        });
      } else {
        await fetch(`/api/banque/lignes/${row.id}/update`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [key]: value }),
        });
      }
      renderBanque();
      renderDocLignes();
    },
    onAction: async (row) => {
      await fetch(`/api/banque/lignes/${row.id}/valider`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ compte_id: row.compte_id }),
      });
      renderBanque();
      renderDocLignes();
    },
  });
}

async function renderBanque() {
  renderLignes(document.querySelector('#banque-table tbody'), await fetchLignes(), false);
}

async function renderDocLignes() {
  renderLignes(document.querySelector('#doc-table tbody'), await fetchLignes(), true);
}

async function renderIS() {
  const el = $('is-result');
  try {
    const body = await (await fetch('/api/traitement/is')).json();
    if (body.ok) {
      el.innerHTML = `<p>Bénéfice comptable : <strong>${body.is.benefice.toFixed(2)} €</strong><br>`
        + `Taux normal ${(body.is.taux_normal * 100).toFixed(0)} % — taux réduit PME ${(body.is.taux_reduit * 100).toFixed(0)} % jusqu'à ${body.is.seuil_taux_reduit.toFixed(2)} €<br>`
        + `<strong>IS dû : ${body.is.is.toFixed(2)} €</strong></p>`;
    }
  } catch (e) {
    el.textContent = 'Calcul IS indisponible hors ligne.';
  }
}

async function renderTVA() {
  const el = $('tva-result');
  try {
    const body = await (await fetch('/api/traitement/tva')).json();
    if (body.ok) {
      el.innerHTML = `<p>TVA collectée (4457) : <strong>${body.tva.collectee.toFixed(2)} €</strong><br>`
        + `TVA déductible (4456) : ${body.tva.deductible.toFixed(2)} €<br>`
        + `<strong>TVA à payer : ${body.tva.a_payer.toFixed(2)} €</strong> — Crédit de TVA : ${body.tva.credit_tva.toFixed(2)} €</p>`;
    }
  } catch (e) {
    el.textContent = 'Calcul TVA indisponible hors ligne.';
  }
}

// --- Liasse fiscale éditable + exercices ---

const LIASSE_FORMS_IS = [
  { cerfa: '2065', label: '2065 — Déclaration IS' },
  { cerfa: '2050', label: '2050 — Bilan actif' },
  { cerfa: '2051', label: '2051 — Bilan passif' },
  { cerfa: '2052', label: '2052 — Compte de résultat (charges)' },
  { cerfa: '2053', label: '2053 — Compte de résultat (produits)' },
];
const LIASSE_FORMS_SCI_IR = [
  { cerfa: '2072-S', label: '2072-S — Revenus fonciers SCI' },
  { cerfa: '2072-S-A1', label: '2072-S-A1 — Détail par immeuble' },
];

let liasseXmlCourant = '';

async function renderLiasse() {
  await renderExercices();
  const sel = $('liasse-form-select');
  if (!sel) return;
  let profile = { type_societe: '' };
  try {
    const r = await (await fetch('/api/me/profile')).json();
    if (r.ok) profile = r.profile;
  } catch (e) {}
  const forms = profile.type_societe === 'SCI_IR' ? LIASSE_FORMS_SCI_IR : LIASSE_FORMS_IS;
  sel.innerHTML = forms.map(f => `<option value="${f.cerfa}">${f.label}</option>`).join('');
  await chargerLiasseForm();
}

async function chargerLiasseForm() {
  const cerfa = $('liasse-form-select').value;
  const tbody = document.querySelector('#liasse-edit-table tbody');
  tbody.innerHTML = '';
  try {
    const res = await fetch(`/api/liasses/${cerfa}`);
    if (!res.ok) { tbody.innerHTML = '<tr><td colspan="3">Erreur chargement</td></tr>'; return; }
    liasseXmlCourant = await res.text();
    const doc = new DOMParser().parseFromString(liasseXmlCourant, 'application/xml');
    const form = doc.querySelector(`formulaire[numero="${cerfa}"], formulaire[numero="${cerfa.split('-')[0]}"]`);
    const cases = form ? form.querySelectorAll('case') : doc.querySelectorAll('case');
    const lignes = form ? form.querySelectorAll('ligne') : [];
    const all = cases.length > 0 ? cases : lignes;
    for (const c of all) {
      const tr = document.createElement('tr');
      const tdCode = document.createElement('td');
      tdCode.textContent = c.getAttribute('code') || c.getAttribute('numero') || '';
      tdCode.className = 'case-code';
      const tdLib = document.createElement('td');
      tdLib.textContent = c.getAttribute('libelle') || '';
      const tdMont = document.createElement('td');
      const inp = document.createElement('input');
      inp.type = 'number'; inp.step = '0.01'; inp.className = 'montant-input';
      inp.value = c.getAttribute('montant') || '0.00';
      inp.dataset.case = tdCode.textContent;
      tdMont.appendChild(inp);
      tr.appendChild(tdCode); tr.appendChild(tdLib); tr.appendChild(tdMont);
      tbody.appendChild(tr);
    }
    const a = $('dl-liasse-xml-edit');
    if (a) {
      const blob = new Blob([liasseXmlCourant], { type: 'application/xml' });
      a.href = URL.createObjectURL(blob);
      a.setAttribute('download', `liasse-${cerfa}.xml`);
    }
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="3">Erreur : ${e.message}</td></tr>`;
  }
}

function majXmlDepuisTable() {
  const doc = new DOMParser().parseFromString(liasseXmlCourant, 'application/xml');
  for (const inp of document.querySelectorAll('.montant-input')) {
    const code = inp.dataset.case;
    const el = doc.querySelector(`case[code="${code}"], ligne[numero="${code}"]`);
    if (el) el.setAttribute('montant', parseFloat(inp.value || '0').toFixed(2));
  }
  liasseXmlCourant = new XMLSerializer().serializeToString(doc);
  const a = $('dl-liasse-xml-edit');
  if (a) {
    const blob = new Blob([liasseXmlCourant], { type: 'application/xml' });
    a.href = URL.createObjectURL(blob);
  }
  return liasseXmlCourant;
}

function setupLiasseForm() {
  const sel = $('liasse-form-select');
  if (!sel) return;
  sel.addEventListener('change', chargerLiasseForm);
  const btnGen = $('btn-liasse-generer');
  if (btnGen) btnGen.addEventListener('click', async () => {
    const cerfa = sel.value;
    const res = await fetch(`/api/liasses/${cerfa}`);
    if (res.ok) { liasseXmlCourant = await res.text(); await chargerLiasseForm(); }
  });
  const btnSave = $('btn-liasse-sauvegarder');
  if (btnSave) btnSave.addEventListener('click', async () => {
    majXmlDepuisTable();
    const cerfa = sel.value;
    const res = await fetch(`/api/liasses/${cerfa}/sauvegarder`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml: liasseXmlCourant }),
    });
    const body = await res.json();
    alert(body.ok ? 'Liasse sauvegardée.' : (body.error || 'Erreur'));
  });
  const btnSend = $('btn-liasse-transmettre');
  if (btnSend) btnSend.addEventListener('click', async () => {
    majXmlDepuisTable();
    const cerfa = sel.value;
    const res = await fetch(`/api/cerfa/${cerfa === '2072-S' || cerfa.startsWith('2072') ? 'liasse' : cerfa === '2065' ? 'is' : 'liasse'}/transmettre`, { method: 'POST' });
    const body = await res.json();
    alert(body.ok ? `Accusé ${body.accuse.id_transmission}` : (body.error || `Erreur (${res.status})`));
  });
  for (const inp of document.querySelectorAll('.montant-input')) {
    inp.addEventListener('change', majXmlDepuisTable);
  }
}

async function renderExercices() {
  const bandeau = $('exercice-bandeau');
  const list = $('exercices-list');
  try {
    const r = await (await fetch('/api/exercices/actif')).json();
    if (bandeau) {
      if (r.exercice) {
        bandeau.textContent = `Exercice ouvert : du ${r.exercice.date_debut} au ${r.exercice.date_fin}`
          + (r.nb_erreurs ? ` — ${r.nb_erreurs} écriture(s) en erreur (hors exercice)` : '');
      } else {
        bandeau.textContent = 'Aucun exercice ouvert. Créez un exercice pour saisir des écritures.';
      }
    }
    const rl = await (await fetch('/api/exercices')).json();
    if (list && rl.ok) {
      list.innerHTML = rl.exercices.map(e =>
        `<li>${e.date_debut} → ${e.date_fin} — <strong>${e.statut}</strong>${e.cloture_at ? ` (clôturé le ${e.cloture_at})` : ''}</li>`
      ).join('') || '<li>Aucun exercice.</li>';
    }
    const btnReouv = $('btn-reouvrir-exercice');
    if (btnReouv) btnReouv.hidden = state.role !== 'administrateur';
  } catch (e) {}
}

function setupExercices() {
  const btnNew = $('btn-new-exercice');
  if (btnNew) btnNew.addEventListener('click', async () => {
    const res = await fetch('/api/exercices/creer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date_debut: $('ex-date-debut').value, date_fin: $('ex-date-fin').value }),
    });
    const body = await res.json();
    alert(body.ok ? 'Exercice créé.' : (body.error || 'Erreur'));
    renderExercices();
  });
  const btnNext = $('btn-exercice-suivant');
  if (btnNext) btnNext.addEventListener('click', async () => {
    const res = await fetch('/api/exercices/creer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'suivant' }),
    });
    const body = await res.json();
    alert(body.ok ? 'Exercice suivant créé avec écritures d\'ouverture.' : (body.error || 'Erreur'));
    renderExercices();
  });
  const btnClot = $('btn-cloturer-exercice');
  if (btnClot) btnClot.addEventListener('click', async () => {
    const r = await (await fetch('/api/exercices/actif')).json();
    if (!r.exercice) { alert('Aucun exercice ouvert.'); return; }
    if (!confirm(`Clôturer l'exercice du ${r.exercice.date_debut} au ${r.exercice.date_fin} ? Plus aucune modification ne sera possible.`)) return;
    const res = await fetch(`/api/exercices/${r.exercice.id}/cloturer`, { method: 'POST' });
    const body = await res.json();
    alert(body.ok ? 'Exercice clôturé.' : (body.error || 'Erreur'));
    renderExercices();
  });
  const btnReouv = $('btn-reouvrir-exercice');
  if (btnReouv) btnReouv.addEventListener('click', async () => {
    const rl = await (await fetch('/api/exercices')).json();
    const clot = (rl.exercices || []).find(e => e.statut === 'cloture');
    if (!clot) { alert('Aucun exercice clôturé à ré-ouvrir.'); return; }
    const res = await fetch(`/api/exercices/${clot.id}/reouvrir`, { method: 'POST' });
    const body = await res.json();
    alert(body.ok ? 'Exercice ré-ouvert.' : (body.error || 'Erreur'));
    renderExercices();
  });
}

function renderCerfa() {
  const tbody = document.querySelector('#cerfa-table tbody');
  tbody.innerHTML = '';
  fetch('/api/me/profile').then(r => r.json()).then(body => {
    const label = $('type-societe-label');
    if (label && body.ok && body.profile) {
      const types = { SCI_IR: "SCI à l'IR (2072-S)", SCI_IS: "SCI à l'IS (2065 + 2050-2059)", SAS_IS: "SAS à l'IS (2065 + 2050-2059)" };
      label.textContent = `Type de société : ${types[body.profile.type_societe] || body.profile.type_societe || 'non défini'}`;
    }
  }).catch(() => {});
  for (const c of CERFA_LIST) {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td');
    tdName.textContent = c.label;
    const tdDl = document.createElement('td');
    for (const fmt of ['xml', 'pdf']) {
      const a = document.createElement('a');
      a.href = `/api/cerfa/${c.type}?format=${fmt}`;
      a.textContent = fmt.toUpperCase();
      a.setAttribute('download', '');
      a.style.marginRight = '0.5rem';
      tdDl.appendChild(a);
    }
    const tdSend = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Transmettre (EDI Teledec)';
    btn.addEventListener('click', () => transmettreCerfa(c.type, btn));
    tdSend.appendChild(btn);
    const tdMsg = document.createElement('td');
    tdMsg.className = 'cerfa-msg';
    tr.appendChild(tdName);
    tr.appendChild(tdDl);
    tr.appendChild(tdSend);
    tr.appendChild(tdMsg);
    tbody.appendChild(tr);
  }
}

async function transmettreCerfa(type, btn) {
  btn.disabled = true;
  try {
    const res = await fetch(`/api/cerfa/${type}/transmettre`, { method: 'POST' });
    const body = await res.json();
    const msg = btn.closest('tr').querySelector('.cerfa-msg');
    if (body.ok) {
      msg.textContent = `Accusé ${body.accuse.id_transmission} (${body.accuse.statut})`;
    } else {
      msg.textContent = body.error || `Erreur (${res.status})`;
    }
    renderTransmissions();
  } finally {
    btn.disabled = false;
  }
}

async function renderTransmissions() {
  const list = $('transmissions-list');
  list.innerHTML = '';
  try {
    const body = await (await fetch('/api/cerfa/transmissions')).json();
    if (body.ok) {
      for (const t of body.transmissions) {
        const li = document.createElement('li');
        li.innerHTML = `<span>${t.cerfa} — ${t.id_transmission} (${t.statut}) <em>${t.created_at}</em></span>`;
        list.appendChild(li);
      }
      if (body.transmissions.length === 0) {
        list.innerHTML = '<li><span>Aucune transmission EDI.</span></li>';
      }
    }
  } catch (e) {
    list.innerHTML = '<li><span>Historique indisponible hors ligne.</span></li>';
  }
}

function setupPdfToXmlForm() {
  const form = $('pdf-to-xml-form');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = $('pdf-liasse-file').files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const result = $('pdf-to-xml-result');
    result.textContent = 'Conversion en cours…';
    try {
      const res = await fetch('/api/liasse/pdf-to-xml', { method: 'POST', body: fd });
      if (res.ok) {
        const xml = await res.text();
        const blob = new Blob([xml], { type: 'application/xml' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name.replace(/\.pdf$/i, '') + '.xml';
        a.textContent = `Télécharger le XML (${(xml.length / 1024).toFixed(1)} Ko)`;
        result.innerHTML = '';
        result.appendChild(a);
      } else {
        const body = await res.json().catch(() => ({}));
        result.textContent = body.error || `Erreur (${res.status})`;
      }
    } catch (e) {
      result.textContent = `Erreur réseau : ${e.message}`;
    }
  });
}

// --- EF-25 : modèles locaux (LLM/OCR) téléchargés à la 1re exécution, avancement visible ---

let modelsTimer = null;

async function renderModeles() {
  const list = $('models-list');
  if (!list) return;
  let body;
  try {
    body = await (await fetch('/api/models')).json();
  } catch (e) {
    list.innerHTML = '<li><span>État des modèles indisponible hors ligne.</span></li>';
    return;
  }
  list.innerHTML = '';
  let enCours = false;
  for (const m of body.models || []) {
    enCours = enCours || m.status === 'downloading';
    const li = document.createElement('li');
    li.innerHTML = `
      <strong>${m.label}</strong> — <span id="model-status-${m.name}">${m.status}${m.status === 'downloading' ? ` (${m.percent} %)` : ''}</span>
      <br><progress id="model-progress-${m.name}" value="${m.percent}" max="100" style="width:320px"></progress>
      <button type="button" id="btn-download-${m.name}" ${m.status === 'downloading' || m.status === 'ready' ? 'disabled' : ''}>Télécharger</button>
      ${m.error ? `<br><em id="model-error-${m.name}">${m.error}</em>` : ''}
    `;
    list.appendChild(li);
    li.querySelector(`#btn-download-${m.name}`).addEventListener('click', async () => {
      await fetch(`/api/models/${m.name}/download`, { method: 'POST' });
      renderModeles();
    });
  }
  if (enCours) {
    if (!modelsTimer) modelsTimer = setInterval(() => { renderModeles(); }, 2000);
  } else if (modelsTimer) {
    clearInterval(modelsTimer);
    modelsTimer = null;
  }
}

function setupTabs() {
  const tabs = [
    ['tab-ecritures', 'panel-ecritures'],
    ['tab-comptes', 'panel-comptes'],
    ['tab-exercices', 'panel-exercices'],
    ['tab-traitement', 'panel-traitement'],
    ['tab-cerfa', 'panel-cerfa'],
    ['tab-changes', 'panel-changes'],
    ['tab-history', 'panel-history'],
    ['tab-fec', 'panel-fec'],
    ['tab-immos', 'panel-immos'],
    ['tab-audit', 'panel-audit'],
    ['tab-clients', 'panel-clients'],
    ['tab-users', 'panel-users'],
    ['tab-modeles', 'panel-modeles'],
  ];
  for (const [tabId, panelId] of tabs) {
    $(tabId).addEventListener('click', () => {
      for (const [t, p] of tabs) {
        $(t).classList.toggle('active', t === tabId);
        $(t).setAttribute('aria-selected', String(t === tabId));
        $(p).hidden = p !== panelId;
      }
      if (panelId === 'panel-history') renderHistory();
      if (panelId === 'panel-fec') renderFecImports();
      if (panelId === 'panel-changes') renderChanges();
      if (panelId === 'panel-users') renderUsers();
      if (panelId === 'panel-clients') renderClients();
      if (panelId === 'panel-cerfa') { renderCerfa(); renderTransmissions(); }
      if (panelId === 'panel-modeles') renderModeles();
      if (panelId === 'panel-immos') renderImmos();
      if (panelId === 'panel-audit') renderAudit();
    });
  }
}

function applyRoleVisibility() {
  const isAdmin = state.role === 'administrateur';
  const isExpert = state.role === 'expert-comptable';
  $('tab-users').hidden = !isAdmin;
  $('tab-clients').hidden = !(isAdmin || isExpert);
  $('tab-audit').hidden = !(isAdmin || isExpert);
}

// ---------- EF-32 : onglet Audit ----------

async function renderAudit() {
  const tbody = document.querySelector('#audit-table tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6">Chargement…</td></tr>';
  const params = new URLSearchParams();
  const u = $('aud-user')?.value.trim();
  const a = $('aud-action')?.value.trim();
  const d = $('aud-debut')?.value;
  const f = $('aud-fin')?.value;
  if (u) params.set('user', u);
  if (a) params.set('action', a);
  if (d) params.set('date_debut', d);
  if (f) params.set('date_fin', f);
  const exportLink = $('btn-aud-export');
  if (exportLink) exportLink.href = '/api/audit/export' + (params.toString() ? '?' + params.toString() : '');
  try {
    const res = await fetch('/api/audit?' + params.toString());
    if (!res.ok) {
      tbody.innerHTML = `<tr><td colspan="6">Accès refusé (${res.status}).</td></tr>`;
      return;
    }
    const body = await res.json();
    tbody.innerHTML = '';
    const DANGEROUS = new Set(['login_failed', 'delete_ecriture', 'delettrer', 'restore', 'delete_immo', 'delete_user', 'delete_compte']);
    for (const e of body.entries || []) {
      const tr = document.createElement('tr');
      if (DANGEROUS.has(e.action)) tr.classList.add('audit-danger');
      const details = e.details ? String(e.details).slice(0, 120) : '';
      for (const c of [e.ts, e.user, e.action, e.entity, e.entity_id ?? '', details]) {
        const td = document.createElement('td');
        td.textContent = c;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    if (!body.entries?.length) tbody.innerHTML = '<tr><td colspan="6">Aucune entrée.</td></tr>';
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="6">Audit indisponible hors ligne.</td></tr>';
  }
}

function setupAuditFilters() {
  const btn = $('btn-aud-filtrer');
  if (btn) btn.addEventListener('click', renderAudit);
}

// ---------- Amorçage ----------

function seedDefaults() {
  const year = new Date().getFullYear();
  return Promise.all([
    put('journaux', { code: 'ACH', libelle: 'Achats' }),
    put('journaux', { code: 'VTE', libelle: 'Ventes' }),
    put('journaux', { code: 'BQ', libelle: 'Banque' }),
    put('comptes', { numero: '601', libelle: 'Achats de marchandises' }),
    put('comptes', { numero: '707', libelle: 'Ventes de marchandises' }),
    put('comptes', { numero: '512', libelle: 'Banque' }),
    put('exercices', { date_debut: `${year}-01-01`, date_fin: `${year}-12-31` }),
  ]);
}

function setupTheme() {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = resolveTheme(getSavedTheme(), systemDark);
  applyTheme(theme);
  const label = () => {
    $('btn-theme').textContent = document.documentElement.dataset.theme === 'sombre' ? '☀️ Clair' : '🌙 Sombre';
  };
  label();
  $('btn-theme').addEventListener('click', () => {
    toggleTheme();
    label();
  });
}

async function init() {
  $('f-date').valueAsDate = new Date();
  setupTheme();

  try {
    const me = await (await fetch('/api/me')).json();
    if (me.ok) state.role = me.role || 'comptable';
  } catch (e) { /* hors ligne : rôle par défaut */ }
  applyRoleVisibility();

  const loaded = await loadFromServer();
  if (!loaded) {
    await loadLocal();
    const existing = await getAll('journaux');
    if (existing.length === 0) await seedDefaults();
    await loadLocal();
  }
  autoSelectExercice($('f-date').value);

  setupTabs();
  setupTraitementSubTabs();
  setupEcritureForm();
  setupCompteForm();
  setupExerciceForm();
  setupUserForm();
  setupPdfToXmlForm();
  setupLiasseForm();
  setupExercices();
  setupLettrage();
  setupImmoForm();
  setupAuditFilters();
  setConnStatus(navigator.onLine);
  setupAutoSync((online, extra) => {
    setConnStatus(online, extra);
    if (extra && extra.data) {
      replaceAll('ecritures', extra.data.ecritures).then(loadLocal);
    }
    refreshChangesCount();
  });

  // EF-2 : une modification dans une autre fenêtre/onglet re-rend l'interface ici.
  onRemoteChange(() => loadLocal());

  $('fec-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = $('fec-file').files[0];
    if (!file) return;
    await importFec(file);
    $('fec-file').value = '';
  });

  $('btn-sync').addEventListener('click', async () => {
    const r = await syncNow();
    if (r.ok && r.data) {
      await replaceAll('comptes', r.data.comptes);
      await replaceAll('journaux', r.data.journaux);
      await replaceAll('exercices', r.data.exercices || []);
      await replaceAll('ecritures', r.data.ecritures);
      await loadLocal();
    }
    await refreshChangesCount();
  });

  $('btn-logout').addEventListener('click', async () => {
    await fetch('/logout', { method: 'POST' });
    window.location.href = '/login';
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/static/sw.js');
  }
}

init();
