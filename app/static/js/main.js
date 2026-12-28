// Application principale : écritures éditables (grille), comptes, exercices,
// filtres, recherche progressive, synchro multi-fenêtres, blocs de changement, historique.

import {
  getAll, put, putMany, del, replaceAll, enqueueChange, getChanges,
  getSchemaVersion, applySchemaMigrations, getSyncLog,
} from './db-local.js';
import { syncNow, setupAutoSync, pullAndMerge, currentClient, setCurrentClient, setVaultHash } from './sync.js';
import { beginWork, endWork, asWork, requestMerge, setMergeFn, setServerAhead, onMergeState, mergeState } from './mergeplan.js';
import { applyChangeBlocks } from './changeblocks.js';
import { applyActionsWithConflicts, MERGE_ERRORS } from './merge.js';
import { setupSyncServers } from './sync-servers.js';
import { decryptJson } from './crypto-client.js';
import { getSessionKey, isUnlocked, unlock } from './session-key.js';
import { parseFec, importFecRows } from './fec.js';
import { comptesPcg, exerciceParDefaut } from './pcg.js';
import { calculerCa3, ca3Xml, periodeDeDate, periodeTrimestreOf, calculerCreditReporte } from './ca3.js';
import { calculerCfeCvae, cfeXml, cvaeXml } from './cfe.js';
import { calculerPaie, dsnXml } from './paie.js';
import { calculerRecouvrement, lettreRelanceTexte } from './recouvrement.js';
import { rapprocher } from './rapprochement.js';
import { balanceParCompte, balanceParTiers, fillCases, applyOverrides, compareSnapshots } from './liasse-map.js';
import { createTeledecClient } from './teledec-client.js';
import { grandLivre, compteResultat, plaquetteBilan, tva, impotSocietes } from './traitements.js';
import { grandLivreXml, compteResultatXml, plaquetteXml, annexeXml, documentTexte } from './documents.js';
import { buildPdf, downloadBlob } from './pdf.js';
import { sha256File, findDuplicata, findDoublon, proposerCompte, enregistrerApprentissage, ajouterDocument, documentsDuFournisseur, ecrituresLiees } from './documents-store.js';
import { SUPERPDP_DEFAULT_BASE, getConfig as superpdpGetConfig, saveConfig as superpdpSaveConfig, importerFactures, lignesDepuisFactureJson, rafraichirStatutsPDP } from './superpdp.js';
import { POWENS_DEFAULT_DOMAIN, getConfig as powensGetConfig, saveConfig as powensSaveConfig, authInit as powensAuthInit, getTemporaryCode as powensCode, buildWebviewUrl, listerConnexions as powensConnexions, importerReleveMensuel, estAReparer } from './powens.js';
import { listerRelevesMensuels, enregistrerApprentissage2d, groupesDesequilibres, ecrituresDuGroupe } from './imports.js';
import { hashFichier } from './facturex.js';
import { tiersNoteDeFrais } from './notefrais.js';
import { importerFichiers } from './import-pipeline.js';
import { setupImportsUI, renderImports } from './imports-ui.js';
import { repartitionPiecePourEcriture } from './imports.js';
import { afficherPieceJustificative } from './visionneuse.js';
import { renderPropositions } from './propositions-ui.js';
import { calculerEcartsCloture } from './devises.js';
import {
  creerImmobilisation, listerImmobilisations, getImmobilisation,
  updateImmobilisation, supprimerImmobilisation, cederImmobilisation,
  tableauAmortissement, vncAu, proposerDotationsAmortissements,
  CATEGORIES as IMMO_CATEGORIES, MODES_AMORT, STATUTS as IMMO_STATUTS,
} from './immobilisations.js';
import {
  genererEcrituresInventaire, listerSessionsInventaire, listerPropositionsInventaire,
  creerProvisionRisque, proposerDotationsAmort,
} from './inventaire.js';
import {
  creerSection, listerSections, getSection, updateSection,
  desactiverSection, supprimerSection, repartirEcriture,
  repartitionsDeEcriture, balanceAnalytique, compteResultatAnalytique,
  TYPES_SECTION,
} from './analytique.js';
import { validerLettrageDeLigne, refuserLettrageDeLigne, peutValiderLettrage, soldeRestantGroupe } from './lettrages.js';
import { setupAdminCerts } from './admin-certs.js';

// Drag & drop commun : multifichier natif + répertoires (webkitGetAsEntry, récursif)
async function fichiersDepuisDataTransfer(dt) {
  const out = [];
  const entries = [];
  for (const item of dt.items || []) {
    const e = item.webkitGetAsEntry && item.webkitGetAsEntry();
    if (e) entries.push(e);
  }
  if (entries.length) {
    const walk = (entry, done) => {
      if (entry.isFile) {
        entry.file((f) => done(null, f), () => done(null, null));
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAll = () => reader.readEntries((batch) => {
          if (!batch.length) return;
          batch.forEach((b) => walk(b, (err, f) => { if (f) out.push(f); }));
          readAll();
        }, () => {});
        readAll();
      }
    };
    await Promise.all(entries.map((e) => new Promise((res) => walk(e, () => res()))));
    return out;
  }
  return [...(dt.files || [])];
}
import { createAutocomplete, enhanceSelect } from './autocomplete.js';
import { renderEditableGrid } from './grid.js';
import { CLIENT_VIEWS, setupClientViews, applyClientRoleVisibility } from './client-ui.js';
import { setupSalarieViews, applySalarieRoleVisibility } from './salarie-ui.js';
import { mountForfaitsConfig } from './forfaits-ui.js';
import { notifyChanged, onRemoteChange } from './bus.js';
import { resolveTheme, getSavedTheme, applyTheme, toggleTheme } from './theme.js';

const $ = (id) => document.getElementById(id);

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const NF_MONTANT = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMontant = (v) => NF_MONTANT.format(Number(v) || 0);
// EF-48 : affichage des montants en euros conforme aux normes françaises :
// - virgule décimale + espace fine insécable de milliers (déjà fourni par Intl fr-FR)
// - symbole € APRÈS le montant, précédé d'une espace insécable (U+00A0) — JO 23/12/1975
// - montant négatif entre parenthèses (convention comptable, autorisée par l'ANC
//   règlement 2022-06 art. 831-2 : « entre parenthèses ou précédé du signe moins »)
const fmtMontantEur = (v) => {
  const n = Number(v) || 0;
  const s = fmtMontant(Math.abs(n));
  return n < 0 ? `(${s}\u00A0€)` : `${s}\u00A0€`;
};
const fmtDate = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

async function withBusy(btnId, busyLabel, fn) {
  const btn = $(btnId);
  if (!btn) return fn();
  const old = btn.textContent;
  btn.disabled = true;
  btn.classList.add('busy'); // EF-46 : spinner animé pendant la tâche
  btn.textContent = busyLabel;
  beginWork(); // EF-47 : aucune fusion auto ne doit interrompre ce travail
  try {
    return await fn();
  } finally {
    endWork();
    btn.disabled = false;
    btn.classList.remove('busy');
    btn.textContent = old;
  }
}

// Maj dynamique du logiciel : si le serveur déploie une nouvelle version pendant
// que l'opérateur travaille, une bannière non bloquante l'en informe (elle
// n'interrompt jamais un travail en cours, ex. import FEC).
const APP_VERSION_KEY = 'flow-app-version';

async function checkAppVersion() {
  try {
    const res = await fetch('/api/version');
    if (!res.ok) return;
    const body = await res.json();
    const v = body && body.version;
    if (!v) return;
    let seen = '';
    try { seen = localStorage.getItem(APP_VERSION_KEY) || ''; } catch (e) { /* stockage indisponible */ }
    if (!seen || v === seen) {
      if (!seen) { try { localStorage.setItem(APP_VERSION_KEY, v); } catch (e) { /* ignore */ } }
      return;
    }
    try { localStorage.setItem(APP_VERSION_KEY, v); } catch (e) { /* ignore */ }
    const el = $('update-banner');
    if (el) {
      el.hidden = false;
      const txt = el.querySelector('.update-text');
      if (txt) txt.textContent = `Nouvelle version disponible (${v}) — rechargez la page pour mettre à jour.`;
    }
  } catch (e) { /* hors ligne : pas de notification */ }
}

// EF-47 : badge « serveur en avance / à jour » + progression de la fusion.
function refreshSyncAheadBadge() {
  const el = $('sync-ahead');
  if (!el) return;
  const st = mergeState();
  const prog = $('sync-progress');
  if (st.merging) {
    el.hidden = false;
    el.className = 'badge badge-sync';
    el.textContent = 'Fusion en cours…';
    if (prog) { prog.hidden = false; prog.removeAttribute('value'); } // indéterminée
  } else if (st.serverAhead && st.mergePending) {
    el.hidden = false;
    el.className = 'badge badge-warn';
    el.textContent = 'Serveur en avance — fusion en attente (travail en cours)';
    if (prog) prog.hidden = true;
  } else if (st.serverAhead) {
    el.hidden = false;
    el.className = 'badge badge-warn';
    el.textContent = 'Serveur en avance — « Synchroniser maintenant » pour fusionner';
    if (prog) prog.hidden = true;
  } else {
    el.hidden = false;
    el.className = 'badge badge-online';
    el.textContent = 'Serveur à jour';
    if (prog) prog.hidden = true;
  }
}

async function doPullMerge(cause) {
  // EF-47 : on pousse d'abord (syncNow). En cas de conflit (file non vide après push),
  // on tire le blob serveur, on réapplique les changements locaux par-dessus, et on
  // re-pousse — jamais de loadAll qui écraserait une saisie locale.
  let r = await syncNow();
  if (!r.ok && (await getChanges()).length > 0) {
    await pullAndMerge();
    await applyChangeBlocks();
    await loadLocal();
    await syncNow();
    r = { ok: true };
  }
  const pulled = await pullAndMerge();
  if (pulled && pulled.hash) {
    await loadLocal();
    await refreshChangesCount();
  }
  return { hash: pulled && pulled.hash };
}

const ETATS = [
  { value: 'brouillon', label: 'Brouillon' },
  { value: 'valide', label: 'Validé' },
  { value: 'erreur', label: 'Erreur' },
  { value: 'conflit', label: 'Conflit' },
];

const MERGE_ERROR_LABELS = {
  [MERGE_ERRORS.MODIFICATION]: 'Modification des deux côtés',
  [MERGE_ERRORS.SUPPRESSION]: 'Modifiée d\'un côté, supprimée de l\'autre',
  [MERGE_ERRORS.DOUBLON]: 'Ajout identique des deux côtés',
};

const PAGE_SIZE = 100;

const state = {
  liasseSaisies: {},
  liasseSnapshots: {},
  vueSnapshots: {},
  ca3Declarations: [],
  comptes: [],
  journaux: [],
  exercices: [],
  ecritures: [],
  role: 'comptable',
  profile: null,
  filters: { journal_id: null, compte_id: null, montantMin: null, montantMax: null, etat: '', groupe_id: null },
  sort: { key: 'date', dir: 'desc' },
  page: 1,
};

const undoStack = [];
function pushUndo(entry) {
  undoStack.push(entry);
  if (undoStack.length > 100) undoStack.shift();
}

// Blocs de changement inverses, même clés d'idempotence que l'opération d'origine :
// un undo resynchronisé ne crée jamais de doublon côté serveur.
const CHANGE_FOR = {
  ecritures: {
    update: (r) => ({ op: 'update_ecriture', key: `upd:ecriture:${r.id}`, data: { id: r.id, date: r.date, journal_id: r.journal_id, compte_id: r.compte_id, libelle: r.libelle, commentaire: r.commentaire || '', debit: r.debit, credit: r.credit, etat: r.etat || 'brouillon', exercice_id: r.exercice_id ?? null } }),
    insert: (r) => ({ op: 'insert_ecriture', key: `ins:ecriture:${r.id}`, data: { date: r.date, journal_id: r.journal_id, compte_id: r.compte_id, libelle: r.libelle, commentaire: r.commentaire || '', debit: r.debit, credit: r.credit, etat: r.etat || 'brouillon', exercice_id: r.exercice_id ?? null } }),
    delete: (id) => ({ op: 'delete_ecriture', key: `del:ecriture:${id}`, data: { id } }),
  },
  comptes: {
    update: (r) => ({ op: 'update_compte', key: `upd:compte:${r.id}`, data: { id: r.id, numero: r.numero, libelle: r.libelle } }),
    insert: (r) => ({ op: 'insert_compte', key: `ins:compte:${r.id}`, data: { numero: r.numero, libelle: r.libelle } }),
    delete: (id) => ({ op: 'delete_compte', key: `del:compte:${id}`, data: { id } }),
  },
  exercices: {
    update: (r) => ({ op: 'update_exercice', key: `upd:exercice:${r.id}`, data: { id: r.id, date_debut: r.date_debut, date_fin: r.date_fin } }),
    insert: (r) => ({ op: 'insert_exercice', key: `ins:exercice:${r.id}`, data: { date_debut: r.date_debut, date_fin: r.date_fin } }),
    delete: (id) => ({ op: 'delete_exercice', key: `del:exercice:${id}`, data: { id } }),
  },
};

async function undoLast() {
  const entry = undoStack.pop();
  if (!entry) return;
  if (entry.type === 'update') {
    await put(entry.store, entry.prev);
  } else if (entry.type === 'delete') {
    await put(entry.store, entry.row);
  } else if (entry.type === 'insert') {
    await del(entry.store, entry.id);
  }
  await enqueueChange(entry.inverseChange);
  notifyChanged();
  await loadLocal();
}

const journalText = (j) => `${j.code} — ${j.libelle}`;
const compteText = (c) => `${c.numero} — ${c.libelle}`;
const journalName = (id) => state.journaux.find((j) => j.id === id)?.code || id;
const compteName = (id) => state.comptes.find((c) => c.id === id)?.numero || id;
const exerciceLabel = (id) => {
  const x = state.exercices.find((e) => e.id === id);
  return x ? `${fmtDate(x.date_debut)} → ${fmtDate(x.date_fin)}` : 'Aucun';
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

// ---------- EF-32 : conflits de merge et compte d'attente 471 ----------

// Crée le compte d'attente 471 du PCG s'il est absent du plan local (et enfile le bloc
// insert_compte pour le propager au serveur). Retourne l'id du compte 471.
async function ensureCompteAttente() {
  const comptes = await getAll('comptes');
  const found = comptes.find((c) => String(c.numero) === '471');
  if (found) return found.id;
  const id = await put('comptes', { numero: '471', libelle: 'Comptes d\'attente' });
  await enqueueChange({ op: 'insert_compte', key: 'ins:compte:471', data: { numero: '471', libelle: 'Comptes d\'attente' } });
  return id;
}

// Applique des actions serveur (merge EF-18) avec détection de conflits EF-32 :
// les écritures en conflit passent à l'état 'conflit' avec merge_error et sont
// déplacées sur le compte 471 ; les opérations locales restent en file d'attente.
async function applyServerActions(actions) {
  const pending = await getChanges();
  const compteAttenteId = await ensureCompteAttente();
  const { ecritures, conflicts } = applyActionsWithConflicts(state.ecritures, actions, pending, compteAttenteId);
  for (const e of ecritures) {
    await put('ecritures', e);
  }
  if (conflicts.length > 0) {
    await loadLocal();
    notifyChanged();
  }
  return conflicts;
}

async function refreshConflicts() {
  const enConflit = state.ecritures.filter((e) => e.etat === 'conflit');
  const n = enConflit.length;
  const badge = $('conflict-status');
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = `${n} conflit${n > 1 ? 's' : ''} de merge`;
  }
  const count = $('conflicts-count');
  if (count) count.textContent = String(n);
  const banner = $('conflict-banner');
  if (banner) {
    if (n === 0) {
      banner.hidden = true;
      banner.textContent = '';
    } else {
      banner.hidden = false;
      banner.textContent = `${n} écriture${n > 1 ? 's' : ''} en conflit de merge — déplacée${n > 1 ? 's' : ''} sur le compte d'attente 471. Voir l'onglet « Conflits ».`;
    }
  }
  renderConflicts(enConflit);
}

function renderConflicts(enConflit) {
  const tbody = document.querySelector('#conflicts-table tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  for (const e of enConflit) {
    const tr = document.createElement('tr');
    const type = MERGE_ERROR_LABELS[e.merge_error] || e.merge_error || 'conflit';
    tr.title = `Type de problème de merge : ${type}`;
    tr.innerHTML = `<td>#${e.id}</td><td>${fmtDate(e.date)}</td><td></td><td>${type}</td><td>${compteName(e.compte_id)}</td><td></td>`;
    tr.children[2].textContent = e.libelle || '';
    tbody.appendChild(tr);
  }
  if (enConflit.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6">Aucun conflit de merge.</td></tr>';
  }
}

// ---------- Données ----------

async function loadLocal() {
  state.liasseSaisies = Object.fromEntries((await getAll('liasse_saisies')).map((r) => [r.id, r]));
  state.liasseSnapshots = Object.fromEntries((await getAll('liasse_snapshots')).map((r) => [r.id, r]));
  state.vueSnapshots = Object.fromEntries((await getAll('vue_snapshots')).map((r) => [r.id, r]));
  state.ca3Declarations = await getAll('ca3_declarations');
  state.comptes = await getAll('comptes');
  state.journaux = await getAll('journaux');
  state.exercices = await getAll('exercices');
  state.ecritures = await getAll('ecritures');
  state.dataVersion = (state.dataVersion || 0) + 1; // EF-46 : invalide le cache des traitements
  renderFilters();
  renderEcritures();
  renderComptes();
  renderExercicesTable();
  renderChanges();
  renderExerciceSelect();
  await refreshChangesCount();
  await refreshConflicts();
}

async function loadFromServer() {
  const key = getSessionKey();
  if (!key) return false;
  try {
    const res = await fetch(`/api/db?client=${encodeURIComponent(currentClient())}`);
    if (!res.ok) return false;
    const body = await res.json();
    if (body.ok && body.blob) {
      const dump = await decryptJson(key, body.blob);
      await replaceAll('comptes', dump.comptes || []);
      await replaceAll('journaux', dump.journaux || []);
      await replaceAll('exercices', dump.exercices || []);
      await replaceAll('ecritures', dump.ecritures || []);
      if (body.hash) setVaultHash(body.hash);
      await loadLocal();
      return true;
    }
    if (body.ok && !body.blob) {
      // première connexion : aucun blob serveur, on pousse le local
      return false;
    }
  } catch (e) {
    // hors ligne ou blob illisible : on garde les données locales
  }
  return false;
}

// Écran de déverrouillage : la clé de chiffrement est dérivée du mot de passe
// en mémoire vive ; au rechargement de la page elle doit être re-saisie.
async function ensureUnlocked() {
  if (isUnlocked()) return true;
  const me = await (await fetch('/api/me')).json().catch(() => ({}));
  if (!me.ok || !me.salt) return false;
  state.role = me.role || 'comptable';
  const overlay = document.createElement('div');
  overlay.id = 'unlock-overlay';
  overlay.innerHTML = `
    <form id="unlock-form" style="max-width:320px;margin:15vh auto;padding:24px;border:1px solid #ccc;border-radius:8px">
      <h2>Déverrouiller le coffre</h2>
      <p>Vos données sont chiffrées localement. Saisissez votre mot de passe pour les déchiffrer.</p>
      <input id="unlock-password" type="password" placeholder="Mot de passe" required style="width:100%;padding:8px;margin-bottom:12px" />
      <p id="unlock-error" role="alert" style="color:#b00"></p>
      <button type="submit">Déverrouiller</button>
    </form>`;
  document.body.appendChild(overlay);
  overlay.querySelector('#unlock-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pwd = overlay.querySelector('#unlock-password').value;
    try {
      await unlock(pwd, me.salt, me.user);
      overlay.remove();
      await loadFromServer();
      await loadLocal();
      await requestMerge('auth'); // EF-47 : fusion auto au déverrouillage
    } catch (e) {
      overlay.querySelector('#unlock-error').textContent = 'Mot de passe incorrect';
    }
  });
  return false;
}

// À l'état verrouillé, aucune donnée comptable n'est affichée (ni locale, ni serveur).
async function loadWhenUnlocked() {
  if (!isUnlocked()) return false;
  const loaded = await loadFromServer();
  if (!loaded) await loadLocal();
  return true;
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
    if (f.groupe_id && e.groupe_id !== f.groupe_id) return false;
    return true;
  });
}

// Autocomplétion progressive sur tous les champs à liste préétablie ou remplie
// par l'expert comptable (le <select> d'origine reste la source de vérité).
function setupSelectsAutocomplete() {
  [
    'flt-etat', 'f-exercice', 'f-etat', 'liasse-form-select',
    'banque-type-doc', 'doc-type-doc', 'facturex-type-doc',
    'notefrais-tiers', 'u-role',
  ].forEach((id) => enhanceSelect($(id)));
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
        state.page = 1;
        renderEcritures();
      },
    });
    fj.addEventListener('input', () => {
      if (!fj.value.trim()) {
        state.filters.journal_id = null;
        state.page = 1;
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
        state.page = 1;
        renderEcritures();
      },
    });
    fc.addEventListener('input', () => {
      if (!fc.value.trim()) {
        state.filters.compte_id = null;
        state.page = 1;
        renderEcritures();
      }
    });
    $('flt-montant-min').addEventListener('input', (ev) => {
      const v = ev.target.value;
      state.filters.montantMin = v === '' ? null : Number(v);
      state.page = 1;
      renderEcritures();
    });
    $('flt-montant-max').addEventListener('input', (ev) => {
      const v = ev.target.value;
      state.filters.montantMax = v === '' ? null : Number(v);
      state.page = 1;
      renderEcritures();
    });
    $('flt-etat').addEventListener('change', (ev) => {
      state.filters.etat = ev.target.value;
      state.page = 1;
      renderEcritures();
    });
    $('btn-flt-reset').addEventListener('click', () => {
      state.filters = { journal_id: null, compte_id: null, montantMin: null, montantMax: null, etat: '', groupe_id: null };
      fj.value = '';
      fc.value = '';
      $('flt-montant-min').value = '';
      $('flt-montant-max').value = '';
      $('flt-etat').value = '';
      state.page = 1;
      renderEcritures();
    });
    renderFilters._done = true;
  }
}

function exportEcrituresCsv() {
  const rows = sortedFilteredEcritures();
  const num = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['Date', 'Journal', 'Compte', 'Libellé', 'Débit', 'Crédit', 'État', 'Exercice'];
  const lines = [header.map(esc).join(';')];
  for (const e of rows) {
    const etat = (ETATS.find((x) => x.value === (e.etat || 'brouillon')) || {}).label || e.etat || '';
    lines.push([
      e.date || '',
      journalName(e.journal_id),
      compteName(e.compte_id),
      e.libelle || '',
      num(e.debit),
      num(e.credit),
      etat,
      exerciceLabel(e.exercice_id),
    ].map(esc).join(';'));
  }
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ecritures-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function renderExerciceSelect() {
  const sel = $('f-exercice');
  const current = sel.value;
  sel.innerHTML = '<option value="">Aucun</option>';
  for (const x of state.exercices) {
    const opt = document.createElement('option');
    opt.value = x.id;
    opt.textContent = `${fmtDate(x.date_debut)} → ${fmtDate(x.date_fin)}`;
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
    { key: 'commentaire', label: 'Commentaire', type: 'text', editable: true },
    { key: 'debit', label: 'Débit', type: 'number', editable: true, format: (v) => fmtMontant(v) },
    { key: 'credit', label: 'Crédit', type: 'number', editable: true, format: (v) => fmtMontant(v) },
    { key: 'devise', label: 'Devise', type: 'text', editable: false, format: (v, row) => (v && v !== 'EUR' ? `${v} ${fmtMontant(row.montant_devise)} @ ${row.taux_change}` : '') },
    {
      key: 'etat', label: 'État', type: 'autocomplete', editable: true,
      items: () => ETATS,
      getText: (o) => o.label,
      format: (v) => (ETATS.find((e) => e.value === (v || 'brouillon')) || {}).label || v,
    },
    {
      key: 'exercice_id', label: 'Exercice', type: 'autocomplete', editable: true,
      items: () => [{ value: '', label: 'Aucun' }, ...state.exercices.map((x) => ({ value: x.id, label: `${fmtDate(x.date_debut)} → ${fmtDate(x.date_fin)}` }))],
      getText: (o) => o.label,
      format: (v) => exerciceLabel(v),
      validate: (v, row) => {
        const x = state.exercices.find((e) => e.id === v);
        if (x && row.date && !(x.date_debut <= row.date <= x.date_fin)) {
          return `date ${fmtDate(row.date)} hors exercice (${fmtDate(x.date_debut)}..${fmtDate(x.date_fin)})`;
        }
        return null;
      },
    },
    {
      key: 'pj', label: 'PJ', type: 'link', editable: false,
      href: (row) => row.document_id ? `pj://${row.document_id}` : '#',
      linkLabel: 'PJ',
    },
    { key: 'delete', label: '', type: 'delete' },
  ];
}

const SORT_KEYS = ['date', 'journal_id', 'compte_id', 'libelle', 'commentaire', 'debit', 'credit', 'etat', 'exercice_id'];
const collator = new Intl.Collator('fr-FR');
const SORT_FNS = {
  date: (a, b) => (a.date || '').localeCompare(b.date || ''),
  journal_id: (a, b) => collator.compare(journalName(a.journal_id), journalName(b.journal_id)),
  compte_id: (a, b) => collator.compare(compteName(a.compte_id), compteName(b.compte_id)),
  libelle: (a, b) => collator.compare(a.libelle || '', b.libelle || ''),
  commentaire: (a, b) => collator.compare(a.commentaire || '', b.commentaire || ''),
  debit: (a, b) => (Number(a.debit) || 0) - (Number(b.debit) || 0),
  credit: (a, b) => (Number(a.credit) || 0) - (Number(b.credit) || 0),
  etat: (a, b) => collator.compare(a.etat || '', b.etat || ''),
  exercice_id: (a, b) => collator.compare(exerciceLabel(a.exercice_id), exerciceLabel(b.exercice_id)),
};

function sortedFilteredEcritures() {
  const cmp = SORT_FNS[state.sort.key] || SORT_FNS.date;
  return [...filteredEcritures()].sort((a, b) => (state.sort.dir === 'asc' ? cmp(a, b) : -cmp(a, b)));
}

function renderSortIndicators() {
  document.querySelectorAll('#ecritures-table thead th').forEach((th, i) => {
    const key = SORT_KEYS[i];
    if (!key) return;
    const active = state.sort.key === key;
    th.setAttribute('aria-sort', active ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    th.textContent = th.dataset.label + (active ? (state.sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
  });
}

function renderEcritures() {
  const tbody = document.querySelector('#ecritures-table tbody');
  const sorted = sortedFilteredEcritures();
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;
  const rows = sorted.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE)
    .map((e) => (state.filters.groupe_id && e.groupe_id === state.filters.groupe_id
      ? { ...e, rowClass: 'ecriture-liee' }
      : e));
  const countEl = $('ecritures-count');
  if (countEl) {
    const base = state.ecritures.length === sorted.length
      ? `${sorted.length} écriture(s) affichée(s)`
      : `${sorted.length} écriture(s) affichée(s) sur ${state.ecritures.length}`;
    countEl.textContent = state.filters.groupe_id
      ? `Groupe ${state.filters.groupe_id} — ${base} (surligné = lié à la facture)`
      : base;
  }
  const pageEl = $('ecritures-page');
  if (pageEl) pageEl.textContent = sorted.length === 0 ? '' : `Page ${state.page} / ${totalPages}`;
  const prevBtn = $('btn-page-prev');
  const nextBtn = $('btn-page-next');
  if (prevBtn) prevBtn.disabled = state.page <= 1;
  if (nextBtn) nextBtn.disabled = state.page >= totalPages;
  renderSortIndicators();
  renderEditableGrid(tbody, ecritureColumns(), rows, {
    emptyLabel: 'Aucune écriture ne correspond aux filtres.',
    // EF-67 : sélectionner une écriture affiche sa pièce justificative dans la
    // visionneuse popup (mise à jour dynamiquement si elle est déjà ouverte).
    onRowClick: (row) => {
      if (row.document_id) afficherPieceJustificative(row.document_id);
    },
    confirmDelete: (row) => `Supprimer l'écriture « ${row.libelle} » du ${fmtDate(row.date)} ? Cette suppression sera synchronisée.`,
    onCommit: async (row, key, value) => {
      const updated = { ...row, [key]: value };
      if (key === 'date' && row.exercice_id != null) {
        const x = state.exercices.find((e) => e.id === row.exercice_id);
        if (x && !(x.date_debut <= value <= x.date_fin)) return; // refusé par validate, garde-fou
      }
      pushUndo({ store: 'ecritures', type: 'update', prev: row, inverseChange: CHANGE_FOR.ecritures.update(row) });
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
          commentaire: updated.commentaire || '',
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
      pushUndo({ store: 'ecritures', type: 'delete', row, inverseChange: CHANGE_FOR.ecritures.insert(row) });
      await del('ecritures', row.id);
      await enqueueChange({ op: 'delete_ecriture', key: `del:ecriture:${row.id}`, data: { id: row.id } });
      notifyChanged();
      await loadLocal();
    },
  });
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

  $('ecriture-form').addEventListener('submit', (event) => asWork(async () => {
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
    if (ex && date && !(ex.date_debut <= date && date <= ex.date_fin)) {
      errEl.textContent = `La date ${fmtDate(date)} dépasse les bornes de l'exercice (${fmtDate(ex.date_debut)} → ${fmtDate(ex.date_fin)}).`;
      return;
    }
    const data = {
      date,
      journal_id: journal.id,
      compte_id: compte.id,
      libelle: $('f-libelle').value.trim(),
      commentaire: ($('f-commentaire') ? $('f-commentaire').value : '').trim(),
      debit: Number($('f-debit').value) || 0,
      credit: Number($('f-credit').value) || 0,
      etat: $('f-etat').value,
      exercice_id: exerciceId,
    };
    if (!data.libelle) return;
    const localId = Date.now() + Math.floor(Math.random() * 1000);
    pushUndo({ store: 'ecritures', type: 'insert', id: localId, inverseChange: CHANGE_FOR.ecritures.delete(localId) });
    await put('ecritures', { ...data, id: localId });
    await enqueueChange({ op: 'insert_ecriture', key: `ins:ecriture:${localId}`, data });
    notifyChanged();
    $('f-libelle').value = '';
    $('f-debit').value = '0';
    $('f-credit').value = '0';
    await loadLocal();
    $('f-libelle').focus();
  }));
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
      emptyLabel: 'Aucun compte enregistré.',
      confirmDelete: (row) => `Supprimer le compte ${row.numero} — ${row.libelle} ?`,
      onCommit: async (row, key, value) => {
        const updated = { ...row, [key]: value };
        pushUndo({ store: 'comptes', type: 'update', prev: row, inverseChange: CHANGE_FOR.comptes.update(row) });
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
        pushUndo({ store: 'comptes', type: 'delete', row, inverseChange: CHANGE_FOR.comptes.insert(row) });
        await del('comptes', row.id);
        await enqueueChange({ op: 'delete_compte', key: `del:compte:${row.id}`, data: { id: row.id } });
        notifyChanged();
        await loadLocal();
      },
    },
  );
}

function setupCompteForm() {
  $('compte-form').addEventListener('submit', (event) => asWork(async () => {
    event.preventDefault();
    const id = Date.now();
    const data = { numero: $('c-numero').value.trim(), libelle: $('c-libelle').value.trim() };
    if (!data.numero || !data.libelle) return;
    pushUndo({ store: 'comptes', type: 'insert', id, inverseChange: CHANGE_FOR.comptes.delete(id) });
    await put('comptes', { id, ...data });
    await enqueueChange({ op: 'insert_compte', key: `ins:compte:${id}`, data });
    notifyChanged();
    $('c-numero').value = '';
    $('c-libelle').value = '';
    await loadLocal();
  }));
}

// ---------- Onglet Exercices ----------

function renderExercicesTable() {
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
      emptyLabel: 'Aucun exercice enregistré.',
      confirmDelete: (row) => `Supprimer l'exercice du ${fmtDate(row.date_debut)} au ${fmtDate(row.date_fin)} ?`,
      onCommit: async (row, key, value) => {
        const updated = { ...row, [key]: value };
        if (updated.date_debut && updated.date_fin && updated.date_debut > updated.date_fin) return;
        pushUndo({ store: 'exercices', type: 'update', prev: row, inverseChange: CHANGE_FOR.exercices.update(row) });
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
        pushUndo({ store: 'exercices', type: 'delete', row, inverseChange: CHANGE_FOR.exercices.insert(row) });
        await del('exercices', row.id);
        await enqueueChange({ op: 'delete_exercice', key: `del:exercice:${row.id}`, data: { id: row.id } });
        notifyChanged();
        await loadLocal();
      },
    },
  );
}

function setupExerciceForm() {
  $('exercice-form').addEventListener('submit', (event) => asWork(async () => {
    event.preventDefault();
    const data = { date_debut: $('x-debut').value, date_fin: $('x-fin').value };
    if (!data.date_debut || !data.date_fin) return;
    if (data.date_debut > data.date_fin) {
      $('x-fin').classList.add('cell-error');
      return;
    }
    $('x-fin').classList.remove('cell-error');
    const id = Date.now();
    pushUndo({ store: 'exercices', type: 'insert', id, inverseChange: CHANGE_FOR.exercices.delete(id) });
    await put('exercices', { id, ...data });
    await enqueueChange({ op: 'insert_exercice', key: `ins:exercice:${id}`, data });
    notifyChanged();
    $('x-debut').value = '';
    $('x-fin').value = '';
    await loadLocal();
  }));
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
  const imports = await getAll('fec_imports');
  for (const imp of imports) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${imp.filename} — ${imp.inserees} insérée(s), ${imp.doublons} doublon(s) ignoré(s) <em>(${imp.created_at})</em></span>`;
    list.appendChild(li);
  }
  if (imports.length === 0) {
    list.innerHTML = '<li><span>Aucun fichier FEC importé.</span></li>';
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
  const bar = $('fec-progress'); // EF-46 : vraie barre de progression
  const barLabel = $('fec-progress-label');
  el.textContent = 'Import en cours…';
  el.dataset.state = '';
  if (bar) { bar.hidden = false; bar.max = 1; bar.value = 0; }
  if (barLabel) barLabel.textContent = '';
  try {
    const text = await file.text();
    const { rows, error } = parseFec(text);
    if (error) {
      el.textContent = error;
      el.dataset.state = 'error';
      if (bar) bar.hidden = true;
      return;
    }
    if (bar) bar.max = rows.length;
    const result = await importFecRows(rows, file.name, (done, total) => {
      if (bar) bar.value = done;
      const pct = total ? Math.round((100 * done) / total) : 100;
      if (barLabel) barLabel.textContent = `${done} / ${total} lignes (${pct} %)`;
      el.textContent = `Import en cours… ${done} / ${total} (${pct} %)`;
    });
    if (bar) bar.value = bar.max;
    await put('fec_imports', result);
    renderFecResult(result);
    await loadLocal();
    await renderFecImports();
    notifyChanged();
    syncNow();
  } catch (e) {
    el.textContent = 'Import impossible : ' + (e.message || e);
    el.dataset.state = 'error';
    if (bar) bar.hidden = true;
    if (barLabel) barLabel.textContent = '';
  }
}

async function renderHistory() {
  const list = $('history-list');
  list.innerHTML = '';
  try {
    const res = await fetch(`/api/history?client=${encodeURIComponent(currentClient())}`);
    if (!res.ok) throw new Error('offline');
    const body = await res.json();
    if (!body.ok) throw new Error('err');
    for (const h of body.history) {
      const li = document.createElement('li');
      li.innerHTML = `<span>#${h.id} — ${h.label} <em>(${h.created_at})</em> <code>${String(h.hash || '').slice(0, 12)}…</code></span>`;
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
  renderHistoryLog();
}

// Journal des actions (commits) : sync_log chaîné par hash dans IndexedDB
// (store sync_log, schéma v12) — identique web et app Electron (le renderer
// Electron est un Chromium : même IndexedDB, même code db-local.js).
// Un « git » principal (client=null) + un « git » par client : on affiche le
// journal du client sélectionné et le journal principal.
async function renderHistoryLog() {
  const block = $('history-log-block');
  const list = $('history-log');
  const listGlobal = $('history-log-global');
  if (!block || !list || !listGlobal) return;
  block.hidden = false;
  list.innerHTML = '';
  listGlobal.innerHTML = '';
  const clientLabel = $('history-log-client');
  if (clientLabel) clientLabel.textContent = currentClient();
  try {
    const client = currentClient();
    const renderInto = (ul, actions) => {
      for (const a of actions.slice().reverse()) { // plus récent d'abord
        const li = document.createElement('li');
        const data = (() => { try { return JSON.parse(a.data || '{}'); } catch { return {}; } })();
        const label = data.libelle || data.numero || data.code || (data.id != null ? `#${data.id}` : '');
        li.innerHTML = `<span><code>${String(a.hash || '').slice(0, 12)}…</code> ${a.op} ${label} <em>(${a.ts || ''})</em></span>`;
        ul.appendChild(li);
      }
      if (actions.length === 0) ul.innerHTML = '<li><span>Aucune action journalisée.</span></li>';
    };
    renderInto(list, (await getSyncLog('', client)).actions);
    renderInto(listGlobal, (await getSyncLog('', null)).actions);
  } catch (e) {
    list.innerHTML = '<li><span>Journal indisponible.</span></li>';
  }
}

async function restoreState(historyId) {
  const res = await fetch(`/api/restore/${historyId}?client=${encodeURIComponent(currentClient())}`, { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (res.status === 403) {
    // rollback réservé à l'expert-comptable (reset complet du client côté serveur)
    alert(body.error || 'Restauration réservée au rôle expert-comptable');
    return;
  }
  if (!res.ok) return;
  if (body.ok) {
    // le serveur a restauré le snapshot chiffré : on le re-tire et on le déchiffre
    await pullAndMerge();
    notifyChanged();
    await loadLocal();
    // Propagation multi-serveurs (app Electron) : le blob restauré est poussé
    // immédiatement vers tous les serveurs configurés (relais), en plus de la
    // propagation automatique par SSE/polling vers les autres postes.
    if (window.flowLocal && typeof window.flowLocal.sync === 'function') {
      await window.flowLocal.sync({});
    }
  }
}

// ---------- Onglets ----------

// ---------- EF-11 : onglets selon le rôle ----------

const ROLE_LABELS = {
  'administrateur': 'Administrateur',
  'expert-comptable': 'Expert-comptable',
  'comptable': 'Comptable',
  'client': 'Client',
  'salarie': 'Salarié',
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
      if (!confirm(`Supprimer l'utilisateur ${u.username} et sa base de données chiffrée ?`)) return;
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

// EF-48 : sélecteur de client dans l'en-tête — bascule sans quitter la session.
async function setupClientSelector() {
  const sel = $('client-select');
  if (!sel) return;
  let clients = [];
  try {
    const res = await fetch('/api/me/clients');
    if (res.ok) clients = (await res.json()).clients || [];
  } catch (e) { /* hors ligne : on garde le client courant */ }
  sel.innerHTML = '';
  const current = currentClient();
  const known = clients.some((c) => c.id === current);
  for (const c of clients) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.societe || c.siren || c.id;
    if (c.id === current) opt.selected = true;
    sel.appendChild(opt);
  }
  if (!known && clients.length > 0) {
    setCurrentClient(clients[0].id);
    sel.value = clients[0].id;
  }
  sel.onchange = async () => {
    const prev = currentClient();
    const next = sel.value;
    if (next === prev) return;
    setCurrentClient(next);
    try {
      // pousse les blocs en attente de l'ancien client, puis tire le nouveau
      await syncNow(prev);
      const pulled = await pullAndMerge(next, true); // force : la base locale a pu être vidée à la bascule précédente
      if (!pulled) {
        // client sans blob serveur : base vide côté serveur -> on vide le local
        const { loadAll } = await import('./db-local.js');
        await loadAll({});
      }
      await loadLocal();
      await refreshChangesCount();
      if (!$('panel-clients').hidden) renderClients();
    } finally {
      window.__clientSwitchDone = (window.__clientSwitchDone || 0) + 1;
    }
  };
}

async function renderClients() {
  const tbody = document.querySelector('#clients-table tbody');
  tbody.innerHTML = '';
  const res = await fetch('/api/clients');
  if (!res.ok) {
    tbody.innerHTML = '<tr><td colspan="7">Accès réservé à l\'administrateur ou à l\'expert-comptable.</td></tr>';
    return;
  }
  const body = await res.json();
  const canManage = state.role === 'administrateur' || state.role === 'expert-comptable';
  const canDelete = state.role === 'administrateur';
  const typesSociete = await (await fetch('/api/cerfa/types-societe')).json();
  const typeOptions = typesSociete.ok ? typesSociete.types : [];
  for (const c of body.clients) {
    const tr = document.createElement('tr');
    const tdId = document.createElement('td');
    tdId.textContent = c.id;
    const tdSociete = document.createElement('td');
    const tdSiren = document.createElement('td');
    const tdType = document.createElement('td');
    if (canManage) {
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
        await fetch(`/api/clients/${encodeURIComponent(c.id)}/update`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ societe: s.value, siren: n.value, type_societe: sel.value }),
        });
        renderClients();
      });
      tdSociete.appendChild(s);
      tdSiren.appendChild(n);
      tdSiren.appendChild(save);
      tdType.appendChild(sel);
    } else {
      tdSociete.textContent = c.societe || '';
      tdSiren.textContent = c.siren || '';
      const opt = typeOptions.find(t => t.code === c.type_societe);
      tdType.textContent = opt ? opt.label : (c.type_societe || '');
    }
    const tdSize = document.createElement('td');
    tdSize.textContent = `${(c.db.size_bytes / 1024).toFixed(1)} Ko`;
    const tdVer = document.createElement('td');
    tdVer.textContent = c.db.schema_version != null ? `v${c.db.schema_version}` : '—';
    const tdHist = document.createElement('td');
    tdHist.textContent = c.db.last_snapshot || '—';
    const tdAct = document.createElement('td');
    if (canDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = 'Supprimer';
      delBtn.addEventListener('click', async () => {
        await fetch(`/api/clients/${encodeURIComponent(c.id)}/delete`, { method: 'POST' });
        renderClients();
        setupClientSelector();
      });
      tdAct.appendChild(delBtn);
    }
    for (const td of [tdId, tdSociete, tdSiren, tdType, tdSize, tdVer, tdHist, tdAct]) tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function setupClientForm() {
  const form = $('client-form');
  if (!form) return;
  fetch('/api/cerfa/types-societe')
    .then((r) => r.json())
    .then((body) => {
      const sel = $('new-client-type');
      if (body.ok && sel) {
        sel.innerHTML = '<option value="">—</option>' + body.types.map(
          (t) => `<option value="${t.code}">${t.label}</option>`,
        ).join('');
      }
    })
    .catch(() => {});
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const typeSociete = $('new-client-type').value;
    const fecFile = $('new-client-fec').files[0] || null;
    const res = await fetch('/api/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        societe: $('new-client-societe').value.trim(),
        siren: $('new-client-siren').value.trim(),
        type_societe: typeSociete,
      }),
    });
    const body = await res.json();
    if (!res.ok || !body.ok) return;
    $('client-form').reset();
    await initialiserNouveauClient(body.id, typeSociete, fecFile);
    renderClients();
    setupClientSelector();
  });
}

// EF-48 : à la création d'un client, on bascule dessus et on initialise sa
// base : comptes PCG par défaut, exercice comptable de l'année en cours, et
// optionnellement import du FEC N-1 (écritures d'ouverture).
async function initialiserNouveauClient(clientId, typeSociete, fecFile) {
  const prev = currentClient();
  setCurrentClient(clientId);
  if (prev !== clientId) await syncNow(prev);
  const pulled = await pullAndMerge(clientId, true);
  if (!pulled) {
    const { loadAll } = await import('./db-local.js');
    await loadAll({});
  }
  const existants = new Set((await getAll('comptes')).map((c) => c.numero));
  for (const c of comptesPcg(typeSociete)) {
    if (existants.has(c.numero)) continue;
    const id = Date.now() + Math.floor(Math.random() * 1000);
    await put('comptes', { id, numero: c.numero, libelle: c.libelle });
    await enqueueChange({ op: 'insert_compte', key: `ins:compte:${id}`, data: { numero: c.numero, libelle: c.libelle } });
  }
  if ((await getAll('exercices')).length === 0) {
    const ex = exerciceParDefaut();
    const id = Date.now();
    await put('exercices', { id, ...ex });
    await enqueueChange({ op: 'insert_exercice', key: `ins:exercice:${id}`, data: ex });
  }
  if (fecFile) await importFec(fecFile);
  await loadLocal();
  await refreshChangesCount();
  await syncNow(clientId);
}

// ---------- EF-13 / EF-14 : vue Traitement et vue Cerfa & EDI ----------

const CERFA_LIST = [
  { type: 'liasse', label: 'Liasse (2050/2051/2052)' },
  { type: 'is', label: 'IS (2065)' },
  { type: 'tva', label: 'TVA (3310-CA3)' },
  { type: '1447-CFE', label: 'CFE (1447-CFE)' },
  { type: '1335-CVAE', label: 'CVAE (1335-CVAE)' },
];

function setupTraitementSubTabs() {
  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.sub-panel').forEach((p) => { p.hidden = p.id !== `sub-${btn.dataset.sub}`; });
      if (btn.dataset.sub === 'is') renderIS();
      if (btn.dataset.sub === 'tva') renderTVA();
      if (btn.dataset.sub === 'bilan') renderSoldes();
      if (btn.dataset.sub === 'liasse') { renderLiasse(); setupTeledec(); }
      if (btn.dataset.sub === 'cfe') renderCfe();
      if (btn.dataset.sub === 'paie') renderPaie();
      if (btn.dataset.sub === 'recouvrement') renderRecouvrement();
      if (btn.dataset.sub === 'banque') renderBanque();
      if (btn.dataset.sub === 'liasse') renderLiasse();
      if (btn.dataset.sub === 'documents') renderDocLignes();
      if (btn.dataset.sub === 'superpdp') renderSuperPDP();
      if (btn.dataset.sub === 'facturex') renderFactureX();
      if (btn.dataset.sub === 'notefrais') renderNoteFrais();
      if (btn.dataset.sub === 'imports') renderImports();
    });
  });
  // EF-75 : le rôle « client » atterrit sur le sous-onglet « Imports » de Traitement.
  if (state.role === 'client' && $('subtab-imports')) $('subtab-imports').click();
  $('btn-go-cerfa').addEventListener('click', () => $('tab-cerfa').click());

  // Upload avec pièce jointe : hash SHA-256, stockage du document, détection
  // duplicata, proposition de compte par apprentissage (EF-20/21/22).
  async function traiterUploads(files, typeDoc, msgEl, renderFn) {
    const pdfs = [...files].filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length === 0) return;
    // Pipeline unique (import-pipeline.js) : OCR/LLM serveur, document attaché,
    // affectation par ligne du relevé, session + relevé mensuel.
    const res = await importerFichiers(pdfs, { typeDoc, source: 'pdf' });
    notifyChanged();
    syncNow();
    msgEl.textContent = `${res.nb} ligne(s) proposée(s) depuis ${pdfs.length} PDF` +
      (res.nbDuplicata ? ` — ${res.nbDuplicata} en duplicata (pièce déjà connue)` : '') + '.';
    renderFn();
  }

  async function uploadPdfFiles(files) {
    await withBusy('btn-banque-ocr', 'Analyse en cours…', async () => {
      await traiterUploads(files, $('banque-type-doc').value, $('banque-msg'), renderBanque);
    });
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
    await withBusy('btn-doc-analyser', 'Analyse en cours…', async () => {
      await traiterUploads(files, $('doc-type-doc').value, $('doc-msg'), renderDocLignes);
    });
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
  const lignes = await getAll('releve_lignes');
  const tiers = await getAll('tiers');
  return lignes.map((l) => ({
    ...l,
    etat: l.statut || l.etat || 'brouillon',
    compte_numero: state.comptes.find((c) => c.id === l.compte_id)?.numero || null,
    tiers_nom: tiers.find((t) => t.id === l.tiers_id)?.nom || null,
  }));
}

async function fetchTiersOptions() {
  const tiers = await getAll('tiers');
  return [
    { value: '', label: '—' },
    ...tiers.map((t) => ({ value: t.id, label: `${t.nom} (${t.type})` })),
  ];
}

async function renderLignes(tbody, lignes, withSource) {
  const tiersOptions = await fetchTiersOptions();
  // IMP-7 : groupes (factures) non équilibrés -> surlignés
  const deseq = groupesDesequilibres(lignes);
  const rows = lignes.map((l) => ({
    ...l,
    compte_label: l.compte_numero
      ? `${l.compte_numero} (conf. ${(l.confiance * 100).toFixed(0)}%)`
      : '—',
    rowClass: [
      l.groupe_id && deseq.has(l.groupe_id) ? 'groupe-desequilibre' : '',
      l.statut && l.statut !== 'valide' ? 'ligne-non-validee' : '',
    ].filter(Boolean).join(' '),
  }));
  const columns = [];
  if (withSource) columns.push({ key: 'source', label: 'Source', type: 'text', editable: false });
  columns.push(
    { key: 'date', label: 'Date', type: 'date', editable: true },
    { key: 'libelle', label: 'Libellé', type: 'text', editable: true },
    { key: 'montant', label: 'Montant', type: 'number', editable: true, format: (v) => fmtMontant(v) },
    {
      key: 'compte_id', label: 'Compte', type: 'autocomplete', editable: true,
      items: () => [
        { value: '', label: '—' },
        ...state.comptes.map((c) => ({ value: c.id, label: `${c.numero} — ${c.libelle}` })),
      ],
      getText: (o) => o.label,
      format: (v, row) => row.compte_label || '—',
    },
    {
      key: 'tiers_id', label: 'Tiers', type: 'autocomplete', editable: true,
      items: () => tiersOptions,
      getText: (o) => o.label,
      format: (v, row) => row.tiers_nom || '—',
    },
    { key: 'statut_pdp', label: 'Statut PDP', type: 'text', editable: false, format: (v) => v || '—' },
    {
      key: 'lettrage', label: 'Lettrage', type: 'text', editable: false,
      format: (v, row) => !row.lettre_statut ? '—'
        : `${row.lettre_statut === 'valide' ? '✓ lettré' : row.lettre_statut === 'refuse' ? '✗ refusé' : '… proposé'} ${Math.abs(Number(row.lettre_montant) || 0).toFixed(2)} €${row.lettre_type ? ` (${row.lettre_type})` : ''}`,
    },
    {
      key: 'etat', label: 'État', type: 'autocomplete', editable: true,
      items: () => [
        { value: 'brouillon', label: 'brouillon' },
        { value: 'valide', label: 'valide' },
        { value: 'erreur', label: 'erreur' },
        { value: 'doublon', label: 'doublon' },
        { value: 'duplicata', label: 'duplicata' },
      ],
      getText: (o) => o.label,
      format: (v) => v || 'brouillon',
    },
    {
      key: 'pj', label: 'PJ', type: 'link', editable: false,
      href: (row) => row.document_id ? `pj://${row.document_id}` : '#',
      linkLabel: 'PJ',
    },
    {
      key: 'voir_ecritures', label: 'Écritures', type: 'link', editable: false,
      href: (row) => row.groupe_id ? `#ecritures?groupe=${encodeURIComponent(row.groupe_id)}` : '#',
      linkLabel: 'Écritures',
    },
    { key: 'ajouter_ligne', label: '', type: 'action', actionLabel: '＋' },
    { key: 'regen', label: '', type: 'action', actionLabel: '↺' },
    { key: 'lettrer_ok', label: '', type: 'action', actionLabel: '✓ lettrer' },
    { key: 'lettrer_ko', label: '', type: 'action', actionLabel: '✗' },
    { key: 'llm', label: '', type: 'action', actionLabel: '✨ LLM' },
    { key: 'valider', label: '', type: 'action', actionLabel: 'Valider' },
  );
  renderEditableGrid(tbody, columns, rows, {
    onCommit: async (row, key, value) => {
      const stored = await getAll('releve_lignes');
      const target = stored.find((l) => l.id === row.id) || row;
      if (key === 'etat') target.statut = value;
      else if (key === 'tiers_id') target.tiers_id = value === '' ? null : Number(value);
      else target[key] = value;
      await put('releve_lignes', target);
      if (key === 'etat' && target.ecriture_id) {
        const ecritures = await getAll('ecritures');
        const e = ecritures.find((x) => x.id === target.ecriture_id);
        if (e) { e.etat = value; await put('ecritures', e); }
      }
      notifyChanged();
      syncNow();
      renderBanque();
      renderDocLignes();
      renderSuperPDP();
    },
    onAction: async (row, key) => {
      const stored = await getAll('releve_lignes');
      const target = stored.find((l) => l.id === row.id) || row;
      // EF-42 : valider/refuser une proposition de lettrage (sans toucher à l'écriture)
      if (key === 'lettrer_ok') {
        const ecrOk = target.ecriture_id ? (await getAll('ecritures')).find((e) => e.id === target.ecriture_id) : null;
        if (!peutValiderLettrage(target, ecrOk)) {
          alert("Lettrage verrouillé : validez d'abord l'écriture de cette ligne (bouton « Valider »), le lettrage se valide ensuite.");
          return;
        }
        await validerLettrageDeLigne(target.id);
        renderBanque(); renderDocLignes(); renderSuperPDP(); renderFactureX(); renderNoteFrais();
        return;
      }
      if (key === 'lettrer_ko') {
        await refuserLettrageDeLigne(target.id);
        renderBanque(); renderDocLignes(); renderSuperPDP(); renderFactureX(); renderNoteFrais();
        return;
      }
      // IMP-11 : ajout libre d'une ligne d'écriture dans le groupe (facture) courant
      if (key === 'ajouter_ligne') {
        await put('releve_lignes', {
          id: Date.now() + Math.floor(Math.random() * 1e6),
          source: target.source, date: target.date, libelle: 'Nouvelle ligne',
          montant: 0, compte_id: null, confiance: 0, tiers_id: target.tiers_id ?? null,
          statut: 'propose', ecriture_id: null,
          session_id: target.session_id ?? null, type_document: target.type_document || '',
          donnees_json: target.donnees_json ?? null, piece_hash: target.piece_hash ?? null,
          groupe_id: target.groupe_id || null,
          created_at: new Date().toISOString(),
        });
        notifyChanged();
        syncNow();
        renderBanque();
        renderDocLignes();
        renderSuperPDP();
        return;
      }
      // Proposition de compte à la demande par chaîne LLM externe (MCP local) —
      // disponible uniquement dans l'app Electron (pont flowLocal exposé par le preload).
      if (key === 'llm') {
        if (!window.flowLocal?.propositionLlm) {
          alert('Proposition LLM disponible uniquement dans l\'application locale (Electron).');
          return;
        }
        try {
          const res = await window.flowLocal.propositionLlm({
            libelle: target.libelle, montant: target.montant, date: target.date,
          });
          if (!res?.ok) { alert(`Proposition LLM : ${res?.error || 'échec'}`); return; }
          target.compte_id = res.compte_id ?? target.compte_id;
          target.confiance = res.confiance ?? target.confiance;
          target.statut = target.statut === 'valide' ? 'valide' : 'propose';
          target.raisonnement_llm = res.raisonnement || '';
          await put('releve_lignes', target);
          notifyChanged();
          syncNow();
          renderBanque();
          renderDocLignes();
          renderSuperPDP();
        } catch (e) {
          alert(`Proposition LLM : ${e.message || e}`);
        }
        return;
      }
      // EF-21 : duplicata -> aucune écriture créée ; doublon -> créée mais marquée
      if (target.statut === 'duplicata') {
        alert('Duplicata : cette pièce (hash identique) a déjà généré une écriture — aucune écriture créée.');
        return;
      }
      // EF-38 : régénération après suppression des écritures du groupe
      if (key === 'regen') {
        const groupeId = target.groupe_id;
        const restants = ecrituresDuGroupe(await getAll('ecritures'), groupeId);
        if (restants.length) {
          alert('Les écritures du groupe existent encore : supprimez-les d\'abord (lien « Écritures ») avant de régénérer.');
          return;
        }
        const groupe = groupeId ? stored.filter((l) => l.groupe_id === groupeId) : [target];
        let parts = null;
        if (target.donnees_json && target.type_document) {
          parts = await lignesDepuisFactureJson(JSON.parse(target.donnees_json), {
            typeDoc: target.type_document, source: target.source,
            groupeId, hash: target.piece_hash, sessionId: target.session_id,
          });
        }
        for (const t of groupe) {
          if (parts) {
            const p = parts.find((x) => x.role === t.role) || parts[0];
            Object.assign(t, { ...p, id: t.id, created_at: t.created_at });
          }
          t.statut = 'propose';
          t.ecriture_id = null;
          await put('releve_lignes', t);
        }
        await listerRelevesMensuels();
        notifyChanged();
        syncNow();
        renderBanque();
        renderDocLignes();
        renderSuperPDP();
        renderFactureX();
        renderNoteFrais();
        renderImports();
        return;
      }
      // IMP-7 : une facture (groupe_id) = plusieurs écritures validées ensemble
      const groupe = target.groupe_id
        ? stored.filter((l) => l.groupe_id === target.groupe_id && l.statut !== 'duplicata')
        : [target];
      const ecritures = await getAll('ecritures');
      const fournisseur = String(target.source).replace(/\.pdf$/i, '');
      // Traitement comptable français : une facture = UNE écriture (même ecriture_num,
      // même journal AC/VE/OD/BQ) composée de plusieurs lignes équilibrées (IMP-7).
      const JOURNAL_PAR_TYPE = { facture_achat: 'AC', facture_vente: 'VE', note_frais: 'OD', releve_bancaire: 'BQ' };
      const codeJournal = JOURNAL_PAR_TYPE[target.type_document] || 'OD';
      const journal = (await getAll('journaux')).find((j) => j.code === codeJournal) || null;
      const ecritureNum = target.groupe_id || `L${target.id}`;
      const idsCreees = [];
      let isDoublon = false;
      for (const t of groupe) {
        if (!isDoublon) isDoublon = findDoublon(t.date, t.montant, fournisseur, ecritures);
        const ecriture = {
          id: Date.now() + idsCreees.length, date: t.date,
          journal_id: journal ? journal.id : null, ecriture_num: ecritureNum,
          compte_id: t.compte_id,
          libelle: t.libelle, debit: t.montant >= 0 ? t.montant : 0,
          credit: t.montant < 0 ? -t.montant : 0,
          etat: isDoublon ? 'doublon' : 'brouillon', exercice_id: null,
          document_id: t.document_id || null,
          piece_ref: t.source || null,
          piece_hash: t.piece_hash || null,
          tiers_id: t.tiers_id ?? null,
          groupe_id: t.groupe_id || null,
          // EF-42 : le lettrage reste 'propose' à la validation de l'écriture ; il se valide après, dans le listing de lettrage.
          lettre_avec: t.lettre_avec || null,
          lettre_montant: t.lettre_montant ?? null,
          lettre_statut: t.lettre_statut || null,
          lettre_type: t.lettre_type || null,
          fournisseur,
        };
        await put('ecritures', ecriture);
        ecritures.push(ecriture);
        idsCreees.push(ecriture.id);
        // EF-75 : si la pièce a un compte analytique, la répartition est reprise sur l'écriture
        if (ecriture.document_id) await repartitionPiecePourEcriture(ecriture.document_id, ecriture.id);
        // EF-20 : apprentissage libellé -> compte + retour enrichi (même fournisseur)
        await enregistrerApprentissage(t.libelle, t.compte_id);
        // EF-32 IMP-10 : correction opérateur (compte/tiers) réinjectée pour la prochaine facture
        if (t.compte_id) await enregistrerApprentissage2d(t.libelle, t.compte_id, t.tiers_id ?? null);
        t.ecriture_id = ecriture.id;
        t.statut = ecriture.etat;
        await put('releve_lignes', t);
      }
      await listerRelevesMensuels();
      const docsFournisseur = await documentsDuFournisseur(fournisseur);
      const liees = await ecrituresLiees(target.compte_id);
      notifyChanged();
      syncNow();
      await loadLocal();
      renderBanque();
      renderDocLignes();
      renderSuperPDP();
      const msg = [`${idsCreees.length} écriture(s) créée(s) (#${idsCreees.join(', #')})`];
      if (isDoublon) msg.push('⚠ doublon détecté (date+montant+fournisseur identiques)');
      if (docsFournisseur.length > 1) msg.push(`${docsFournisseur.length} documents du même fournisseur`);
      if (liees.length) msg.push(`${liees.length} écriture(s) liée(s) au compte`);
      console.log('[validation]', msg.join(' — '));
      if (isDoublon) alert(msg.join('\n'));
    },
  });
}

// Lien « Écritures » d'une facture/note validée : onglet Écritures filtré + surligné
// sur les écritures du groupe (édition/suppression possibles après validation).
function ouvrirEcrituresGroupe(groupeId) {
  state.filters.groupe_id = groupeId;
  state.page = 1;
  $('tab-ecritures').click();
  renderEcritures();
}

document.addEventListener('click', (ev) => {
  const a = ev.target.closest && ev.target.closest('a[href^="#ecritures?groupe="]');
  if (!a) return;
  ev.preventDefault();
  const groupe = new URLSearchParams(a.getAttribute('href').split('?')[1]).get('groupe');
  if (groupe) ouvrirEcrituresGroupe(groupe);
});

// Ouverture de la pièce jointe locale (pj://<document_id>) dans la visionneuse
// embarquée (EF-67) : popup nommée, réutilisée et mise à jour dynamiquement.
document.addEventListener('click', async (ev) => {
  const a = ev.target.closest && ev.target.closest('a[href^="pj://"]');
  if (!a) return;
  ev.preventDefault();
  await afficherPieceJustificative(Number(a.getAttribute('href').slice(5)));
});

// Rendu commun à toutes les vues de lignes proposées (Banque, Documents, SuperPDP,
// Facture-X) : une fois la facture obtenue en JSON, tout passe par le même pipeline
// (lignesDepuisFactureJson) et le même affichage (renderLignes) -> tests minimisés.
async function renderVueLignes(tbodySelector, prefixeSource, withSource) {
  const toutes = await fetchLignes();
  const lignes = prefixeSource
    ? toutes.filter((l) => String(l.source || '').startsWith(prefixeSource))
    : toutes;
  await renderLignes(document.querySelector(tbodySelector), lignes, withSource);
}

async function renderBanque() {
  await renderVueLignes('#banque-table tbody', null, false);
  await renderLettragesProposes();
  await renderPowens();
}

// EF-42 : listing dédié aux propositions de lettrage (facture -> banque ET banque -> facture).
// Le lettrage ne se valide (✓) que si l'écriture de la ligne bancaire a d'abord été validée.
async function renderLettragesProposes() {
  const tbody = document.querySelector('#lettrages-table tbody');
  const msg = $('lettrages-msg');
  if (!tbody) return;
  const toutes = await fetchLignes();
  const proposees = toutes.filter((l) => l.lettre_statut === 'propose');
  tbody.innerHTML = '';
  msg.textContent = proposees.length
    ? `${proposees.length} proposition(s) de lettrage en attente — validez d'abord l'écriture de la ligne, puis le lettrage.`
    : 'Aucune proposition de lettrage en attente.';
  const ecritures = await getAll('ecritures');
  for (const l of proposees) {
    const tr = document.createElement('tr');
    const ecr = l.ecriture_id ? ecritures.find((e) => e.id === l.ecriture_id) : null;
    const peut = peutValiderLettrage(l, ecr);
    const solde = l.lettre_avec ? soldeRestantGroupe(l.lettre_avec, toutes) : null;
    const ecritureTxt = l.ecriture_id ? `écriture #${l.ecriture_id} (${l.statut})` : `pas d'écriture (${l.statut})`;
    tr.innerHTML = `
      <td>${fmtDate(l.date)}</td>
      <td>${escapeHtml(l.libelle || '')}</td>
      <td>${fmtMontant(l.montant)}</td>
      <td>${ecritureTxt}</td>
      <td>${escapeHtml(l.lettre_avec || '—')}${solde != null ? ` (solde ${fmtMontant(solde)})` : ''}</td>
      <td>${fmtMontant(l.lettre_montant || 0)}</td>
      <td>${escapeHtml(l.lettre_type || '')}</td>
      <td></td>`;
    const tdActions = tr.lastElementChild;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = '✓ lettrer';
    ok.disabled = !peut;
    if (!peut) ok.title = "Validez d'abord l'écriture de cette ligne (bouton « Valider » dans le listing ci-dessus)";
    ok.addEventListener('click', async () => {
      await validerLettrageDeLigne(l.id);
      renderBanque(); renderDocLignes(); renderSuperPDP(); renderFactureX(); renderNoteFrais();
    });
    const ko = document.createElement('button');
    ko.type = 'button';
    ko.textContent = '✗';
    ko.title = 'Refuser cette proposition de lettrage';
    ko.addEventListener('click', async () => {
      await refuserLettrageDeLigne(l.id);
      renderBanque(); renderDocLignes(); renderSuperPDP(); renderFactureX(); renderNoteFrais();
    });
    tdActions.append(ok, ' ', ko);
    tbody.appendChild(tr);
  }
}

// --- Connecteur Powens (relevé mensuel par API, 100 % côté client) ---

const MOIS_NOMS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

async function renderPowens() {
  const cfg = await powensGetConfig();
  if (cfg) {
    $('powens-domain').value = cfg.domain || '';
    $('powens-client-id').value = cfg.client_id || '';
    $('powens-client-secret').value = cfg.client_secret || '';
  } else {
    $('powens-domain').value = POWENS_DEFAULT_DOMAIN;
  }
  // sélecteur mois/année
  const selMois = $('powens-mois');
  if (selMois.options.length === 0) {
    MOIS_NOMS.forEach((nom, i) => {
      const o = document.createElement('option');
      o.value = String(i + 1);
      o.textContent = nom;
      selMois.appendChild(o);
    });
    const now = new Date();
    selMois.value = String(now.getMonth() + 1);
    $('powens-annee').value = String(now.getFullYear());
  }
  // liste des connexions bancaires
  const sel = $('powens-connexion');
  const courant = sel.value;
  sel.innerHTML = '';
  if (cfg && cfg.access_token) {
    try {
      const connexions = await powensConnexions(cfg);
      if (!connexions.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = '— aucune banque connectée —';
        sel.appendChild(o);
      }
      for (const c of connexions) {
        const o = document.createElement('option');
        o.value = String(c.id);
        const banque = c.connector && c.connector.name ? c.connector.name : `connecteur #${c.id_connector}`;
        o.textContent = `#${c.id} ${banque} (${c.state || '?'})`;
        sel.appendChild(o);
        if (estAReparer(c)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn-powens-reparer';
          b.dataset.connectionId = String(c.id);
          b.textContent = `Réparer #${c.id}`;
          sel.parentElement.appendChild(b);
        }
      }
      if (courant) sel.value = courant;
    } catch (e) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = `erreur: ${e.message}`;
      sel.appendChild(o);
    }
  } else {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = cfg ? '— non authentifié —' : '— non configuré —';
    sel.appendChild(o);
  }
}

async function setupPowens() {
  $('powens-config-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const res = await powensSaveConfig({
      domain: $('powens-domain').value.trim() || POWENS_DEFAULT_DOMAIN,
      client_id: $('powens-client-id').value.trim(),
      client_secret: $('powens-client-secret').value,
    });
    if (res.error) { $('powens-msg').textContent = res.error; return; }
    try {
      const cfg = await powensGetConfig();
      const auth = await powensAuthInit(cfg);
      $('powens-msg').textContent = `Authentifié auprès de Powens (user #${auth.id_user}). Token stocké localement (chiffré).`;
    } catch (e) {
      $('powens-msg').textContent = `Erreur auth Powens : ${e.message}`;
    }
    await renderPowens();
  });

  // Polling des connexions pendant que la Webview est ouverte (pas de callback) :
  // mode 'connect' = on attend une NOUVELLE connexion active ;
  // mode 'reconnect' = on attend que la connexion cible repasse à 'active'.
  let powensPollTimer = null;
  const POWENS_POLL_MS = 2500;
  const POWENS_POLL_TIMEOUT_MS = 5 * 60 * 1000; // 5 min max
  const POWENS_POLL_MAX_ERREURS = 3;

  function fermerWebviewPowens(msg) {
    if (powensPollTimer) { clearInterval(powensPollTimer); powensPollTimer = null; }
    $('powens-webview').src = 'about:blank';
    $('powens-webview-overlay').hidden = true;
    if (msg) $('powens-msg').textContent = msg;
    renderPowens();
  }

  function demarrerPollingPowens(cfg, { mode, avantIds = null, cibleId = null, labelSucces }) {
    let erreurs = 0;
    const debut = Date.now();
    powensPollTimer = setInterval(async () => {
      if (Date.now() - debut > POWENS_POLL_TIMEOUT_MS) {
        fermerWebviewPowens('Délai dépassé (5 min) : la connexion bancaire n\'a pas été validée. Réessayez.');
        return;
      }
      try {
        const apres = await powensConnexions(await powensGetConfig());
        let ok = null;
        if (mode === 'connect') {
          ok = apres.find((c) => !avantIds.has(c.id) && c.state === 'active');
        } else {
          ok = apres.find((c) => c.id === cibleId && c.state === 'active');
        }
        if (ok) fermerWebviewPowens(labelSucces(ok));
      } catch (e) {
        erreurs++;
        if (erreurs >= POWENS_POLL_MAX_ERREURS) {
          fermerWebviewPowens(`Polling Powens interrompu après ${erreurs} erreurs (${e.message}).`);
        }
      }
    }, POWENS_POLL_MS);
  }

  async function ouvrirWebviewPowens({ flow, connectionId = null }) {
    const cfg = await powensGetConfig();
    if (!cfg || !cfg.access_token) {
      $('powens-msg').textContent = 'Enregistrez la configuration et authentifiez-vous d\'abord.';
      return;
    }
    try {
      const code = await powensCode(cfg, cfg.access_token);
      const url = buildWebviewUrl(cfg, code, { flow, connectionId });
      const avantIds = new Set((await powensConnexions(cfg)).map((c) => c.id));
      $('powens-webview').src = url;
      $('powens-webview-overlay').hidden = false;
      $('powens-msg').textContent = flow === 'reconnect'
        ? `Réparation de la connexion #${connectionId} en cours — validez dans la fenêtre Powens.`
        : 'Connectez votre banque dans la fenêtre Powens — détection automatique à la validation.';
      demarrerPollingPowens(cfg, {
        mode: flow,
        avantIds,
        cibleId: connectionId,
        labelSucces: (c) => {
          const banque = c.connector && c.connector.name ? c.connector.name : `#${c.id}`;
          return flow === 'reconnect'
            ? `Connexion #${c.id} réparée : ${banque}.`
            : `Banque connectée : ${banque} (connexion #${c.id}).`;
        },
      });
    } catch (e) {
      $('powens-msg').textContent = `Erreur Webview Powens : ${e.message}`;
    }
  }

  $('btn-powens-connect').addEventListener('click', () => ouvrirWebviewPowens({ flow: 'connect' }));

  // Boutons « Réparer » (délégation : les boutons sont recréés à chaque renderPowens)
  $('sub-banque').addEventListener('click', (ev) => {
    const btn = ev.target.closest('.btn-powens-reparer');
    if (btn) ouvrirWebviewPowens({ flow: 'reconnect', connectionId: Number(btn.dataset.connectionId) });
  });

  $('btn-powens-webview-close').addEventListener('click', () => {
    fermerWebviewPowens('Fenêtre Powens fermée manuellement — si la banque était connectée, elle apparaîtra dans la liste.');
  });

  $('btn-powens-releve').addEventListener('click', async () => {
    await withBusy('btn-powens-releve', 'Récupération en cours…', async () => {
      const cfg = await powensGetConfig();
      if (!cfg || !cfg.access_token) {
        $('powens-msg').textContent = 'Connecteur Powens non authentifié.';
        return;
      }
      const annee = Number($('powens-annee').value);
      const mois = Number($('powens-mois').value);
      const connectionId = $('powens-connexion').value ? Number($('powens-connexion').value) : null;
      try {
        const res = await importerReleveMensuel(cfg, { annee, mois, connectionId });
        if (res.error) { $('powens-msg').textContent = res.error; return; }
        notifyChanged();
        syncNow();
        await loadLocal();
        await renderBanque();
        $('powens-msg').textContent =
          `Relevé ${res.periode} importé : ${res.nb} ligne(s)` +
          (res.nbDuplicata ? ` — ${res.nbDuplicata} déjà connue(s)` : '') + '. À valider ci-dessous.';
      } catch (e) {
        $('powens-msg').textContent = `Erreur Powens : ${e.message}`;
      }
    });
  });
}

async function renderDocLignes() {
  await renderVueLignes('#doc-table tbody', null, true);
}

// --- EF-34 : connecteur SuperPDP (factures achat & vente par API directe navigateur) ---

async function renderSuperPDP() {
  await renderVueLignes('#superpdp-table tbody', 'superpdp:', true);
  const cfg = await superpdpGetConfig();
  const mode = cfg?.mode || 'own';
  $('superpdp-mode-own').checked = mode === 'own';
  $('superpdp-mode-flow').checked = mode === 'flow';
  $('superpdp-own-fields').hidden = mode !== 'own';
  $('superpdp-flow-fields').hidden = mode !== 'flow';
  if (cfg) {
    $('superpdp-base').value = cfg.base_url;
    $('superpdp-client-id').value = cfg.client_id || '';
    $('superpdp-client-secret').value = cfg.client_secret || '';
  } else {
    $('superpdp-base').value = SUPERPDP_DEFAULT_BASE;
  }
}

// EF-51 V-CONN-5 : callback OAuth SuperPDP (?superpdp_code=...) -> échange unique
// côté serveur, tokens enregistrés en mode 'flow' dans le coffre chiffré client.
async function handleConnecteurCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('superpdp_code');
  if (!code) return;
  window.history.replaceState({}, '', window.location.pathname);
  try {
    const res = await fetch('/api/connecteurs/superpdp/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const body = await res.json();
    if (!body.ok) throw new Error(body.error || `HTTP ${res.status}`);
    const saved = await superpdpSaveConfig({
      base_url: SUPERPDP_DEFAULT_BASE,
      mode: 'flow',
      tokens: body.tokens,
      app_client_id: body.app_client_id,
    });
    if (saved.error) throw new Error(saved.error);
    notifyChanged();
    syncNow();
    await renderSuperPDP();
    $('superpdp-msg').textContent = 'Compte SuperPDP connecté via Flow — les tokens restent chiffrés en local.';
  } catch (err) {
    const el = $('superpdp-msg');
    if (el) el.textContent = `Connexion via Flow échouée : ${err.message}`;
  }
}

async function setupSuperPDP() {
  for (const r of [$('superpdp-mode-own'), $('superpdp-mode-flow')]) {
    r.addEventListener('change', () => {
      $('superpdp-own-fields').hidden = !$('superpdp-mode-own').checked;
      $('superpdp-flow-fields').hidden = !$('superpdp-mode-flow').checked;
    });
  }
  $('btn-superpdp-flow').addEventListener('click', async () => {
    await withBusy('btn-superpdp-flow', 'Connexion…', async () => {
      const res = await fetch('/api/connecteurs/superpdp/authorize-url');
      const body = await res.json();
      if (!body.ok) { $('superpdp-msg').textContent = body.error || `HTTP ${res.status}`; return; }
      window.location.href = body.authorize_url;
    });
  });
  $('superpdp-config-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const res = await superpdpSaveConfig({
      base_url: $('superpdp-base').value.trim() || SUPERPDP_DEFAULT_BASE,
      client_id: $('superpdp-client-id').value.trim(),
      client_secret: $('superpdp-client-secret').value,
    });
    $('superpdp-msg').textContent = res.error ? res.error : 'Configuration SuperPDP enregistrée localement.';
  });

  async function recuperer(direction, btnId) {
    await withBusy(btnId, 'Récupération en cours…', async () => {
      const cfg = await superpdpGetConfig();
      if (!cfg) {
        $('superpdp-msg').textContent = 'Connecteur non configuré : renseignez URL, client ID et secret.';
        return;
      }
      try {
        const res = await importerFactures(cfg, direction);
        if (res.error) { $('superpdp-msg').textContent = res.error; return; }
        notifyChanged();
        syncNow();
        await loadLocal();
        await renderSuperPDP();
        $('superpdp-msg').textContent =
          `${res.nb} facture(s) ${direction === 'inbound' ? 'd\'achat' : 'de vente'} importée(s)` +
          (res.nbDuplicata ? ` — ${res.nbDuplicata} déjà connue(s)` : '') + '.';
      } catch (err) {
        $('superpdp-msg').textContent = `Erreur SuperPDP : ${err.message}`;
      }
    });
  }

  $('btn-superpdp-achat').addEventListener('click', () => recuperer('inbound', 'btn-superpdp-achat'));
  $('btn-superpdp-vente').addEventListener('click', () => recuperer('outbound', 'btn-superpdp-vente'));
  $('btn-superpdp-statuts').addEventListener('click', async () => {
    await withBusy('btn-superpdp-statuts', 'Statuts en cours…', async () => {
      const cfg = await superpdpGetConfig();
      if (!cfg) { $('superpdp-msg').textContent = 'Connecteur non configuré.'; return; }
      try {
        const r = await rafraichirStatutsPDP(cfg);
        notifyChanged();
        syncNow();
        await renderSuperPDP();
        $('superpdp-msg').textContent = `Statuts PDP rafraîchis pour ${r.nb} facture(s).`;
      } catch (err) {
        $('superpdp-msg').textContent = `Erreur SuperPDP : ${err.message}`;
      }
    });
  });
}

// --- EF-35 : sous-section « Facture-X » (XML local ou PDF via OCR/LLM serveur) ---

async function renderFactureX() {
  await renderVueLignes('#facturex-table tbody', 'facturex:', true);
}

// --- EF-36 : notes de frais (salarié/gérant/associé), même pipeline que Facture-X ---

async function renderNoteFrais() {
  await renderVueLignes('#notefrais-table tbody', 'notefrais:', true);
  const sel = $('notefrais-tiers');
  const courant = sel.value;
  const tiers = await tiersNoteDeFrais();
  sel.innerHTML = '';
  for (const t of tiers) {
    const o = document.createElement('option');
    o.value = t.id;
    o.textContent = `${t.nom} (${t.type}${t.compte_aux ? ', ' + t.compte_aux : ''})`;
    sel.appendChild(o);
  }
  if (courant) sel.value = courant;
}

async function setupNoteFrais() {
  async function analyser(files) {
    const liste = [...files].filter((f) => /\.pdf$/i.test(f.name));
    if (!liste.length) return;
    const tiersId = Number($('notefrais-tiers').value) || null;
    const tiers = (await getAll('tiers')).find((t) => t.id === tiersId) || null;
    if (!tiers) { $('notefrais-msg').textContent = 'Sélectionnez un salarié / gérant / associé.'; return; }
    await withBusy('btn-notefrais-ocr', 'Analyse en cours…', async () => {
      // Pipeline unique, affectation au niveau du groupe (note = document)
      const res = await importerFichiers(liste, { typeDoc: 'note_frais', source: 'notefrais', tiers, ocr: true });
      notifyChanged();
      syncNow();
      await loadLocal();
      renderBanque();
      renderDocLignes();
      renderSuperPDP();
      renderFactureX();
      renderNoteFrais();
      $('notefrais-msg').textContent = `${res.nb} ligne(s) proposée(s) depuis ${liste.length} note(s) de frais — non validées en rouge.`;
    });
  }

  $('notefrais-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    await analyser([...$('notefrais-files').files, ...$('notefrais-dir').files]);
    $('notefrais-files').value = '';
    $('notefrais-dir').value = '';
  });

  const dz = $('notefrais-dropzone');
  dz.addEventListener('dragover', (ev) => { ev.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dz.classList.remove('dragover');
    await analyser(await fichiersDepuisDataTransfer(ev.dataTransfer));
  });
}

async function setupFactureX() {
  async function insererFichiers(files, modeOcr) {
    const liste = [...files].filter((f) => /\.(xml|pdf)$/i.test(f.name));
    if (!liste.length) return;
    const typeDoc = $('facturex-type-doc').value;
    await withBusy(modeOcr ? 'btn-facturex-ocr' : 'btn-facturex-inserer', 'Traitement en cours…', async () => {
      // Pipeline unique : XML parsé local, PDF via OCR/LLM serveur (si modeOcr)
      const res = await importerFichiers(liste, { typeDoc, source: 'facturex', ocr: modeOcr });
      notifyChanged();
      syncNow();
      await loadLocal();
      renderBanque();
      renderDocLignes();
      renderSuperPDP();
      renderFactureX();
      $('facturex-msg').textContent = `${res.nb} ligne(s) proposée(s) depuis ${liste.length} facture(s) — non validées en rouge.`;
    });
  }

  function fichiersSelectionnes() {
    return [...$('facturex-files').files, ...$('facturex-dir').files];
  }

  $('facturex-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    await insererFichiers(fichiersSelectionnes(), false);
    $('facturex-files').value = '';
    $('facturex-dir').value = '';
  });
  $('btn-facturex-ocr').addEventListener('click', async () => {
    await insererFichiers(fichiersSelectionnes(), true);
    $('facturex-files').value = '';
    $('facturex-dir').value = '';
  });

  const dz = $('facturex-dropzone');
  dz.addEventListener('dragover', (ev) => { ev.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dz.classList.remove('dragover');
    await insererFichiers(await fichiersDepuisDataTransfer(ev.dataTransfer), false);
  });
}

// EF-46 : les traitements (CR, TVA, grand livre, bilan) sont mémoïzés et ne sont
// recalculés que quand les données changent (state.dataVersion) — évite de
// reparcourir toutes les écritures à chaque affichage d'onglet.
const traitementsCache = { v: -1, cr: null, tva: null, gl: null, bilan: null };
function traitements() {
  if (traitementsCache.v !== state.dataVersion) {
    traitementsCache.cr = compteResultat(state.ecritures, state.comptes);
    traitementsCache.tva = tva(state.ecritures, state.comptes);
    traitementsCache.gl = grandLivre(state.ecritures, state.comptes, state.journaux);
    traitementsCache.bilan = plaquetteBilan(state.ecritures, state.comptes);
    traitementsCache.v = state.dataVersion;
  }
  return traitementsCache;
}

async function renderIS() {
  const el = $('is-result');
  const cr = traitements().cr;
  const is = impotSocietes(cr.resultat);
  el.innerHTML = `<p>Bénéfice comptable : <strong>${fmtMontantEur(cr.resultat)}</strong><br>`
    + `Taux réduit PME 15 % jusqu'à ${fmtMontantEur(42500)}, puis 25 %<br>`
    + `<strong>IS dû : ${fmtMontantEur(is.is)}</strong> (taux moyen ${is.taux_moyen.toFixed(1)} %)</p>`;
  { // v2.96 : comparatif N-1
    const s1 = snapshotVueN1('is');
    if (s1) {
      const dIs = Math.round(is.is) - (Number(s1.data.is) || 0);
      el.innerHTML += `<p class="col-n1">N-1 (${s1.date_debut} → ${s1.date_fin}) : bénéfice ${fmtMontantEur(s1.data.resultat)}, IS ${fmtMontantEur(s1.data.is)} — Δ IS ${dIs >= 0 ? '+' : ''}${fmtMontantEur(dIs)}</p>`;
    }
  }
}

async function renderTVA() {
  const el = $('tva-result');
  const t = traitements().tva;
  const credit = t.tva_a_payer < 0 ? -t.tva_a_payer : 0;
  el.innerHTML = `<p>TVA collectée (4457) : <strong>${fmtMontantEur(t.tva_collectee)}</strong><br>`
    + `TVA déductible (4456) : ${fmtMontantEur(t.tva_deductible)}<br>`
    + `<strong>TVA à payer : ${fmtMontantEur(Math.max(0, t.tva_a_payer))}</strong> — Crédit de TVA : ${fmtMontantEur(credit)}</p>`;
  { // v2.96 : comparatif N-1
    const s1 = snapshotVueN1('tva');
    if (s1) {
      const d = Math.round(t.tva_a_payer) - (Number(s1.data.tva_a_payer) || 0);
      el.innerHTML += `<p class="col-n1">N-1 (${s1.date_debut} → ${s1.date_fin}) : collectée ${fmtMontantEur(s1.data.tva_collectee)}, à payer ${fmtMontantEur(s1.data.tva_a_payer)} — Δ ${d >= 0 ? '+' : ''}${fmtMontantEur(d)}</p>`;
    }
  }
  const periodeInput = $('tva-periode');
  if (periodeInput && !periodeInput.value) {
    const now = new Date();
    periodeInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}

let paieCourante = null;

function renderPaie() {
  if (paieCourante) afficherPaie(paieCourante);
}

function afficherPaie(p) {
  $('paie-result').innerHTML = `<p>Brut : <strong>${fmtMontantEur(p.salaire_brut)}</strong> — `
    + `charges salariales : ${fmtMontantEur(p.charges_salariales)} — charges patronales : ${fmtMontantEur(p.charges_patronales)}<br>`
    + `<strong>Net à payer : ${fmtMontantEur(p.net_a_payer)}</strong></p>`;
  const tbody = document.querySelector('#paie-table tbody');
  tbody.innerHTML = '';
  for (const e of p.ecritures) {
    const tr = document.createElement('tr');
    for (const v of [e.compte, e.libelle, (Number(e.debit) || 0).toFixed(2), (Number(e.credit) || 0).toFixed(2)]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  const a = $('dl-dsn-xml');
  if (a) {
    const now = new Date();
    const periode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const blob = new Blob([dsnXml(p, { siren: state.profile?.siren, societe: state.profile?.societe, periode })], { type: 'application/xml' });
    a.href = URL.createObjectURL(blob);
    a.setAttribute('download', `DSN-${periode}.xml`);
  }
}

function setupPaie() {
  const btn = $('btn-paie-calcul');
  if (!btn) return;
  btn.addEventListener('click', () => {
    paieCourante = calculerPaie({
      salaireBrut: parseFloat($('paie-brut').value) || 0,
      tauxSalarial: (parseFloat($('paie-taux-salarial').value) || 0) / 100,
      tauxPatronal: (parseFloat($('paie-taux-patronal').value) || 0) / 100,
    });
    afficherPaie(paieCourante);
  });
  $('btn-paie-valider').addEventListener('click', async () => {
    if (!paieCourante) return;
    const now = new Date().toISOString().slice(0, 10);
    const ex = state.exercices[0] || null;
    let journal = state.journaux.find((j) => j.code === 'PAI');
    if (!journal) {
      const jid = Date.now();
      journal = { id: jid, code: 'PAI', libelle: 'Paie' };
      await put('journaux', journal);
      await enqueueChange({ op: 'insert_journal', key: `ins:journal:${jid}`, data: { code: 'PAI', libelle: 'Paie' } });
    }
    for (const e of paieCourante.ecritures) {
      let compte = state.comptes.find((c) => c.numero === e.compte);
      if (!compte) {
        const cid = Date.now() + Math.floor(Math.random() * 1000);
        compte = { id: cid, numero: e.compte, libelle: e.libelle };
        await put('comptes', compte);
        await enqueueChange({ op: 'insert_compte', key: `ins:compte:${cid}`, data: { numero: e.compte, libelle: e.libelle } });
      }
      const localId = Date.now() + Math.floor(Math.random() * 1000) + e.compte.length;
      const data = {
        date: now, journal_id: journal.id, compte_id: compte.id,
        libelle: `Paie — ${e.libelle}`, debit: e.debit, credit: e.credit,
        etat: 'brouillon', exercice_id: ex ? ex.id : null,
      };
      await put('ecritures', { ...data, id: localId });
      await enqueueChange({ op: 'insert_ecriture', key: `ins:ecriture:${localId}`, data });
    }
    notifyChanged();
    await loadLocal();
    syncNow();
    $('paie-result').innerHTML += '<p>Écritures de paie enregistrées.</p>';
  });
}

let rapprochementCourant = null;

async function executerRapprochement() {
  const tolerance = parseInt($('rapprochement-tolerance').value, 10) || 3;
  const lignes = await getAll('releve_lignes');
  rapprochementCourant = rapprocher(lignes, state.ecritures, state.comptes, { toleranceJours: tolerance });
  const r = rapprochementCourant;
  $('rapprochement-msg').textContent =
    `${r.rapprochees.length} rapprochée(s), ${r.lignes_non_rapprochees.length} ligne(s) non rapprochée(s), ${r.ecritures_non_rapprochees.length} écriture(s) non rapprochée(s).`;
  const tbody = document.querySelector('#rapprochement-table tbody');
  tbody.innerHTML = '';
  for (const p of r.rapprochees) {
    const tr = document.createElement('tr');
    const ec = p.ecriture;
    for (const v of [p.ligne.date, p.ligne.libelle, `${(Number(p.ligne.montant) || 0).toFixed(2)}`, `${ec.date} — ${ec.libelle}`]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function setupRapprochement() {
  const btn = $('btn-rapprocher');
  if (!btn) return;
  btn.addEventListener('click', executerRapprochement);
  $('btn-rapprochement-valider').addEventListener('click', async () => {
    if (!rapprochementCourant) await executerRapprochement();
    for (const p of rapprochementCourant.rapprochees) {
      await put('releve_lignes', { ...p.ligne, statut: 'rapprochee' });
      const ec = { ...p.ecriture, rapprochement: p.ligne.id };
      await put('ecritures', ec);
      await enqueueChange({ op: 'update_ecriture', key: `upd:ecriture:${ec.id}`, data: { id: ec.id, rapprochement: p.ligne.id } });
    }
    notifyChanged();
    await loadLocal();
    syncNow();
    $('rapprochement-msg').textContent += ' — rapprochements marqués.';
  });
}

let recouvrementCourant = null;

function fmtSolde(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function vueSnapshotKey(vue, exerciceId) { return `${vue}-${exerciceId}`; }

async function snapshotSoldes(exercice) {
  const bal = balanceParCompte(state.ecritures, state.comptes);
  const soldes = {};
  for (const [num, b] of bal.entries()) soldes[num] = Math.round(b.credit - b.debit);
  const row = { id: vueSnapshotKey('soldes', exercice.id), vue: 'soldes', exercice_id: exercice.id,
    date_debut: exercice.date_debut, date_fin: exercice.date_fin, soldes, saved_at: new Date().toISOString() };
  await put('vue_snapshots', row);
  state.vueSnapshots[row.id] = row;
  return row;
}

function snapshotSoldesN1() {
  const actif = (state.exercices || []).find((e) => e.statut === 'ouvert');
  if (!actif) return null;
  const anterieurs = (state.exercices || [])
    .filter((e) => e.id !== actif.id && e.date_debut && e.date_debut < (actif.date_debut || ''))
    .sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''));
  const ex1 = anterieurs[0];
  return ex1 ? (state.vueSnapshots[vueSnapshotKey('soldes', ex1.id)] || null) : null;
}

async function snapshotVue(vue, exercice, data) {
  const row = { id: vueSnapshotKey(vue, exercice.id), vue, exercice_id: exercice.id,
    date_debut: exercice.date_debut, date_fin: exercice.date_fin, data, saved_at: new Date().toISOString() };
  await put('vue_snapshots', row);
  state.vueSnapshots[row.id] = row;
  return row;
}

function snapshotVueN1(vue) {
  const actif = (state.exercices || []).find((e) => e.statut === 'ouvert');
  if (!actif) return null;
  const anterieurs = (state.exercices || [])
    .filter((e) => e.id !== actif.id && e.date_debut && e.date_debut < (actif.date_debut || ''))
    .sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''));
  const ex1 = anterieurs[0];
  return ex1 ? (state.vueSnapshots[vueSnapshotKey(vue, ex1.id)] || null) : null;
}

async function renderSoldes() {
  const btn = $('btn-soldes-refresh');
  const doRender = async () => {
    const bal = balanceParCompte(state.ecritures, state.comptes);
    const snap1 = snapshotSoldesN1(); // v2.95 : comparatif N-1 des soldes
    const cmp = snap1 ? compareSnapshots(Object.fromEntries([...bal.entries()].map(([n, b]) => [n, String(Math.round(b.credit - b.debit))])), Object.fromEntries(Object.entries(snap1.soldes).map(([n, v]) => [n, String(v)]))) : null;
    const thead = document.querySelector('#soldes-comptes-table thead tr');
    if (thead && !thead.querySelector('.col-n1')) {
      const th = document.createElement('th');
      th.className = 'col-n1';
      th.textContent = snap1 ? `Solde N-1 (${snap1.date_debut} → ${snap1.date_fin})` : 'N-1';
      thead.appendChild(th);
    }
    const tbody = document.querySelector('#soldes-comptes-table tbody');
    if (tbody) {
      tbody.innerHTML = '';
      for (const [num, b] of [...bal.entries()].sort()) {
        const c = state.comptes.find((x) => String(x.numero) === num);
        const tr = document.createElement('tr');
        for (const v of [num, c ? c.libelle : '', fmtSolde(b.debit), fmtSolde(b.credit), fmtSolde(b.credit - b.debit)]) {
          const td = document.createElement('td');
          td.textContent = v;
          tr.appendChild(td);
        }
        if (cmp) {
          const td1 = document.createElement('td');
          td1.className = 'col-n1';
          const cc = cmp[num];
          if (cc) {
            td1.textContent = cc.n1 !== 0 || cc.n !== 0 ? `${cc.n1} (Δ ${cc.delta >= 0 ? '+' : ''}${cc.delta})` : '';
            if (cc.delta !== 0) td1.classList.add('liasse-delta');
          }
          tr.appendChild(td1);
        }
        tbody.appendChild(tr);
      }
    }
    const tiers = await getAll('tiers').catch(() => []);
    const tbodyT = document.querySelector('#soldes-tiers-table tbody');
    if (tbodyT) {
      tbodyT.innerHTML = '';
      for (const { tiers: t, solde } of balanceParTiers(state.ecritures, tiers, state.comptes)) {
        const tr = document.createElement('tr');
        for (const v of [t.nom, t.compte_aux || '', fmtSolde(solde)]) {
          const td = document.createElement('td');
          td.textContent = v;
          tr.appendChild(td);
        }
        tbodyT.appendChild(tr);
      }
    }
  };
  if (btn) {
    btn.onclick = doRender;
    await doRender();
  }
}

let tdcClient = null;
let tdcPollTimer = null;

function setupTeledec() {
  if (tdcClient) return;
  tdcClient = createTeledecClient({ apiUrl: (window.TELEDEC_API_URL || 'https://app.teledec.fr') });
  const sel = $('tdc-millesime');
  if (sel && !sel.options.length) {
    for (const m of [2026, 2025]) {
      const o = document.createElement('option');
      o.value = m; o.textContent = String(m);
      sel.appendChild(o);
    }
  }
  const bandeau = $('teledec-bandeau');
  if (bandeau) {
    tdcClient.getToken()
      .then(() => { bandeau.textContent = 'TELEDEC : disponible (jeton obtenu)'; })
      .catch((e) => { bandeau.textContent = `TELEDEC : indisponible (${e.message})`; });
  }
  $('btn-tdc-preview').addEventListener('click', previewLiasseMarqueBlanche);
  $('btn-tdc-transmettre').addEventListener('click', transmettreLiasseTeledec);
  $('btn-tdc-statut').addEventListener('click', () => pollStatutTeledec(true));
}

async function specLiasseCourante() {
  const form = $('liasse-form-select').value; // ex. "2065"
  const millesime = Number($('tdc-millesime').value) || 2026;
  const res = await fetch(`/static/liasses/${form}-${millesime}.json`);
  if (!res.ok) throw new Error(`spec ${form}-${millesime}.json introuvable`);
  return res.json();
}

function saisiesKey(form, millesime) {
  const actif = (state.exercices || []).find((e) => e.statut === 'ouvert');
  return `${form}-${millesime}-${actif ? actif.id : 'courant'}`;
}

async function getSaisies(form, millesime) {
  const key = saisiesKey(form, millesime);
  return state.liasseSaisies[key] || { id: key, cases: {}, date: null };
}

async function saveSaisieCase(form, millesime, code, value) {
  const key = saisiesKey(form, millesime);
  const row = state.liasseSaisies[key] || { id: key, cases: {}, date: null };
  if (value === '' || value == null) delete row.cases[code]; else row.cases[code] = String(value);
  row.date = new Date().toISOString();
  await put('liasse_saisies', row);
  state.liasseSaisies[key] = row;
}

function snapshotKey(form, millesime, exerciceId) {
  return `${form}-${millesime}-${exerciceId}`;
}

async function saveSnapshotLiasse(form, millesime, payload, statut, reference) {
  const actif = (state.exercices || []).find((e) => e.statut === 'ouvert');
  const id = snapshotKey(form, millesime, actif ? actif.id : 'courant');
  const row = { id, form, millesime, exercice_id: actif ? actif.id : null,
    date_debut: actif ? actif.date_debut : null, date_fin: actif ? actif.date_fin : null,
    cases: payload.cases, surcharges: payload.surcharges || [], statut, reference: reference || null,
    saved_at: new Date().toISOString() };
  await put('liasse_snapshots', row);
  state.liasseSnapshots[id] = row;
  return row;
}

function snapshotN1(form, millesime) {
  const actif = (state.exercices || []).find((e) => e.statut === 'ouvert');
  if (!actif) return null;
  const anterieurs = (state.exercices || [])
    .filter((e) => e.id !== actif.id && e.date_debut && e.date_debut < (actif.date_debut || ''))
    .sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''));
  const ex1 = anterieurs[0];
  if (!ex1) return null;
  return state.liasseSnapshots[snapshotKey(form, millesime, ex1.id)] || null;
}

function modeAvanceActif() {
  const cb = $('tdc-mode-avance');
  return !!(cb && cb.checked);
}

async function previewLiasseMarqueBlanche() {
  const form = $('liasse-form-select').value;
  const millesime = Number($('tdc-millesime').value) || 2026;
  const spec = await specLiasseCourante();
  const filled = fillCases(spec, state.ecritures, state.comptes, state.profile || {});
  const saisies = await getSaisies(form, millesime);
  const { cases, surcharges } = applyOverrides(filled, saisies);
  const snap1 = snapshotN1(form, millesime); // v2.94 : comparatif N-1
  const cmp = snap1 ? compareSnapshots(cases, snap1.cases) : null;
  const pre = $('tdc-preview');
  pre.hidden = false;
  pre.textContent = JSON.stringify({ formulaire: form, bloc: spec.bloc, cases, surcharges,
    n_1: snap1 ? { date_debut: snap1.date_debut, date_fin: snap1.date_fin, statut: snap1.statut, reference: snap1.reference } : null }, null, 2);
  const thead = document.querySelector('#liasse-edit-table thead tr');
  if (thead && !thead.querySelector('.col-n1')) {
    const th = document.createElement('th');
    th.className = 'col-n1';
    th.textContent = snap1 ? `N-1 (${snap1.date_debut} → ${snap1.date_fin})` : 'N-1';
    thead.appendChild(th);
  }
  const tbody = document.querySelector('#liasse-edit-table tbody');
  tbody.innerHTML = '';
  for (const c of spec.cases || []) {
    const src = c.source || {};
    const manuel = src.type === 'manuel';
    const editable = manuel || modeAvanceActif(); // v2.93 : mode avancé = toute case éditable (dernier recours)
    const tr = document.createElement('tr');
    if (surcharges.some((s) => s.code === c.code)) tr.classList.add('liasse-surchargée');
    for (const v of [c.code, c.label || '']) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    const td = document.createElement('td');
    if (src.type === 'option') {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = saisies.cases[c.code] === '1' || saisies.cases[c.code] === 'true';
      cb.addEventListener('change', () => saveSaisieCase(form, millesime, c.code, cb.checked ? '1' : ''));
      td.appendChild(cb);
    } else if (editable) {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = '1';
      inp.value = saisies.cases[c.code] ?? cases[c.code] ?? '';
      if (manuel) inp.dataset.categorie = src.categorie || '';
      inp.addEventListener('change', () => saveSaisieCase(form, millesime, c.code, inp.value));
      td.appendChild(inp);
    } else {
      td.textContent = cases[c.code] || '';
      td.classList.add('liasse-auto');
    }
    tr.appendChild(td);
    if (cmp) { // v2.94 : colonne N-1 + écart
      const td1 = document.createElement('td');
      td1.className = 'col-n1';
      const c = cmp[c.code];
      if (c) {
        td1.textContent = c.n1 !== 0 || c.n !== 0 ? `${c.n1} (Δ ${c.delta >= 0 ? '+' : ''}${c.delta}${c.pct != null ? `, ${c.pct}%` : ''})` : '';
        if (c.delta !== 0) td1.classList.add('liasse-delta');
      }
      tr.appendChild(td1);
    }
    tbody.appendChild(tr);
  }
}

async function transmettreLiasseTeledec() {
  const st = $('tdc-status');
  const form = $('liasse-form-select').value;
  const millesime = Number($('tdc-millesime').value) || 2026;
  let res;
  let payload = null;
  try {
    const spec = await specLiasseCourante();
    const filled = fillCases(spec, state.ecritures, state.comptes, state.profile || {});
    const saisies = await getSaisies(form, millesime);
    const { cases, surcharges } = applyOverrides(filled, saisies); // v2.93 : saisies + surcharges mode avancé
    payload = { formulaire: form, bloc: spec.bloc, millesime, cases, surcharges };
    res = await tdcClient.submitMarqueBlanche(payload);
  } catch (e) {
    res = { ok: false, errors: [`transport: ${e.message}`] };
  }
  if (res.ok) {
    if (payload) await saveSnapshotLiasse(form, millesime, payload, 'Sent', res.reference || null); // v2.94 : snapshot N pour futur comparatif
    st.textContent = `Transmis à TELEDEC — référence ${res.reference || '—'}, statut Sent. Polling du statut…`;
    pollStatutTeledec();
  } else {
    st.textContent = `Échec de transmission (${res.status || 'transport'})`;
    afficherErreursTeledec(res.errors || []);
  }
}

async function pollStatutTeledec(manuel = false) {
  const form = $('liasse-form-select').value;
  clearInterval(tdcPollTimer);
  const tick = async () => {
    const r = await tdcClient.getStatus(form);
    const st = $('tdc-status');
    st.textContent = `Statut TELEDEC [${form}] : ${r.status}${r.ok ? ' — accepté' : ''}`;
    afficherErreursTeledec(r.errors || []);
    if (r.ok || r.status === 'ERREUR' || r.status === 'Rejected') clearInterval(tdcPollTimer);
  };
  await tick();
  if (!manuel) tdcPollTimer = setInterval(tick, 10000);
}

function afficherErreursTeledec(erreurs) {
  const ul = $('tdc-erreurs');
  if (!ul) return;
  ul.innerHTML = '';
  for (const e of erreurs) {
    const li = document.createElement('li');
    li.textContent = e;
    li.className = 'cell-error';
    ul.appendChild(li);
  }
}


async function renderRecouvrement() {
  const btn = $('btn-recouvrement');
  if (!btn) return;
  const delai = parseInt($('recouvrement-delai').value, 10) || 30;
  const tiers = await getAll('tiers').catch(() => []);
  recouvrementCourant = calculerRecouvrement(state.ecritures, state.comptes, tiers, { delaiJours: delai });
  const r = recouvrementCourant;
  $('recouvrement-result').innerHTML = `<p>Total dû : <strong>${fmtMontantEur(r.total_du)}</strong> — `
    + `<strong>${r.nb_en_retard}</strong> créance(s) en retard (délai ${r.delai_jours} j, au ${r.date_ref})</p>`;
  const tbody = document.querySelector('#recouvrement-table tbody');
  tbody.innerHTML = '';
  for (const row of r.rows) {
    const tr = document.createElement('tr');
    for (const v of [row.compte, row.tiers, fmtMontantEur(row.solde), row.date, row.echeance, row.en_retard ? 'En retard' : 'À jour']) {
      const td = document.createElement('td');
      td.textContent = v;
      if (row.en_retard && v === 'En retard') td.className = 'cell-error';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function setupRecouvrement() {
  const btn = $('btn-recouvrement');
  if (!btn) return;
  btn.addEventListener('click', renderRecouvrement);
  $('recouvrement-delai').addEventListener('change', renderRecouvrement);
  $('btn-relance-pdf').addEventListener('click', async () => {
    if (!recouvrementCourant) await renderRecouvrement();
    const enRetard = recouvrementCourant.rows.filter((r) => r.en_retard);
    const meta = { societe: state.profile?.societe || '', dateRef: recouvrementCourant.date_ref };
    const lignes = enRetard.length
      ? enRetard.flatMap((row, i) => [...lettreRelanceTexte(row, meta), ...(i < enRetard.length - 1 ? ['--- page suivante ---', ''] : [])])
      : ['Aucune créance en retard.'];
    downloadBlob('lettres-relance.pdf', new Blob([buildPdf('Lettres de relance', lignes)], { type: 'application/pdf' }));
  });
}

let cfeCourant = null;

function renderCfe() {
  const sel = $('cfe-exercice');
  if (!sel) return;
  sel.innerHTML = state.exercices.map((e) =>
    `<option value="${e.id}">${e.date_debut} → ${e.date_fin}</option>`).join('');
}

function setupCfe() {
  const btn = $('btn-cfe-calcul');
  if (!btn) return;
  const calculer = () => {
    const exId = $('cfe-exercice').value;
    const exercice = state.exercices.find((e) => String(e.id) === String(exId)) || state.exercices[0] || {};
    const tauxCfe = (parseFloat($('cfe-taux').value) || 2) / 100;
    cfeCourant = calculerCfeCvae(state.ecritures, state.comptes, exercice, { tauxCfe });
    $('cfe-result').innerHTML = `<p>Exercice ${exercice.date_debut || ''} → ${exercice.date_fin || ''}<br>`
      + `Base immo (classe 2) : <strong>${fmtMontantEur(cfeCourant.base_immo)}</strong> — `
      + `<strong>CFE due : ${fmtMontantEur(cfeCourant.cfe)}</strong><br>`
      + `CA HT (classe 7) : ${fmtMontantEur(cfeCourant.ca_ht)} — <strong>CVAE due : ${fmtMontantEur(cfeCourant.cvae)}</strong></p>`;
    { // v2.96 : comparatif N-1
      const s1 = snapshotVueN1('cfe');
      if (s1) {
        const dCfe = Math.round(cfeCourant.cfe) - (Number(s1.data.cfe) || 0);
        const dCvae = Math.round(cfeCourant.cvae) - (Number(s1.data.cvae) || 0);
        $('cfe-result').innerHTML += `<p class="col-n1">N-1 (${s1.date_debut} → ${s1.date_fin}) : CFE ${fmtMontantEur(s1.data.cfe)} (Δ ${dCfe >= 0 ? '+' : ''}${fmtMontantEur(dCfe)}), CVAE ${fmtMontantEur(s1.data.cvae)} (Δ ${dCvae >= 0 ? '+' : ''}${fmtMontantEur(dCvae)})</p>`;
      }
    }
    const id = { siren: state.profile?.siren, societe: state.profile?.societe };
    for (const [prefix, fn, num] of [['dl-cfe', cfeXml, '1447-CFE'], ['dl-cvae', cvaeXml, '1335-CVAE']]) {
      const a = $(`${prefix}-xml`);
      if (a) {
        const blob = new Blob([fn(cfeCourant, id)], { type: 'application/xml' });
        a.href = URL.createObjectURL(blob);
        a.setAttribute('download', `${num}.xml`);
      }
    }
  };
  btn.addEventListener('click', calculer);
  $('btn-cfe-edi').addEventListener('click', async () => {
    if (!cfeCourant) calculer();
    const xml = cfeXml(cfeCourant, { siren: state.profile?.siren, societe: state.profile?.societe });
    const r = await fetch('/api/cerfa/1447-CFE/transmettre', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml }),
    });
    const body = await r.json();
    $('cfe-result').innerHTML += `<p>${r.ok ? `Accusé EDI reçu (${body.accuse?.id_transmission || ''})` : `Échec EDI : ${body.error || r.status}`}</p>`;
  });
}

let ca3Courant = null;

function setupCa3() {
  const btn = $('btn-ca3');
  if (!btn) return;
  fetch('/api/me/profile').then((r) => r.json()).then((b) => { if (b.ok) state.profile = b.profile; }).catch(() => {});
  const calculer = () => {
    const brut = $('tva-periode').value || periodeDeDate(new Date().toISOString());
    // v2.97 : régime trimestriel -> période 'YYYY-Tn'
    const periode = ($('tva-regime').value === 'trimestriel') ? periodeTrimestreOf(`${brut}-15`) : brut;
    // v2.97 : crédit de TVA reporté = dernier crédit à reporter déclaré avant la période
    const credit = calculerCreditReporte(state.ca3Declarations || [], periode);
    const auto = calculerCa3(state.ecritures, state.comptes, periode, credit);
    // v2.98 : saisie manuelle (compta non à jour) — on surcharge les montants, journalisés vs auto
    if ($('ca3-mode-manuel').checked) {
      const val = (id) => { const el = $(id); return el ? Number(el.value) || 0 : null; };
      const c = val('ca3-manuel-collectee'), d = val('ca3-manuel-deductible'), r = val('ca3-manuel-credit');
      const { cases } = applyOverrides(
        { tva_collectee: auto.tva_collectee, tva_deductible: auto.tva_deductible, credit_reporte: auto.credit_reporte },
        { cases: { tva_collectee: String(c ?? auto.tva_collectee), tva_deductible: String(d ?? auto.tva_deductible), credit_reporte: String(r ?? auto.credit_reporte) } });
      const nette = +(Number(cases.tva_collectee) - Number(cases.tva_deductible) - Number(cases.credit_reporte)).toFixed(2);
      ca3Courant = { ...auto, tva_collectee: +Number(cases.tva_collectee).toFixed(2), tva_deductible: +Number(cases.tva_deductible).toFixed(2),
        credit_reporte: +Number(cases.credit_reporte).toFixed(2), tva_nette: nette,
        tva_a_payer: nette > 0 ? nette : 0, credit_a_reporter: nette < 0 ? -nette : 0,
        saisie_manuelle: true, auto: { tva_collectee: auto.tva_collectee, tva_deductible: auto.tva_deductible, credit_reporte: auto.credit_reporte } };
    } else {
      ca3Courant = auto;
    }
    $('ca3-result').innerHTML = `<p>Période ${ca3Courant.periode}${ca3Courant.saisie_manuelle ? ' — <strong>saisie manuelle</strong> (compta non à jour ; auto : collectée ' + fmtMontantEur(ca3Courant.auto.tva_collectee) + ', déductible ' + fmtMontantEur(ca3Courant.auto.tva_deductible) + ', crédit ' + fmtMontantEur(ca3Courant.auto.credit_reporte) + ')' : ''} — TVA collectée : <strong>${fmtMontantEur(ca3Courant.tva_collectee)}</strong>, `
      + `déductible : ${fmtMontantEur(ca3Courant.tva_deductible)}, crédit reporté : ${fmtMontantEur(ca3Courant.credit_reporte)}<br>`
      + `<strong>TVA à payer : ${fmtMontantEur(ca3Courant.tva_a_payer)}</strong> — Crédit à reporter : ${fmtMontantEur(ca3Courant.credit_a_reporter)}</p>`;
    if ($('ca3-mode-manuel').checked) { // v2.98 : champs de saisie manuelle (après le rendu du résultat)
      const champs = [['ca3-manuel-collectee', 'Collectée (4457)', ca3Courant.tva_collectee], ['ca3-manuel-deductible', 'Déductible (4456)', ca3Courant.tva_deductible], ['ca3-manuel-credit', 'Crédit reporté', ca3Courant.credit_reporte]];
      let html = '';
      for (const [id, lib, v] of champs) html += `<label>${lib} <input type="number" step="0.01" id="${id}" value="${v}"></label> `;
      $('ca3-result').insertAdjacentHTML('beforeend', `<p class="ca3-manuel">${html}</p>`);
    }
    const a = $('dl-ca3-xml');
    if (a && ca3Courant) {
      const blob = new Blob([ca3Xml(ca3Courant, { siren: state.profile?.siren, societe: state.profile?.societe })], { type: 'application/xml' });
      a.href = URL.createObjectURL(blob);
      a.setAttribute('download', `CA3-${ca3Courant.periode}.xml`);
    }
  };
  btn.addEventListener('click', calculer);
  $('tva-periode').addEventListener('change', calculer);
  $('tva-regime').addEventListener('change', calculer);
  $('ca3-mode-manuel').addEventListener('change', () => calculer());
  $('btn-ca3-edi').addEventListener('click', async () => {
    if (!ca3Courant) calculer();
    const xml = ca3Xml(ca3Courant, { siren: state.profile?.siren, societe: state.profile?.societe });
    const r = await fetch('/api/cerfa/3310-CA3/transmettre', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml }),
    });
    const body = await r.json();
    $('ca3-result').innerHTML += `<p>${r.ok ? `Accusé EDI reçu (${body.accuse?.id_transmission || ''})` : `Échec EDI : ${body.error || r.status}`}</p>`;
    if (r.ok && ca3Courant) { // v2.97 : déclare -> servira de crédit reporté aux périodes suivantes
      const decl = { id: ca3Courant.periode, ...ca3Courant, statut: 'Sent', reference: body.accuse?.id_transmission || null, saved_at: new Date().toISOString() };
      await put('ca3_declarations', decl);
      state.ca3Declarations = (state.ca3Declarations || []).filter((d) => d.id !== decl.id).concat([decl]);
    }
  });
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

function genererLiasseXmlLocal(cerfa) {
  const { cr, bilan } = traitements();
  const cases = [];
  if (cerfa === '2052' || cerfa === '2053') {
    for (const d of cr.detail) cases.push({ code: d.compte, libelle: `Compte ${d.compte}`, montant: Math.abs(d.montant) });
    cases.push({ code: 'RESULTAT', libelle: 'Résultat comptable', montant: Math.abs(cr.resultat) });
  } else if (cerfa === '2050' || cerfa === '2051') {
    for (const d of bilan.detail) cases.push({ code: d.compte, libelle: `Compte ${d.compte}`, montant: Math.abs(d.montant) });
    cases.push({ code: 'TOTAL', libelle: 'Total', montant: cerfa === '2050' ? bilan.actif : bilan.passif });
  } else {
    cases.push({ code: 'RESULTAT', libelle: 'Résultat comptable', montant: cr.resultat });
  }
  const casesXml = cases.map((c) => `  <case code="${c.code}" libelle="${c.libelle.replace(/"/g, '&quot;')}" montant="${c.montant.toFixed(2)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<formulaire numero="${cerfa}">\n${casesXml}\n</formulaire>`;
}

async function chargerLiasseForm() {
  const cerfa = $('liasse-form-select').value;
  const tbody = document.querySelector('#liasse-edit-table tbody');
  tbody.innerHTML = '';
  try {
    const sauvegardees = await getAll('liasses');
    const sauv = sauvegardees.find((l) => l.cerfa === cerfa);
    liasseXmlCourant = sauv ? sauv.xml : genererLiasseXmlLocal(cerfa);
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
    liasseXmlCourant = genererLiasseXmlLocal(sel.value);
    await chargerLiasseForm();
  });
  const btnSave = $('btn-liasse-sauvegarder');
  if (btnSave) btnSave.addEventListener('click', async () => {
    majXmlDepuisTable();
    const cerfa = sel.value;
    const sauvegardees = await getAll('liasses');
    const existant = sauvegardees.find((l) => l.cerfa === cerfa);
    const entry = existant || { id: Date.now(), cerfa };
    entry.xml = liasseXmlCourant;
    entry.updated_at = new Date().toISOString();
    await put('liasses', entry);
    notifyChanged();
    syncNow();
    alert('Liasse sauvegardée localement.');
  });
  const btnSend = $('btn-liasse-transmettre');
  if (btnSend) btnSend.addEventListener('click', async () => {
    majXmlDepuisTable();
    const cerfa = sel.value;
    const type = cerfa === '2065' ? 'is' : 'liasse';
    const res = await fetch(`/api/cerfa/${type}/transmettre`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml: liasseXmlCourant }),
    });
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
  const exercices = await getAll('exercices');
  const actif = exercices.find((e) => e.statut === 'ouvert');
  if (bandeau) {
    bandeau.textContent = actif
      ? `Exercice ouvert : du ${fmtDate(actif.date_debut)} au ${fmtDate(actif.date_fin)}`
      : 'Aucun exercice ouvert. Créez un exercice pour saisir des écritures.';
  }
  if (list) {
    list.innerHTML = exercices.map(e =>
      `<li>${fmtDate(e.date_debut)} → ${fmtDate(e.date_fin)} — <strong>${e.statut || 'ouvert'}</strong>${e.cloture_at ? ` (clôturé le ${fmtDate(e.cloture_at)})` : ''}</li>`
    ).join('') || '<li>Aucun exercice.</li>';
  }
  const btnReouv = $('btn-reouvrir-exercice');
  if (btnReouv) btnReouv.hidden = state.role !== 'administrateur';
}

function setupExercices() {
  const btnNew = $('btn-new-exercice');
  if (btnNew) btnNew.addEventListener('click', async () => {
    const date_debut = $('ex-date-debut').value;
    const date_fin = $('ex-date-fin').value;
    if (!date_debut || !date_fin) { alert('Renseignez les deux dates.'); return; }
    if (date_debut > date_fin) { alert('date_debut postérieure à date_fin.'); return; }
    const exercices = await getAll('exercices');
    for (const e of exercices) if (e.statut === 'ouvert') { e.statut = 'cloture'; e.cloture_at = new Date().toISOString(); await put('exercices', e); }
    await put('exercices', { id: Date.now(), date_debut, date_fin, statut: 'ouvert', cloture_at: null });
    notifyChanged();
    syncNow();
    renderExercices();
    await loadLocal();
  });
  const btnNext = $('btn-exercice-suivant');
  if (btnNext) btnNext.addEventListener('click', async () => {
    const exercices = await getAll('exercices');
    const dernier = exercices.filter((e) => e.statut === 'cloture').sort((a, b) => (b.date_fin || '').localeCompare(a.date_fin || ''))[0];
    if (!dernier) { alert('Aucun exercice clôturé.'); return; }
    const d = new Date(dernier.date_fin + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    const debut = d.toISOString().slice(0, 10);
    const fin = debut.slice(0, 4) + '-12-31';
    for (const e of exercices) if (e.statut === 'ouvert') { e.statut = 'cloture'; e.cloture_at = new Date().toISOString(); await put('exercices', e); }
    await put('exercices', { id: Date.now(), date_debut: debut, date_fin: fin, statut: 'ouvert', cloture_at: null });
    notifyChanged();
    syncNow();
    renderExercices();
    await loadLocal();
  });
  const btnClot = $('btn-cloturer-exercice');
  if (btnClot) btnClot.addEventListener('click', async () => {
    const exercices = await getAll('exercices');
    const actif = exercices.find((e) => e.statut === 'ouvert');
    if (!actif) { alert('Aucun exercice ouvert.'); return; }
    if (!confirm(`Clôturer l'exercice du ${actif.date_debut} au ${actif.date_fin} ?`)) return;
    await snapshotSoldes(actif); // v2.95 : fige la balance N avant clôture pour le comparatif N/N-1
    { // v2.96 : fige aussi IS / TVA / CFE-CVAE de l'exercice clôturé
      const tr = traitements();
      await snapshotVue('is', actif, { resultat: tr.cr.resultat, is: impotSocietes(tr.cr.resultat).is, taux_moyen: impotSocietes(tr.cr.resultat).taux_moyen });
      await snapshotVue('tva', actif, tr.tva);
      await snapshotVue('cfe', actif, calculerCfeCvae(state.ecritures, state.comptes, actif, {}));
    }
    actif.statut = 'cloture';
    actif.cloture_at = new Date().toISOString();
    await put('exercices', actif);
    notifyChanged();
    syncNow();
    renderExercices();
    await loadLocal();
  });
  const btnEcarts = $('btn-ecarts-change');
  if (btnEcarts) btnEcarts.addEventListener('click', async () => {
    // EF-41 DEV-5 : écarts de change latents à la clôture (art. 321-5, 476/477),
    // proposés en écritures OD BROUILLON pour validation par l'expert.
    const st = $('ecarts-change-status');
    const exercices = await getAll('exercices');
    const actif = exercices.find((e) => e.statut === 'ouvert') || exercices.slice(-1)[0];
    if (!actif) { if (st) st.textContent = 'Aucun exercice.'; return; }
    try {
      const { ecarts, ecritures } = await calculerEcartsCloture({
        dateCloture: actif.date_fin,
        ecritures: state.ecritures,
        comptes: state.comptes,
        journaux: state.journaux,
      });
      for (const e of ecritures) {
        await put('ecritures', e);
        await enqueueChange({ op: 'insert_ecriture', key: `ins:ecriture:${e.id}`, data: e });
      }
      notifyChanged();
      syncNow();
      await loadLocal();
      renderEcritures();
      if (st) st.textContent = ecarts.length
        ? `${ecarts.length} écart(s) de change généré(s) en brouillon (journal OD, comptes 476/477) — à valider dans la vue Écritures.`
        : 'Aucun écart de change (aucun solde en devise sur 401/411).';
    } catch (err) {
      if (st) st.textContent = `Cours de clôture indisponible (hors ligne ?) : ${err.message}`;
    }
  });
  const btnReouv = $('btn-reouvrir-exercice');
  if (btnReouv) btnReouv.addEventListener('click', async () => {
    const exercices = await getAll('exercices');
    const clot = exercices.find((e) => e.statut === 'cloture');
    if (!clot) { alert('Aucun exercice clôturé à ré-ouvrir.'); return; }
    clot.statut = 'ouvert';
    clot.cloture_at = null;
    await put('exercices', clot);
    notifyChanged();
    syncNow();
    renderExercices();
    await loadLocal();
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

// --- Téléchargements des documents comptables générés localement (EF-13) ---

function setupDownloads() {
  let meta = { siren: '', societe: '' };
  fetch('/api/me/profile').then((r) => r.json()).then((b) => { if (b.ok) meta = b.profile; }).catch(() => {});
  const docs = [
    ['dl-grand-livre', 'grand-livre', (s, c, j, m) => grandLivreXml(s, c, j, m)],
    ['dl-cr', 'compte-resultat', (s, c, j, m) => compteResultatXml(s, c, j, m)],
    ['dl-plaquette', 'plaquette', (s, c, j, m) => plaquetteXml(s, c, j, m)],
    ['dl-annexe', 'annexe', (s, c, j, m) => annexeXml(s, c, m)],
  ];
  for (const [prefix, kind, xmlFn] of docs) {
    const xmlLink = $(`${prefix}-xml`);
    const pdfLink = $(`${prefix}-pdf`);
    if (!xmlLink || !pdfLink) continue;
    const metaEnrichie = async () => {
      const m = { ...meta, exercice: state.exercices[0] || {} };
      const sauv = (await getAll('liasses')).find((l) => l.cerfa === 'annexe');
      m.notes = sauv ? sauv.xml : '';
      return m;
    };
    xmlLink.addEventListener('click', async (ev) => {
      ev.preventDefault();
      const m = await metaEnrichie();
      const xml = xmlFn(state.ecritures, state.comptes, state.journaux, m);
      downloadBlob(`${kind}.xml`, new Blob([xml], { type: 'application/xml' }));
    });
    pdfLink.addEventListener('click', async (ev) => {
      ev.preventDefault();
      const m = await metaEnrichie();
      const lignes = documentTexte(kind, state.ecritures, state.comptes, state.journaux, m);
      downloadBlob(`${kind}.pdf`, new Blob([buildPdf(kind, lignes)], { type: 'application/pdf' }));
    });
  }
  const btnSave = $('btn-annexe-save');
  if (btnSave) {
    btnSave.addEventListener('click', async () => {
      const notes = $('annexe-notes').value;
      const sauv = (await getAll('liasses')).find((l) => l.cerfa === 'annexe');
      if (sauv) {
        await put('liasses', { ...sauv, xml: notes });
      } else {
        await put('liasses', { id: Date.now(), cerfa: 'annexe', xml: notes });
      }
      await enqueueChange({ op: 'save_liasse', key: `liasse:annexe`, data: { cerfa: 'annexe', xml: notes } });
      notifyChanged();
      syncNow();
    });
    getAll('liasses').then((all) => {
      const sauv = all.find((l) => l.cerfa === 'annexe');
      if (sauv && $('annexe-notes')) $('annexe-notes').value = sauv.xml || '';
    }).catch(() => {});
  }
}

// --- Modèles IA : procédure d'installation manuelle (docs/installation-modeles.md) ---

async function renderModeles() {
  // Panneau statique (voir panel-modeles dans index.html) : aucune API client.
}

function setupEcritureSort() {
  document.querySelectorAll('#ecritures-table thead th').forEach((th, i) => {
    const key = SORT_KEYS[i];
    if (!key) return;
    th.dataset.label = th.textContent;
    th.dataset.sort = key;
    th.addEventListener('click', () => {
      const dir = state.sort.key === key && state.sort.dir === 'asc' ? 'desc' : 'asc';
      state.sort = { key, dir };
      state.page = 1;
      renderEcritures();
    });
  });
}

function setupPagination() {
  $('btn-page-prev').addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      renderEcritures();
    }
  });
  $('btn-page-next').addEventListener('click', () => {
    state.page += 1;
    renderEcritures();
  });
}

function setupUndo() {
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z') return;
    const target = ev.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
    if (undoStack.length === 0) return;
    ev.preventDefault();
    undoLast();
  });
}

// ===========================================================================
// EF-50 — Immobilisations
// ===========================================================================

async function renderImmoExercices() {
  const sel = $('immo-exercice');
  const selTab = $('immo-select-tab');
  const exercices = state.exercices || [];
  const options = exercices.map((x) => `<option value="${x.id}">${fmtDate(x.date_debut)} – ${fmtDate(x.date_fin)}</option>`).join('');
  if (sel) sel.innerHTML = `<option value="">Tous</option>${options}`;
  if (selTab) {
    const immos = await listerImmobilisations();
    selTab.innerHTML = immos.length
      ? immos.map((i) => `<option value="${i.id}">${i.designation}</option>`).join('')
      : '<option value="">Aucune immobilisation</option>';
  }
}

async function renderImmos() {
  const tbody = document.querySelector('#immos-table tbody');
  if (!tbody) return;
  const immos = await listerImmobilisations();
  tbody.innerHTML = '';
  for (const immo of immos) {
    const anneeActuelle = new Date().getFullYear();
    const vnc = vncAu(immo, anneeActuelle);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${immo.designation}</td>
      <td>${(IMMO_CATEGORIES.find((c) => c.value === immo.categorie) || {}).label || immo.categorie}</td>
      <td>${fmtDate(immo.date_acquisition)}</td>
      <td>${fmtMontantEur(immo.valeur_origine)}</td>
      <td>${immo.duree_annees} ans</td>
      <td>${(MODES_AMORT.find((m) => m.value === immo.mode) || {}).label || immo.mode}</td>
      <td><span class="badge ${immo.statut === 'active' ? 'badge-online' : 'badge-offline'}">${(IMMO_STATUTS.find((s) => s.value === immo.statut) || {}).label || immo.statut}</span></td>
      <td>${fmtMontantEur(vnc)}</td>
      <td>
        ${immo.statut === 'active' ? `<button type="button" class="btn-ceder" data-id="${immo.id}">Céder</button>` : ''}
        <button type="button" class="btn-del-immo" data-id="${immo.id}">Suppr.</button>
      </td>`;
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('.btn-del-immo').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Supprimer cette immobilisation ?')) return;
    await supprimerImmobilisation(Number(b.dataset.id));
    await renderImmos();
    await renderImmoExercices();
  }));
  tbody.querySelectorAll('.btn-ceder').forEach((b) => b.addEventListener('click', async () => {
    const dateCession = prompt('Date de cession (AAAA-MM-JJ) :', new Date().toISOString().slice(0, 10));
    if (!dateCession) return;
    const prix = prompt('Prix de cession (€) :', '0');
    if (prix === null) return;
    const r = await cederImmobilisation(Number(b.dataset.id), { date_cession: dateCession, prix_cession: Number(prix) });
    if (r.error) { alert(r.error); return; }
    alert(`Cession enregistrée. VNC : ${fmtMontantEur(r.vnc_cession)}, Résultat de cession : ${fmtMontantEur(r.resultat_cession)}`);
    await renderImmos();
  }));
}

function setupImmoForm() {
  const form = $('immo-form');
  if (!form) return;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const errEl = $('immo-form-error');
    errEl.textContent = '';
    const r = await creerImmobilisation({
      designation: $('immo-designation').value,
      categorie: $('immo-categorie').value,
      date_acquisition: $('immo-date').value,
      valeur_origine: Number($('immo-valeur').value),
      duree_annees: parseInt($('immo-duree').value, 10),
      mode: $('immo-mode').value,
      taux_degressif: Number($('immo-taux-deg').value),
      compte_immo: $('immo-compte-immo').value,
      compte_amort: $('immo-compte-amort').value,
      compte_dotation: $('immo-compte-dot').value,
      exercice_id: $('immo-exercice').value ? Number($('immo-exercice').value) : null,
    });
    if (r.error) { errEl.textContent = r.error; return; }
    form.reset();
    $('immo-duree').value = '5';
    await renderImmos();
    await renderImmoExercices();
  });
  const btnTab = $('btn-tab-amort');
  if (btnTab) btnTab.addEventListener('click', async () => {
    const sel = $('immo-select-tab');
    const immo = await getImmobilisation(Number(sel.value));
    const table = $('tab-amort-table');
    const tbody = table.querySelector('tbody');
    if (!immo) { table.hidden = true; return; }
    const tab = tableauAmortissement(immo);
    tbody.innerHTML = tab.map((l) => `<tr><td>${l.annee}</td><td>${fmtMontantEur(l.dotation)}</td><td>${fmtMontantEur(l.cumul)}</td><td>${fmtMontantEur(l.vnc)}</td></tr>`).join('');
    table.hidden = false;
  });
}

// ===========================================================================
// EF-50 — Écritures d'inventaire
// ===========================================================================

async function renderInvExercices() {
  const sel = $('inv-exercice');
  if (!sel) return;
  const exercices = state.exercices || [];
  sel.innerHTML = exercices.map((x) => `<option value="${x.id}">${fmtDate(x.date_debut)} – ${fmtDate(x.date_fin)}</option>`).join('');
  if (exercices.length) {
    const annee = new Date(exercices[0].date_fin).getFullYear();
    $('inv-annee').value = annee;
    $('inv-date-cloture').value = exercices[0].date_fin;
  }
}

async function renderInventaire() {
  const sessions = await listerSessionsInventaire();
  const ul = $('inv-sessions-list');
  if (ul) {
    ul.innerHTML = sessions.length
      ? sessions.map((s) => `<li>${s.annee} — ${s.nb_propositions} proposition(s) — ${s.created_at.slice(0, 19).replace('T', ' ')}</li>`).join('')
      : '<li>Aucune session d\'inventaire</li>';
  }
  const props = await listerPropositionsInventaire();
  const tbody = document.querySelector('#inv-propositions-table tbody');
  if (tbody) {
    tbody.innerHTML = props.length
      ? props.map((p) => `<tr>
          <td>${p.type}</td>
          <td>${p.libelle || ''}</td>
          <td>${p.debit ? `${p.debit.compte} ${fmtMontantEur(p.debit.montant)}` : ''}</td>
          <td>${p.credit ? `${p.credit.compte} ${fmtMontantEur(p.credit.montant)}` : ''}</td>
          <td>${fmtMontantEur(p.montant)}</td>
          <td><span class="badge">${p.statut}</span></td>
        </tr>`).join('')
      : '<tr><td colspan="6">Aucune proposition</td></tr>';
  }
}

function setupInventaire() {
  const btn = $('btn-gen-inventaire');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const exId = $('inv-exercice').value ? Number($('inv-exercice').value) : null;
    const annee = parseInt($('inv-annee').value, 10);
    const dateCloture = $('inv-date-cloture').value;
    const result = $('inv-result');
    result.textContent = 'Génération en cours…';
    const r = await genererEcrituresInventaire(exId, annee, dateCloture, {
      inclureAmortissements: $('inv-amort').checked,
      inclureDepreciationCreances: $('inv-creances').checked,
      tauxDepreciationStock: Number($('inv-taux-stock').value),
    });
    result.textContent = `${r.propositions.length} écriture(s) proposée(s) pour l'exercice ${annee}.`;
    await renderInventaire();
  });
}

// ===========================================================================
// EF-50 — Comptabilité analytique
// ===========================================================================

async function renderSections() {
  const tbody = document.querySelector('#sections-table tbody');
  if (!tbody) return;
  const sections = await listerSections(false);
  tbody.innerHTML = '';
  for (const s of sections) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${s.code}</td>
      <td>${s.libelle}</td>
      <td>${(TYPES_SECTION.find((t) => t.value === s.type) || {}).label || s.type}</td>
      <td><span class="badge ${s.active !== false ? 'badge-online' : 'badge-offline'}">${s.active !== false ? 'Active' : 'Inactive'}</span></td>
      <td>
        ${s.active !== false ? `<button type="button" class="btn-desactiver-section" data-id="${s.id}">Désactiver</button>` : ''}
        <button type="button" class="btn-del-section" data-id="${s.id}">Suppr.</button>
      </td>`;
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('.btn-del-section').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Supprimer cette section et ses répartitions ?')) return;
    await supprimerSection(Number(b.dataset.id));
    await renderSections();
  }));
  tbody.querySelectorAll('.btn-desactiver-section').forEach((b) => b.addEventListener('click', async () => {
    await desactiverSection(Number(b.dataset.id));
    await renderSections();
  }));
}

let repLignesCount = 0;
function addRepLigne(container, sectionId = '', valeur = '') {
  repLignesCount++;
  const div = document.createElement('div');
  div.className = 'form-row rep-ligne';
  div.innerHTML = `
    <select class="rep-section">${'<option value="">-- Section --</option>'}</select>
    <input class="rep-valeur" type="number" step="0.01" min="0" value="${valeur}" style="width:100px" />
    <button type="button" class="btn-del-rep-ligne">✕</button>`;
  container.appendChild(div);
  div.querySelector('.btn-del-rep-ligne').addEventListener('click', () => div.remove());
  return div;
}

async function refreshRepSectionOptions(selectEl) {
  const sections = await listerSections();
  selectEl.innerHTML = '<option value="">-- Section --</option>' + sections.map((s) => `<option value="${s.id}">${s.code} — ${s.libelle}</option>`).join('');
}

function setupAnalytique() {
  // Barème kilométrique & forfaits des notes de frais salariés (configurable expert/comptable aussi)
  const fc = $('forfaits-config');
  if (fc) mountForfaitsConfig(fc)();
  const form = $('section-form');
  if (form) form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await creerSection({
      code: $('sec-code').value,
      libelle: $('sec-libelle').value,
      type: $('sec-type').value,
    });
    if (r.error) { alert(r.error); return; }
    form.reset();
    await renderSections();
  });

  const btnBalance = $('btn-balance-analytique');
  if (btnBalance) btnBalance.addEventListener('click', async () => {
    const table = $('balance-analytique-table');
    const tbody = table.querySelector('tbody');
    const data = await balanceAnalytique();
    tbody.innerHTML = data.map((d) => `<tr>
      <td>${d.section.code}</td><td>${d.section.libelle}</td>
      <td>${fmtMontantEur(d.total_debit)}</td><td>${fmtMontantEur(d.total_credit)}</td>
      <td>${fmtMontantEur(d.solde)}</td><td>${d.nb_ecritures}</td>
    </tr>`).join('');
    table.hidden = false;
  });

  const btnCR = $('btn-cr-analytique');
  if (btnCR) btnCR.addEventListener('click', async () => {
    const table = $('cr-analytique-table');
    const tbody = table.querySelector('tbody');
    const data = await compteResultatAnalytique();
    tbody.innerHTML = data.map((d) => `<tr>
      <td>${d.section.code}</td><td>${d.section.libelle}</td>
      <td>${fmtMontantEur(d.produits)}</td><td>${fmtMontantEur(d.charges)}</td>
      <td>${fmtMontantEur(d.resultat)}</td>
    </tr>`).join('');
    table.hidden = false;
  });

  const btnCharger = $('btn-charger-reps');
  if (btnCharger) btnCharger.addEventListener('click', async () => {
    const ecritureId = Number($('rep-ecriture').value);
    if (!ecritureId) return;
    const container = $('rep-lignes');
    container.innerHTML = '';
    repLignesCount = 0;
    const reps = await repartitionsDeEcriture(ecritureId);
    if (!reps.length) {
      const div = addRepLigne(container);
      await refreshRepSectionOptions(div.querySelector('.rep-section'));
    } else {
      for (const r of reps) {
        const div = addRepLigne(container, r.section_id, r.mode === 'pourcentage' ? r.pourcentage : r.montant);
        await refreshRepSectionOptions(div.querySelector('.rep-section'));
        div.querySelector('.rep-section').value = r.section_id;
      }
    }
    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.textContent = '+ Ajouter une ligne';
    btnAdd.id = 'btn-add-rep-ligne';
    container.appendChild(btnAdd);
    btnAdd.addEventListener('click', async () => {
      const div = addRepLigne(container);
      await refreshRepSectionOptions(div.querySelector('.rep-section'));
    }, { once: true });
  });

  const btnSave = $('btn-save-reps');
  if (btnSave) btnSave.addEventListener('click', async () => {
    const errEl = $('rep-error');
    errEl.textContent = '';
    const ecritureId = Number($('rep-ecriture').value);
    if (!ecritureId) { errEl.textContent = 'ID écriture requis'; return; }
    const mode = $('rep-mode').value;
    const repartitions = [];
    document.querySelectorAll('#rep-lignes .rep-ligne').forEach((div) => {
      const sectionId = Number(div.querySelector('.rep-section').value);
      const valeur = Number(div.querySelector('.rep-valeur').value);
      if (!sectionId || !isFinite(valeur)) return;
      if (mode === 'pourcentage') repartitions.push({ section_id: sectionId, pourcentage: valeur });
      else repartitions.push({ section_id: sectionId, montant: valeur });
    });
    if (!repartitions.length) { errEl.textContent = 'Au moins une répartition requise'; return; }
    const r = await repartirEcriture(ecritureId, repartitions, mode);
    if (r.error) { errEl.textContent = r.error; return; }
    errEl.textContent = '';
    alert(`${r.repartitions.length} répartition(s) enregistrée(s).`);
  });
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
    ['tab-clients', 'panel-clients'],
    ['tab-users', 'panel-users'],
    ['tab-modeles', 'panel-modeles'],
    ['tab-immobilisations', 'panel-immobilisations'],
    ['tab-inventaire', 'panel-inventaire'],
    ['tab-analytique', 'panel-analytique'],
    ['tab-propositions', 'panel-propositions'],
    ['tab-notefrais-salarie', 'panel-notefrais-salarie'],
    ...CLIENT_VIEWS.map((v) => [v.tab, v.panel]),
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
      if (panelId === 'panel-immobilisations') { renderImmos(); renderImmoExercices(); }
      if (panelId === 'panel-inventaire') { renderInventaire(); renderInvExercices(); }
      if (panelId === 'panel-analytique') { renderSections(); }
      if (panelId === 'panel-propositions') { renderPropositions(); }
      const clientView = CLIENT_VIEWS.find((v) => v.panel === panelId);
      if (clientView) clientView.render();
    });
  }
  const visibleTabs = () => tabs.map(([t]) => $(t)).filter((b) => b && !b.hidden);
  const nav = document.querySelector('.tabs[role="tablist"]');
  if (nav) {
    nav.addEventListener('keydown', (ev) => {
      const visible = visibleTabs();
      const idx = visible.indexOf(document.activeElement);
      if (idx === -1) return;
      let next = null;
      if (ev.key === 'ArrowRight') next = visible[(idx + 1) % visible.length];
      else if (ev.key === 'ArrowLeft') next = visible[(idx - 1 + visible.length) % visible.length];
      else if (ev.key === 'Home') next = visible[0];
      else if (ev.key === 'End') next = visible[visible.length - 1];
      if (next) {
        ev.preventDefault();
        next.focus();
        next.click();
      }
    });
  }
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    const m = /^Digit([1-9])$/.exec(ev.code);
    if (!m) return;
    const target = ev.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
    const visible = visibleTabs();
    const n = Number(m[1]);
    if (n <= visible.length) {
      ev.preventDefault();
      visible[n - 1].click();
    }
  });
}

function setupTabDropdown() {
  const btn = $('tab-plus');
  const menu = document.querySelector('.tab-dropdown-menu');
  if (!btn || !menu) return;
  const close = () => {
    menu.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    menu.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
  };
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (menu.classList.contains('open')) close(); else open();
  });
  document.addEventListener('click', (ev) => {
    if (menu.classList.contains('open') && !menu.contains(ev.target) && ev.target !== btn) close();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && menu.classList.contains('open')) { close(); btn.focus(); }
  });
  menu.querySelectorAll('.tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', close);
  });
}

function setupKeyboardShortcuts() {
  document.addEventListener('keydown', (ev) => {
    const inField = ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'SELECT' || ev.target.isContentEditable);
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && inField) {
      ev.preventDefault();
      const form = ev.target.closest('form');
      if (form) form.requestSubmit();
      return;
    }
    if (ev.key === 'Escape' && inField && ev.target.closest('#ecriture-form')) {
      const f = $('ecriture-form');
      if (f) {
        $('f-journal').value = '';
        $('f-compte').value = '';
        $('f-libelle').value = '';
        $('f-debit').value = '0';
        $('f-credit').value = '0';
        $('form-error').textContent = '';
        $('f-date').focus();
      }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'l' && !$('panel-traitement').hidden && !$('sub-banque').hidden) {
      ev.preventDefault();
      const btn = $('btn-rapprocher');
      if (btn) btn.click();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'd' && !$('panel-ecritures').hidden && inField) {
      ev.preventDefault();
      const last = state.ecritures[state.ecritures.length - 1];
      if (last) {
        $('f-date').value = last.date;
        $('f-journal').value = state.journaux.find((j) => j.id === last.journal_id)?.code || '';
        $('f-compte').value = state.comptes.find((c) => c.id === last.compte_id)?.numero || '';
        $('f-libelle').value = last.libelle;
        $('f-debit').value = String(last.debit || 0);
        $('f-credit').value = String(last.credit || 0);
        $('f-etat').value = last.etat || 'brouillon';
        $('f-libelle').focus();
        $('f-libelle').select();
      }
      return;
    }
  });
}

function applyRoleVisibility() {
  const isAdmin = state.role === 'administrateur';
  const isExpert = state.role === 'expert-comptable';
  $('tab-users').hidden = !isAdmin;
  $('tab-clients').hidden = !(isAdmin || isExpert);
  // EF-51 (MVP client) : le rôle « client » ne voit que les vues client.
  applyClientRoleVisibility(state.role);
  // Rôle « salarié » : une seule vue visible — ses notes de frais.
  applySalarieRoleVisibility(state.role);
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

// Données de démonstration (?demo=1 depuis la galerie des vues) : un échantillon
// d'écritures équilibrées, des tiers, du catalogue et une immobilisation pour
// illustrer toutes les vues sans saisir quoi que ce soit.
async function seedDemoData() {
  const year = new Date().getFullYear();
  await putMany('comptes', [
    { numero: '411', libelle: 'Clients' },
    { numero: '401', libelle: 'Fournisseurs' },
    { numero: '445', libelle: 'TVA' },
    { numero: '623', libelle: 'Publicité' },
    { numero: '706', libelle: 'Prestations de services' },
  ]);
  const journaux = await getAll('journaux');
  const comptes = await getAll('comptes');
  const exercices = await getAll('exercices');
  const j = (code) => journaux.find((x) => x.code === code)?.id;
  const c = (num) => comptes.find((x) => x.numero === num)?.id;
  const ex = exercices[0]?.id ?? null;
  const ecritures = [
    { date: `${year}-01-15`, journal_id: j('ACH'), compte_id: c('601'), libelle: 'Achat marchandises — Fournisseur Démo', debit: 1200, credit: 0, etat: 'valide', exercice_id: ex, groupe_id: 'demo-ach-1' },
    { date: `${year}-01-15`, journal_id: j('ACH'), compte_id: c('401'), libelle: 'Achat marchandises — Fournisseur Démo', debit: 0, credit: 1200, etat: 'valide', exercice_id: ex, groupe_id: 'demo-ach-1' },
    { date: `${year}-02-03`, journal_id: j('VTE'), compte_id: c('706'), libelle: 'Prestation conseil — Client Démo', debit: 2400, credit: 0, etat: 'valide', exercice_id: ex, groupe_id: 'demo-vte-1' },
    { date: `${year}-02-03`, journal_id: j('VTE'), compte_id: c('445'), libelle: 'TVA collectée — Client Démo', debit: 0, credit: 480, etat: 'valide', exercice_id: ex, groupe_id: 'demo-vte-1' },
    { date: `${year}-02-03`, journal_id: j('VTE'), compte_id: c('411'), libelle: 'Prestation conseil — Client Démo', debit: 0, credit: 2880, etat: 'valide', exercice_id: ex, groupe_id: 'demo-vte-1' },
    { date: `${year}-02-10`, journal_id: j('ACH'), compte_id: c('623'), libelle: 'Campagne publicitaire janvier', debit: 350, credit: 0, etat: 'brouillon', exercice_id: ex, groupe_id: 'demo-ach-2' },
    { date: `${year}-02-10`, journal_id: j('ACH'), compte_id: c('401'), libelle: 'Campagne publicitaire janvier', debit: 0, credit: 350, etat: 'brouillon', exercice_id: ex, groupe_id: 'demo-ach-2' },
    { date: `${year}-02-28`, journal_id: j('BQ'), compte_id: c('512'), libelle: 'Virement Client Démo — facture F-2026-001', debit: 2880, credit: 0, etat: 'valide', exercice_id: ex, groupe_id: 'demo-bq-1' },
    { date: `${year}-02-28`, journal_id: j('BQ'), compte_id: c('411'), libelle: 'Virement Client Démo — facture F-2026-001', debit: 0, credit: 2880, etat: 'valide', exercice_id: ex, groupe_id: 'demo-bq-1' },
    { date: `${year}-03-05`, journal_id: j('BQ'), compte_id: c('512'), libelle: 'Prélèvement charges sociales', debit: 0, credit: 1450, etat: 'valide', exercice_id: ex, groupe_id: 'demo-bq-2' },
    { date: `${year}-03-05`, journal_id: j('ACH'), compte_id: c('601'), libelle: 'Prélèvement charges sociales', debit: 1450, credit: 0, etat: 'valide', exercice_id: ex, groupe_id: 'demo-bq-2' },
  ];
  await putMany('ecritures', ecritures);
  await putMany('tiers', [
    { id: crypto.randomUUID(), type: 'client', nom: 'Client Démo SARL', nom_norm: 'client demo sarl', siret: '12345678900012', compte_aux: '41100001', archive: false, created_at: new Date().toISOString(), email: 'contact@client-demo.fr', adresse: '12 rue des Lilas', cp: '75011', ville: 'Paris', pays: 'France', iban: 'FR7630006000011234567890189', delai_paiement_jours: 30 },
    { id: crypto.randomUUID(), type: 'fournisseur', nom: 'Fournisseur Démo SAS', nom_norm: 'fournisseur demo sas', siret: '98765432100021', compte_aux: '40100001', archive: false, created_at: new Date().toISOString(), email: 'compta@fournisseur-demo.fr', adresse: '3 avenue de la Gare', cp: '69003', ville: 'Lyon', pays: 'France', delai_paiement_jours: 45 },
  ]);
  await putMany('catalogue', [
    { nom: 'Prestation de conseil', description: 'Journée de conseil comptable', type: 'service', prix_ht: 800, prix_achat: null, tva_taux: 20, unite: 'jour', devise: 'EUR', compte_id: c('706'), stock_qty: null, stock_alerte: null, archive: false, created_at: new Date().toISOString() },
    { nom: 'Licence logicielle', description: 'Abonnement mensuel', type: 'marchandise', prix_ht: 150, prix_achat: 90, tva_taux: 20, unite: 'mois', devise: 'EUR', compte_id: c('601'), stock_qty: 25, stock_alerte: 5, archive: false, created_at: new Date().toISOString() },
  ]);
  await putMany('messages', [
    { id: crypto.randomUUID(), client_id: 'default', from_role: 'expert', from_user_id: null, body: 'Bonjour, vos écritures de janvier et février sont validées — pensez à la déclaration de TVA de mars.', doc_id: null, ts: new Date().toISOString(), lu: false },
    { id: crypto.randomUUID(), client_id: 'default', from_role: 'client', from_user_id: null, body: 'Merci ! La facture F-2026-001 est réglée par virement.', doc_id: null, ts: new Date().toISOString(), lu: true },
  ]);
  await putMany('immobilisations', [
    { id: crypto.randomUUID(), designation: 'Ordinateur portable', categorie: 'corporelle', date_acquisition: `${year}-01-10`, valeur_origine: 1500, duree_annees: 3, mode: 'lineaire', taux_degressif: null, compte_immo: '2183', compte_amort: '28183', compte_dotation: '68183', exercice_id: ex, statut: 'active', date_cession: null, prix_cession: null, created_at: new Date().toISOString() },
  ]);
}

// Deep-linking : #panel-<id> ouvre l'onglet correspondant, #sub-<id> ouvre le
// sous-onglet du panneau Traitement (liens de la galerie des vues).
function applyLocationHash() {
  const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (!hash) return;
  if (hash.startsWith('sub-')) {
    const sub = CSS.escape(hash.slice(4));
    const tab = $('tab-traitement');
    if (tab && !tab.hidden) {
      tab.click();
      const btn = document.querySelector(`.sub-tab[data-sub="${sub}"]`);
      if (btn) btn.click();
    }
    return;
  }
  if (hash.startsWith('panel-')) {
    const name = CSS.escape(hash.slice(6));
    const tab = document.querySelector(`.tab[aria-controls="panel-${name}"]`);
    if (tab && !tab.hidden) tab.click();
  }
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

  await ensureUnlocked();
  const loaded = await loadWhenUnlocked();
  if (!loaded && isUnlocked()) {
    const existing = await getAll('journaux');
    if (existing.length === 0) {
      await seedDefaults();
      // ?demo=1 (galerie des vues) : données bidon pour illustrer les écrans.
      if (new URLSearchParams(location.search).get('demo') === '1') await seedDemoData();
    }
    await loadLocal();
  }
  autoSelectExercice($('f-date').value);

  setupTabs();
  setupTabDropdown();
  setupKeyboardShortcuts();
  setupClientViews(state.role);
  setupSalarieViews();
  // EF-51 : le rôle « client » atterrit sur son dashboard, pas sur les écritures.
  if (state.role === 'client' && $('tab-dashboard')) $('tab-dashboard').click();
  // le rôle « salarié » atterrit sur ses notes de frais.
  if (state.role === 'salarie' && $('tab-notefrais-salarie')) $('tab-notefrais-salarie').click();
  setupTraitementSubTabs();
  applyLocationHash();
  window.addEventListener('hashchange', applyLocationHash);
  setupImportsUI();
  setupSelectsAutocomplete();
  await handleConnecteurCallback();
  setupSuperPDP();
  setupPowens();
  setupFactureX();
  setupNoteFrais();
  setupEcritureSort();
  setupPagination();
  setupUndo();
  setupEcritureForm();
  setupCompteForm();
  setupExerciceForm();
  setupUserForm();
  setupAdminCerts();
  setupClientSelector();
  setupClientForm();
  setupSyncServers();
  setupPdfToXmlForm();
  setupDownloads();
  setupLiasseForm();
  setupCa3();
  setupCfe();
  setupPaie();
  setupRecouvrement();
  setupRapprochement();
  setupExercices();
  setupImmoForm();
  setupInventaire();
  setupAnalytique();
  setConnStatus(navigator.onLine);
  setMergeFn(doPullMerge); // EF-47
  onMergeState(refreshSyncAheadBadge);
  refreshSyncAheadBadge();
  // Maj dynamique : contrôle à l'arrivée en ligne et toutes les 60 s.
  checkAppVersion();
  window.addEventListener('online', checkAppVersion);
  setInterval(checkAppVersion, 60000);
  const btnUpd = $('btn-update-reload');
  if (btnUpd) btnUpd.addEventListener('click', () => {
    // Navigateur : recharger la page. App Electron : recharger via le pont local.
    const local = window.flowLocal;
    if (local && typeof local.reloadApp === 'function') local.reloadApp();
    else window.location.reload();
  });
  setupAutoSync((online, extra) => {
    setConnStatus(online, extra);
    if (extra && extra.data) {
      replaceAll('ecritures', extra.data.ecritures).then(loadLocal);
    }
    refreshChangesCount();
  }, (hash) => {
    // EF-47 : un commit SSE = le serveur a de l'avance. On NE fusionne PAS tout de suite :
    // on met le badge à jour et on attend que l'opérateur « donne la main »
    // (validation, changement de vue, ou 3 s d'inactivité — voir yieldNow ci-dessous).
    setServerAhead(true);
    refreshSyncAheadBadge();
  });
  // EF-47 : fusion automatique à l'authentification (après chargement initial).
  requestMerge('auth');

  // EF-47 : « donner la main » = validation d'un formulaire, clic sur un onglet, ou
  // inactivité de 3 s. Tant que l'opérateur saisit (formulaire dirty / cellule en édition),
  // busyCount > 0 et la fusion reste en attente.
  let idleTimer = null;
  const yieldNow = () => { if (mergeState().serverAhead) requestMerge('yield'); };
  const resetIdle = () => {
    clearTimeout(idleTimer);
    // le timer se réarme même après exécution : un commit SSE arrivé pendant que
    // l'opérateur est inactif doit pouvoir fusionner 3 s plus tard
    idleTimer = setTimeout(() => { yieldNow(); resetIdle(); }, 3000);
  };
  for (const ev of ['input', 'keydown', 'click']) window.addEventListener(ev, resetIdle, { passive: true });
  resetIdle();
  document.querySelectorAll('.tabs .tab').forEach((t) => t.addEventListener('click', yieldNow));
  document.querySelectorAll('form').forEach((f) => f.addEventListener('submit', () => setTimeout(yieldNow, 0)));

  // EF-2 : une modification dans une autre fenêtre/onglet re-rend l'interface ici.
  onRemoteChange(() => loadLocal());

  // EF-47 : un formulaire rempli mais non soumis = travail en cours — la fusion auto
  // ne doit pas re-rendre l'interface pendant la saisie manuelle.
  const dirtyForms = new Set();
  for (const fid of ['ecriture-form', 'compte-form', 'exercice-form']) {
    const f = $(fid);
    if (!f) continue;
    const mark = () => { if (!dirtyForms.has(fid)) { dirtyForms.add(fid); beginWork(); } };
    f.addEventListener('input', mark);
    f.addEventListener('change', mark);
    f.addEventListener('submit', () => { if (dirtyForms.delete(fid)) endWork(); });
  }
  // NB : le submit d'un formulaire est aussi un « donner la main » (voir yieldNow sur 'submit' ci-dessus).

  $('btn-export-csv').addEventListener('click', exportEcrituresCsv);

  $('fec-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = $('fec-file').files[0];
    if (!file) return;
    await withBusy('btn-fec-import', 'Import en cours…', () => importFec(file));
    $('fec-file').value = '';
  });

  $('btn-sync').addEventListener('click', () => withBusy('btn-sync', 'Synchronisation…', async () => {
    const r = await syncNow();
    if (r.ok && r.data) {
      await replaceAll('comptes', r.data.comptes);
      await replaceAll('journaux', r.data.journaux);
      await replaceAll('exercices', r.data.exercices || []);
      await replaceAll('ecritures', r.data.ecritures);
      await loadLocal();
    }
    await refreshChangesCount();
    await requestMerge('manuel'); // EF-47 : le bouton pousse PUIS fusionne si le serveur est en avance
  }));

  $('btn-logout').addEventListener('click', async () => {
    await fetch('/logout', { method: 'POST' });
    window.location.href = '/login';
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/static/sw.js');
  }
}

init();
