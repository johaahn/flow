// Base de données locale (IndexedDB) : persiste entre les redémarrages du PC.
// Structure miroir de la base serveur : comptes, journaux, ecritures, change_blocks.

import { sha1Hex } from './crypto-client.js';

const DB_NAME = 'flow-local';
const DB_VERSION = 13; // v12 : store sync_log (journal des actions chaîné par hash, vue Historique) ; v13 : stores sessions_nf + pieces_nf (notes de frais « session » du salarié, justificatifs conservés)

// EF-46 : le handle IndexedDB est ouvert une seule fois et mis en cache —
// ouvrir la connexion à chaque put()/getAll() bloquait le thread principal
// lors des grosses insertions (import FEC).
let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('theme_doc')) db.createObjectStore('theme_doc', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('logos')) db.createObjectStore('logos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('comptes')) db.createObjectStore('comptes', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('journaux')) db.createObjectStore('journaux', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('ecritures')) db.createObjectStore('ecritures', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('exercices')) db.createObjectStore('exercices', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('change_blocks')) db.createObjectStore('change_blocks', { keyPath: 'id', autoIncrement: true });
      // v12 : journal des actions (commits) chaîné par hash — même format que le store Electron
      if (!db.objectStoreNames.contains('sync_log')) db.createObjectStore('sync_log', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('fec_imports')) db.createObjectStore('fec_imports', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('releve_lignes')) db.createObjectStore('releve_lignes', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('liasses')) db.createObjectStore('liasses', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('liasse_saisies')) db.createObjectStore('liasse_saisies', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('liasse_snapshots')) db.createObjectStore('liasse_snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('vue_snapshots')) db.createObjectStore('vue_snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('ca3_declarations')) db.createObjectStore('ca3_declarations', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('apprentissage')) db.createObjectStore('apprentissage', { keyPath: 'id', autoIncrement: true });
      // EF-32/EF-33 (schéma local v10) : tiers, sessions d'import, relevés mensuels
      if (!db.objectStoreNames.contains('tiers')) db.createObjectStore('tiers', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('sessions_import')) db.createObjectStore('sessions_import', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('releves_mensuels')) db.createObjectStore('releves_mensuels', { keyPath: 'id', autoIncrement: true });
      // EF-34 : credentials des connecteurs externes (SuperPDP), locaux uniquement
      if (!db.objectStoreNames.contains('connecteurs')) db.createObjectStore('connecteurs', { keyPath: 'id', autoIncrement: true });
      // EF-45 (schéma local v11) : espace expert-comptable — EEC-4..9 implémentées
      if (!db.objectStoreNames.contains('cycles')) db.createObjectStore('cycles', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('feuilles_revision')) db.createObjectStore('feuilles_revision', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('fiches_lcb')) db.createObjectStore('fiches_lcb', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('declarations_lcb')) db.createObjectStore('declarations_lcb', { keyPath: 'id', autoIncrement: true });
      // EF-50 (schéma local v12) : immobilisations, écritures d'inventaire, analytique
      if (!db.objectStoreNames.contains('immobilisations')) db.createObjectStore('immobilisations', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('sessions_inventaire')) db.createObjectStore('sessions_inventaire', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('ecritures_inventaire')) db.createObjectStore('ecritures_inventaire', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('sections_analytiques')) db.createObjectStore('sections_analytiques', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('repartitions_analytiques')) db.createObjectStore('repartitions_analytiques', { keyPath: 'id', autoIncrement: true });
      // MVP rôle client (EF-51..EF-63, schéma local v13) : documents commerciaux
      // (devis/factures — distinct du store 'documents' des pièces jointes EF-20),
      // catalogue produits/services, notes de frais photo, messagerie, banque Powens.
      if (!db.objectStoreNames.contains('doc_commerciaux')) db.createObjectStore('doc_commerciaux', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('catalogue')) db.createObjectStore('catalogue', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('notesfrais')) db.createObjectStore('notesfrais', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('messages')) db.createObjectStore('messages', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('banque_powens')) db.createObjectStore('banque_powens', { keyPath: 'id', autoIncrement: true });
      // EF-53 (schéma local v11) : propositions d'actions (insert_tiers/update_tiers/insert_compte/insert_ecriture)
      if (!db.objectStoreNames.contains('actions_proposees')) db.createObjectStore('actions_proposees', { keyPath: 'id', autoIncrement: true });
      // Notes de frais « session » du salarié (schéma local v12) : une session regroupe
      // des lignes (justificatif scanné OU forfait km/panier repas) avec montant HT/TTC
      // éditable, indication et compte analytique ; la pièce justificative (PDF/PNG/JPEG)
      // est conservée dans pieces_nf tant que la note de frais existe.
      if (!db.objectStoreNames.contains('sessions_nf')) db.createObjectStore('sessions_nf', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('pieces_nf')) db.createObjectStore('pieces_nf', { keyPath: 'id', autoIncrement: true });
      // Barème kilométrique et forfaits (panier repas...) configurables par le client ou l'expert.
      if (!db.objectStoreNames.contains('config_nf')) db.createObjectStore('config_nf', { keyPath: 'id' });
    };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

// EF-46 : une seule transaction pour insérer un lot (import FEC par batchs).
export async function putMany(store, items) {
  if (!items.length) return;
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => { for (const it of items) s.put(it); });
}

// EF-46 : rend la main au navigateur entre deux batchs d'une tâche longue.
export function yieldUi() {
  return new Promise((r) => setTimeout(r, 0));
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) {
  const db = await openDb();
  const t = db.transaction(store, 'readonly');
  return reqToPromise(t.objectStore(store).getAll());
}

const STORES = ['comptes', 'journaux', 'ecritures', 'exercices', 'fec_imports', 'releve_lignes', 'liasses', 'documents', 'apprentissage', 'tiers', 'sessions_import', 'releves_mensuels', 'connecteurs', 'cycles', 'feuilles_revision', 'fiches_lcb', 'declarations_lcb', 'immobilisations', 'sessions_inventaire', 'ecritures_inventaire', 'sections_analytiques', 'repartitions_analytiques', 'doc_commerciaux', 'catalogue', 'notesfrais', 'messages', 'banque_powens', 'theme_doc', 'logos', 'actions_proposees', 'sync_log'];

async function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

// Les contenus binaires (PDF des documents) sont sérialisés en base64 pour le blob JSON.
async function serialize(store, rows) {
  if (store !== 'documents') return rows;
  return Promise.all(rows.map(async (d) => ({
    ...d,
    contenu: d.contenu ? { __b64: await bufToB64(d.contenu) } : null,
  })));
}

function deserialize(store, rows) {
  if (store !== 'documents') return rows;
  return rows.map((d) => ({
    ...d,
    contenu: d.contenu && d.contenu.__b64 ? b64ToBuf(d.contenu.__b64) : null,
  }));
}

export async function dumpAll() {
  const out = {};
  for (const s of STORES) out[s] = await serialize(s, await getAll(s));
  return out;
}

export async function loadAll(dump) {
  for (const s of STORES) {
    await replaceAll(s, deserialize(s, dump[s] || []));
  }
}

export async function put(store, value) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.put(value));
}

export async function del(store, id) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.delete(id));
}

export async function clearStore(store) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.clear());
}

export async function replaceAll(store, items) {
  await clearStore(store);
  for (const item of items) await put(store, item);
}

// --- Blocs de changement (file d'attente hors ligne) ---

// Hash chaîné d'une action (style git) : hash = SHA1(prev|ts|op|data), même format
// que le sync_log du store Electron — testable isolément (fonction pure).
export function chainActionHash(prevHash, ts, op, data) {
  return `${prevHash || ''}|${ts || ''}|${op || ''}|${JSON.stringify(data ?? {})}`;
}

// EF-3 : anti-duplication multi-fenêtres. Un bloc portant une clé d'idempotence
// déjà présente en file n'est pas remis en file (IndexedDB étant partagé entre
// fenêtres, la vérification est fiable même avec plusieurs onglets ouverts).
// Chaque bloc accepté est aussi journalisé dans sync_log (commit chaîné par hash).
export async function enqueueChange(block) {
  const db = await openDb();
  if (block.key) {
    const existing = await getAll('change_blocks');
    const found = existing.find((c) => c.key === block.key);
    if (found) return found.id;
  }
  const ts = block.ts || new Date().toISOString();
  const id = await tx(db, 'change_blocks', 'readwrite', (s) => s.add({
    ...block,
    ts,
    client: block.client ?? logClient ?? null,
    created_at: new Date().toISOString(),
  }));
  await logAction(block.op, block.data, ts, block.client ?? logClient ?? null);
  return id;
}

// Journal des actions (commits) : chaque action appliquée localement y est ajoutée,
// chaînée par hash SHA-1. Persiste après synchro (contrairement à change_blocks).
// Chaque entrée porte le `client` concerné (null = donnée indépendante des clients,
// ex. la liste des clients) : un « git » principal (client=null) + un « git » par client.
let logClient = null;
export function setLogClient(c) { logClient = c || null; }

export async function logAction(op, data, ts, client) {
  const db = await openDb();
  const log = await getAll('sync_log');
  const prev = log.length ? log[log.length - 1].hash : '';
  const hash = await sha1Hex(chainActionHash(prev, ts, op, data));
  await tx(db, 'sync_log', 'readwrite', (s) => s.add({
    op, data, ts, hash, client: client ?? logClient ?? null, created_at: new Date().toISOString(),
  }));
  return hash;
}

// Filtre pur (testable) : client === undefined -> tout ; null -> journal principal
// (données indépendantes des clients) ; chaîne -> ce client uniquement.
export function filterLogByClient(actions, client) {
  if (client === undefined) return actions;
  return actions.filter((a) => (a.client ?? null) === (client ?? null));
}

// Lecture du journal : toutes les actions, ou seulement celles postérieures à
// `since` (hash connu) ; `client` filtre par client (voir filterLogByClient).
export async function getSyncLog(since = '', client = undefined) {
  const log = await getAll('sync_log');
  const idx = since ? log.findIndex((a) => a.hash === since) : -1;
  const actions = filterLogByClient(log.slice(idx + 1), client);
  return { actions, head: log.length ? log[log.length - 1].hash : '' };
}

export async function getChanges() {
  return getAll('change_blocks');
}

export async function clearChanges() {
  return clearStore('change_blocks');
}

export async function removeChange(id) {
  return del('change_blocks', id);
}

// --- EF-10 : version de schéma de la copie locale (miroir du PRAGMA user_version) ---

const SCHEMA_KEY = 'flow-schema-version';

export function getSchemaVersion() {
  const v = Number(localStorage.getItem(SCHEMA_KEY));
  return Number.isFinite(v) && v >= 1 ? v : 1;
}

export function setSchemaVersion(v) {
  localStorage.setItem(SCHEMA_KEY, String(v));
}

// Applique localement les migrations publiées par le serveur (GET /api/schema).
// Règles identiques au serveur : etat -> 'brouillon', exercice_id -> null.
export async function applySchemaMigrations(fromVersion, migrations) {
  let target = fromVersion;
  for (const m of migrations) {
    if (m.version <= fromVersion) continue;
    target = Math.max(target, m.version);
    if (m.version === 2) {
      const ecritures = await getAll('ecritures');
      for (const e of ecritures) {
        let changed = false;
        if (e.etat === undefined) { e.etat = 'brouillon'; changed = true; }
        if (e.exercice_id === undefined) { e.exercice_id = null; changed = true; }
        if (changed) await put('ecritures', e);
      }
    }
    // EF-32/EF-33 (schéma local v10) : nouveaux champs côté client, valeurs par défaut.
    if (m.version === 10) {
      const ecritures = await getAll('ecritures');
      for (const e of ecritures) {
        if (e.tiers_id === undefined) { e.tiers_id = null; await put('ecritures', e); }
      }
      const lignes = await getAll('releve_lignes');
      for (const l of lignes) {
        let changed = false;
        if (l.session_id === undefined) { l.session_id = null; changed = true; }
        if (l.type_document === undefined) { l.type_document = ''; changed = true; }
        if (l.tiers_id === undefined) { l.tiers_id = null; changed = true; }
        if (l.donnees_json === undefined) { l.donnees_json = null; changed = true; }
        if (changed) await put('releve_lignes', l);
      }
      const apprentissages = await getAll('apprentissage');
      for (const a of apprentissages) {
        if (a.tiers_id === undefined) { a.tiers_id = null; await put('apprentissage', a); }
      }
    }
    // EF-45 (schéma local v11) : stores de l'espace expert-comptable — créés vides,
    // aucune donnée existante à migrer.
    if (m.version === 11) {
      for (const s of ['cycles', 'feuilles_revision', 'fiches_lcb', 'declarations_lcb']) {
        const rows = await getAll(s);
        for (const r of rows) {
          if (r.created_at === undefined) { r.created_at = null; await put(s, r); }
        }
      }
    }
  }
  setSchemaVersion(target);
  return target;
}
