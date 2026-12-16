// Tests node --test : matching libellé -> compte + chaîne LLM externe mockée de bout
// en bout (chaîne tool-calling -> MCP local -> store -> réponse finale JSON).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { proposerCompte, labelTokens, similariteTokens } from './label-match.js';
import { createMemoryStore } from './store.js';
import { createMcpHandler } from './mcp-server.js';
import { createMockLlm, createPropositionChain, mcpCaller } from './llm-chain.js';

const APPRENTISSAGE = [
  { id: 1, label_norm: 'amazon fr', compte_id: 10, tiers_id: null, nb: 4, updated_at: '2026-01-01' },
  { id: 2, label_norm: 'fournisseur edf', compte_id: 20, tiers_id: 5, nb: 2, updated_at: '2026-01-02' },
];
const COMPTES = [
  { id: 10, numero: '6037', libelle: 'Achats stockés' },
  { id: 20, numero: '606', libelle: 'Fournitures non stockées' },
];

function storeAvecApprentissage() {
  const store = createMemoryStore();
  store.replaceState({ apprentissage: APPRENTISSAGE, comptes: COMPTES });
  return store;
}

test('labelTokens retire chiffres, ponctuation et stop-words', () => {
  assert.deepEqual(labelTokens('PAIEMENT CARTE 12/03 AMAZON.FR'), ['amazon']);
  assert.deepEqual(labelTokens('FACTURE AMAZON 123'), ['facture', 'amazon']);
});

test('similariteTokens : identical = 1, disjoint = 0', () => {
  assert.equal(similariteTokens(['edf', 'fournisseur'], ['fournisseur', 'edf']), 1);
  assert.equal(similariteTokens(['amazon'], ['librairie']), 0);
});

test('proposerCompte exact puis flou puis aucun', () => {
  assert.equal(proposerCompte(APPRENTISSAGE, 'AMAZON FR').match, 'exact');
  const flou = proposerCompte(APPRENTISSAGE, 'FACTURE AMAZON 99');
  assert.equal(flou.match, 'flou');
  assert.equal(flou.compte_id, 10);
  assert.equal(proposerCompte(APPRENTISSAGE, 'librairie la procures').compte_id, null);
});

test('outil MCP proposer_compte via handleRpc', async () => {
  const handleRpc = createMcpHandler(storeAvecApprentissage());
  const resp = await handleRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'proposer_compte', arguments: { role: 'comptable', label: 'EDF FOURNISSEUR' } },
  });
  assert.equal(resp.error, undefined);
  const payload = JSON.parse(resp.result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.compte_id, 20);
  assert.equal(payload.match, 'flou');
  assert.equal(payload.compte.numero, '606');
  assert.equal(payload.tiers_id, 5);
});

test('outil MCP proposer_compte refuse un rôle non autorisé', async () => {
  const handleRpc = createMcpHandler(storeAvecApprentissage());
  const resp = await handleRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'proposer_compte', arguments: { role: 'visiteur', label: 'amazon' } },
  });
  assert.equal(resp.result.isError, true);
});

test('chaîne LLM mockée de bout en bout : tools/list -> proposer_compte -> JSON final', async () => {
  const store = storeAvecApprentissage();
  const handleRpc = createMcpHandler(store);
  const chain = createPropositionChain({ llm: createMockLlm(), callMcp: mcpCaller(handleRpc) });
  const res = await chain.run({ libelle: 'PAIEMENT CARTE 12/03 AMAZON.FR', montant: -42.9, date: '2026-03-15' });
  assert.equal(res.ok, true);
  assert.equal(res.compte_id, 10);
  assert.ok(res.confiance > 0);
  assert.equal(res.etapes, 2); // 1 tool_call + 1 réponse finale
  assert.match(res.raisonnement, /mock/);
});

test('chaîne LLM mockée : aucun apprentissage -> compte_id null', async () => {
  const handleRpc = createMcpHandler(createMemoryStore());
  const chain = createPropositionChain({ llm: createMockLlm(), callMcp: mcpCaller(handleRpc) });
  const res = await chain.run({ libelle: 'INCONNU XYZ' });
  assert.equal(res.ok, true);
  assert.equal(res.compte_id, null);
  assert.equal(res.confiance, 0);
});
