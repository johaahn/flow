// Store local de l'app Electron (EF-24, zéro connaissance).
// - Sans mot de passe : fichier JSON en clair (compat / tests).
// - Avec mot de passe : le fichier est un blob AES-256-GCM (PBKDF2, même format
//   que le client web) — chiffré au repos, la clé ne quitte jamais le process.
// L'interface reste identique (blocs + sync_log hashés, clés d'idempotence).

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { deriveKeyNode, encryptJsonNode, decryptJsonNode, newSaltB64 } from './crypto-node.js';

export function sha1(text) {
  return createHash('sha1').update(text).digest('hex');
}

const EMPTY = () => ({
  schema_version: 7,
  journaux: [],
  comptes: [],
  exercices: [],
  ecritures: [],
  apprentissage: [], // {id, label_norm, compte_id, tiers_id, nb, updated_at}
  sync_log: [], // {id, ts, op, ecriture_id, data, hash}
  applied_keys: [], // clés d'idempotence déjà appliquées (persistantes, V-MCP-4)
  sync_servers: [], // serveurs de synchro configurés (multi-serveurs) :
  // {id, name, url, username, password} — le mot de passe n'est jamais stocké
  // en clair hors du store chiffré au repos (chiffrement AES-GCM si mot de passe).
  vaultHashes: {}, // hash du vault connu PAR serveur de synchro {serverId: hash}
  // Tables métier client (rôles client / expert-comptable / comptable) :
  // le blob du vault embarque tout l'état, ces tables y sont donc synchronisées.
  tiers: [],
  documents: [],
  produits: [],
  messages: [],
  notes_frais: [],
  sessions_import: [],
  releves_mensuels: [],
  releve_lignes: [],
  connecteurs: [],
  actions_proposees: [],
  cycles: [],
  feuilles_revision: [],
  fiches_lcb: [],
  declarations_lcb: [],
  immobilisations: [],
  sessions_inventaire: [],
  ecritures_inventaire: [],
  sections_analytiques: [],
  repartitions_analytiques: [],
  liasses: [],
  liasse_saisies: [],
  ca3_declarations: [],
  fec_imports: [],
  change_blocks: [],
  conflits: [],
  users: [],
  clients: [],
  modeles: [],
  theme_doc: [],
});

export function createStore(filePath, { password = null } = {}) {
  let state = EMPTY();
  let salt = null;
  let key = null;
  if (password) key = deriveKeyNode(password, salt ?? newSaltB64());

  function load() {
    if (!filePath || !existsSync(filePath)) return;
    const raw = readFileSync(filePath, 'utf8');
    if (password) {
      const envelope = JSON.parse(raw);
      if (envelope.v !== 1 || !envelope.blob) throw new Error('Store chiffré illisible (mauvais mot de passe ?)');
      salt = envelope.salt;
      key = deriveKeyNode(password, salt);
      state = { ...EMPTY(), ...decryptJsonNode(key, envelope.blob) };
    } else {
      state = { ...EMPTY(), ...JSON.parse(raw) };
    }
  }

  function persist() {
    if (!filePath) return;
    mkdirSync(dirname(filePath), { recursive: true });
    if (password) {
      if (!salt) salt = newSaltB64();
      key = deriveKeyNode(password, salt);
      writeFileSync(filePath, JSON.stringify({ v: 1, salt, blob: encryptJsonNode(key, state) }));
    } else {
      writeFileSync(filePath, JSON.stringify(state, null, 2));
    }
  }

  load();

  function headHash() {
    return state.sync_log.length ? state.sync_log[state.sync_log.length - 1].hash : '';
  }

  function logAction(op, ecritureId, data, ts) {
    const prev = headHash();
    const hash = sha1(`${prev}|${ts}|${op}|${JSON.stringify(data)}`);
    state.sync_log.push({
      id: state.sync_log.length + 1,
      ts,
      op,
      ecriture_id: ecritureId ?? null,
      data: JSON.stringify(data),
      hash,
    });
    return hash;
  }

  // --- Blocs de changement (mêmes règles que le serveur Flask, EF-18) ---
  function applyBlocks(blocks) {
    const seenKeys = new Set(state.applied_keys);
    let applied = 0;
    let skipped = 0;
    const errors = [];
    for (const block of blocks) {
      const { op, data = {}, key } = block;
      const ts = block.ts || new Date().toISOString();
      if (key != null) {
        if (seenKeys.has(key)) { skipped += 1; continue; }
        seenKeys.add(key);
      }
      try {
        if (op === 'insert_ecriture') {
          const e = { id: data.id ?? state.ecritures.length + 1, ...data, ts };
          state.ecritures.push(e);
          logAction(op, e.id, e, ts);
        } else if (op === 'update_ecriture') {
          const cur = state.ecritures.find((e) => e.id === data.id);
          if (!cur) { errors.push(`update_ecriture: id ${data.id} introuvable`); continue; }
          if ((data.ts || '') >= (cur.ts || '')) Object.assign(cur, data, { ts });
          logAction(op, data.id, data, ts);
        } else if (op === 'delete_ecriture') {
          state.ecritures = state.ecritures.filter((e) => e.id !== data.id);
          logAction(op, data.id, data, ts);
        } else if (op === 'insert_compte') {
          if (!state.comptes.some((c) => c.numero === data.numero)) {
            state.comptes.push({ id: data.id ?? state.comptes.length + 1, ...data });
          }
        } else if (op === 'insert_journal') {
          if (!state.journaux.some((j) => j.code === data.code)) {
            state.journaux.push({ id: data.id ?? state.journaux.length + 1, ...data });
          }
        } else if (op === 'put') {
          // Upsert générique dans une table nommée (MCP CRUD) : id auto si absent.
          const t = block.store;
          if (!Array.isArray(state[t])) state[t] = [];
          const arr = state[t];
          if (data.id != null) {
            const i = arr.findIndex((x) => x.id === data.id);
            if (i >= 0) arr[i] = { ...arr[i], ...data, ts };
            else arr.push({ ...data, ts });
          } else {
            const id = arr.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
            arr.push({ ...data, id, ts });
          }
          logAction(op, data.id ?? null, { store: t, data }, ts);
        } else if (op === 'remove') {
          // Suppression générique dans une table nommée (MCP CRUD).
          const t = block.store;
          if (Array.isArray(state[t])) {
            state[t] = state[t].filter((x) => x.id !== data.id);
          }
          logAction(op, data.id ?? null, { store: t, id: data.id }, ts);
        } else {
          errors.push(`op inconnu: ${op}`);
          continue;
        }
        applied += 1;
        if (key != null) state.applied_keys.push(key);
      } catch (err) {
        errors.push(String(err));
      }
    }
    persist();
    return { applied, skipped, errors, head: headHash() };
  }

  function pullActions(since = '') {
    const idx = since ? state.sync_log.findIndex((a) => a.hash === since) : -1;
    const actions = state.sync_log.slice(idx + 1).map((a) => ({ ...a }));
    return { actions, head: headHash() };
  }

  function replaceState(newState) {
    state = { ...EMPTY(), ...newState };
    persist();
  }

  // --- Serveurs de synchro configurés (multi-serveurs) ---
  function listSyncServers() {
    return (state.sync_servers || []).map((s) => ({ ...s }));
  }

  function saveSyncServer(server) {
    const servers = state.sync_servers || (state.sync_servers = []);
    const clean = {
      id: String(server.id || `srv-${Date.now().toString(36)}-${servers.length + 1}`),
      name: String(server.name || server.url || ''),
      url: String(server.url || '').replace(/\/+$/, ''),
      username: String(server.username || ''),
      password: String(server.password || ''),
    };
    if (!clean.url) return null;
    const idx = servers.findIndex((s) => s.id === clean.id);
    if (idx >= 0) servers[idx] = clean;
    else servers.push(clean);
    persist();
    return { ...clean };
  }

  function removeSyncServer(id) {
    const servers = state.sync_servers || [];
    state.sync_servers = servers.filter((s) => s.id !== String(id));
    persist();
    return { ok: true };
  }

  return {
    applyBlocks,
    pullActions,
    headHash,
    replaceState,
    listSyncServers,
    saveSyncServer,
    removeSyncServer,
    vaultHash: null,
    get state() { return state; },
    list: (table) => [...(state[table] || [])],
    dump: () => JSON.parse(JSON.stringify(state)),
  };
}

export function createMemoryStore() {
  return createStore(null);
}
