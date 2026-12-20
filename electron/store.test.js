// Tests du journal d'actions (sync_log) du store Electron : commits chaînés par
// hash (style git) exposés à la vue Historique via pullActions(since).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from './store.js';

test('chaque action est chaînée par hash et pullActions(since) ne renvoie que la suite', () => {
  const store = createMemoryStore();
  const r1 = store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'A', debit: 10, credit: 0 } }]);
  const r2 = store.applyBlocks([{ op: 'update_ecriture', key: 'k2', data: { id: 1, libelle: 'B' } }]);
  assert.equal(r1.applied, 1);
  assert.equal(r2.applied, 1);
  assert.notEqual(r1.head, r2.head); // chaîne : chaque commit a un hash différent

  const all = store.pullActions('');
  assert.equal(all.actions.length, 2);
  assert.equal(all.head, r2.head);
  assert.equal(all.actions[0].hash, r1.head);

  const suite = store.pullActions(r1.head);
  assert.equal(suite.actions.length, 1);
  assert.equal(suite.actions[0].op, 'update_ecriture');
});

test('les clés d\'idempotence rejouées sont sautées (pas de doublon de commit)', () => {
  const store = createMemoryStore();
  store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'A', debit: 1, credit: 0 } }]);
  const again = store.applyBlocks([{ op: 'insert_ecriture', key: 'k1', data: { id: 1, libelle: 'A', debit: 1, credit: 0 } }]);
  assert.equal(again.applied, 0);
  assert.equal(again.skipped, 1);
  assert.equal(store.pullActions('').actions.length, 1);
});
