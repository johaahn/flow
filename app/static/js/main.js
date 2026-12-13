// Application principale : saisie des écritures, blocs de changement, historique.

import {
  getAll, put, del, replaceAll, enqueueChange, getChanges,
} from './db-local.js';
import { syncNow, setupAutoSync } from './sync.js';

const $ = (id) => document.getElementById(id);

const state = {
  comptes: [],
  journaux: [],
  ecritures: [],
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
}

async function loadLocal() {
  state.comptes = await getAll('comptes');
  state.journaux = await getAll('journaux');
  state.ecritures = await getAll('ecritures');
  renderSelects();
  renderTable();
  renderChanges();
  await refreshChangesCount();
}

async function loadFromServer() {
  try {
    const res = await fetch('/api/db');
    if (!res.ok) return false;
    const body = await res.json();
    if (body.ok) {
      await replaceAll('comptes', body.data.comptes);
      await replaceAll('journaux', body.data.journaux);
      await replaceAll('ecritures', body.data.ecritures);
      await loadLocal();
      return true;
    }
  } catch (e) {
    // hors ligne : on garde les données locales
  }
  return false;
}

function renderSelects() {
  const js = $('f-journal');
  const cs = $('f-compte');
  js.innerHTML = '';
  cs.innerHTML = '';
  for (const j of state.journaux) {
    const opt = document.createElement('option');
    opt.value = j.id;
    opt.textContent = `${j.code} — ${j.libelle}`;
    js.appendChild(opt);
  }
  for (const c of state.comptes) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.numero} — ${c.libelle}`;
    cs.appendChild(opt);
  }
}

function renderTable() {
  const tbody = document.querySelector('#ecritures-table tbody');
  tbody.innerHTML = '';
  const journalName = (id) => state.journaux.find((j) => j.id === id)?.code || id;
  const compteName = (id) => state.comptes.find((c) => c.id === id)?.numero || id;
  for (const e of [...state.ecritures].sort((a, b) => (a.date < b.date ? 1 : -1))) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${e.date}</td>
      <td>${journalName(e.journal_id)}</td>
      <td>${compteName(e.compte_id)}</td>
      <td>${e.libelle}</td>
      <td>${Number(e.debit).toFixed(2)}</td>
      <td>${Number(e.credit).toFixed(2)}</td>
    `;
    const td = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Supprimer';
    btn.addEventListener('click', () => deleteEcriture(e.id));
    td.appendChild(btn);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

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
    const li = document.createElement('li');
    li.innerHTML = '<span>Aucun changement en attente.</span>';
    list.appendChild(li);
  }
}

async function addEcriture(data) {
  const local = { ...data, id: Date.now() };
  await put('ecritures', local);
  await enqueueChange({ op: 'insert_ecriture', data });
  await loadLocal();
}

async function deleteEcriture(id) {
  await del('ecritures', id);
  await enqueueChange({ op: 'delete_ecriture', data: { id } });
  await loadLocal();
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
    await replaceAll('ecritures', body.data.ecritures);
    await loadLocal();
  }
}

function setupTabs() {
  const tabs = [
    ['tab-ecritures', 'panel-ecritures'],
    ['tab-changes', 'panel-changes'],
    ['tab-fec', 'panel-fec'],
    ['tab-history', 'panel-history'],
  ];
  for (const [tabId, panelId] of tabs) {
    $(tabId).addEventListener('click', () => {
      for (const [t, p] of tabs) {
        $(t).classList.toggle('active', t === tabId);
        $(t).setAttribute('aria-selected', String(t === tabId));
        $(p).hidden = p !== panelId;
      }
      if (panelId === 'panel-history') renderHistory();
      if (panelId === 'panel-changes') renderChanges();
      if (panelId === 'panel-fec') renderFecImports();
    });
  }
}

function seedDefaults() {
  return Promise.all([
    put('journaux', { code: 'ACH', libelle: 'Achats' }),
    put('journaux', { code: 'VTE', libelle: 'Ventes' }),
    put('journaux', { code: 'BQ', libelle: 'Banque' }),
    put('comptes', { numero: '601', libelle: 'Achats de marchandises' }),
    put('comptes', { numero: '707', libelle: 'Ventes de marchandises' }),
    put('comptes', { numero: '512', libelle: 'Banque' }),
  ]);
}

async function init() {
  $('f-date').valueAsDate = new Date();

  const loaded = await loadFromServer();
  if (!loaded) {
    await loadLocal();
    const existing = await getAll('journaux');
    if (existing.length === 0) await seedDefaults();
    await loadLocal();
  }

  setupTabs();
  setConnStatus(navigator.onLine);
  setupAutoSync((online, extra) => {
    setConnStatus(online, extra);
    if (extra && extra.data) {
      replaceAll('ecritures', extra.data.ecritures).then(loadLocal);
    }
    refreshChangesCount();
  });

  $('ecriture-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = {
      date: $('f-date').value,
      journal_id: Number($('f-journal').value),
      compte_id: Number($('f-compte').value),
      libelle: $('f-libelle').value.trim(),
      debit: Number($('f-debit').value) || 0,
      credit: Number($('f-credit').value) || 0,
    };
    if (!data.libelle) return;
    await addEcriture(data);
    $('f-libelle').value = '';
    $('f-debit').value = '0';
    $('f-credit').value = '0';
  });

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
