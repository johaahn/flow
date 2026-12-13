// Store local de l'app Electron (EF-24).
// Fichier JSON persistant par défaut (zéro dépendance native) ; l'interface
// est identique à celle attendue par le protocole de sync (blocs + sync_log
// avec hash SHA-1 chaînés, en clair côté client).

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function sha1(text) {
  return createHash('sha1').update(text).digest('hex');
}

const EMPTY = () => ({
  schema_version: 7,
  journaux: [],
  comptes: [],
  exercices: [],
  ecritures: [],
  sync_log: [], // {id, ts, op, ecriture_id, data, hash}
  applied_keys: [], // clés d'idempotence déjà appliquées (persistantes, V-MCP-4)
});

export function createStore(filePath) {
  let state = EMPTY();
  if (filePath && existsSync(filePath)) {
    state = { ...EMPTY(), ...JSON.parse(readFileSync(filePath, 'utf8')) };
  }

  function persist() {
    if (!filePath) return;
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(state, null, 2));
  }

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

  return {
    applyBlocks,
    pullActions,
    headHash,
    get state() { return state; },
    list: (table) => [...state[table]],
    dump: () => JSON.parse(JSON.stringify(state)),
  };
}

export function createMemoryStore() {
  return createStore(null);
}
