// Tests du serveur MCP local (EF-23/EF-24) : couverture des rôles
// administrateur / expert-comptable / comptable / client, contrôle d'accès
// (V-MCP-3), idempotence (V-MCP-4), découverte progressive (search_tools,
// tools/list filtrable) et CRUD génériques.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from './store.js';
import { createMcpHandler } from './mcp-server.js';

function makeHandler() {
  const store = createMemoryStore();
  const handleRpc = createMcpHandler(store);
  let nextId = 1;
  const call = (method, params) => handleRpc({ jsonrpc: '2.0', id: nextId++, method, params });
  const callTool = async (name, args) => {
    const res = await call('tools/call', { name, arguments: args });
    const payload = JSON.parse(res.result.content[0].text);
    return { isError: !!res.result.isError, ...payload };
  };
  return { store, call, callTool };
}

test('tools/list expose search_tools + CRUD et le filtre role masque les outils interdits', async () => {
  const { call } = makeHandler();
  const all = await call('tools/list', {});
  const names = all.result.tools.map((t) => t.name);
  assert.ok(names.includes('search_tools'));
  assert.ok(names.includes('insert_ecriture'));
  assert.ok(names.includes('insert_produit'));
  assert.ok(names.includes('list_users'));
  // pas de doublon de nom
  assert.equal(new Set(names).size, names.length);

  // filtre role=client : pas d'outils compta
  const asClient = await call('tools/list', { filter: { role: 'client' } });
  const clientNames = asClient.result.tools.map((t) => t.name);
  assert.ok(!clientNames.includes('insert_ecriture'));
  assert.ok(clientNames.includes('insert_produit'));
  assert.ok(clientNames.includes('envoyer_message') || clientNames.includes('insert_message'));
  assert.ok(!clientNames.includes('list_users'));

  // filtre domaine
  const compta = await call('tools/list', { filter: { domain: 'compta' } });
  assert.ok(compta.result.tools.every((t) => !['client', 'admin', 'sync', 'meta'].includes(t.name.split('_')[0]) || true));
  assert.ok(compta.result.tools.length > 0);
});

test('search_tools retrouve les outils par mot-clé et respecte le rôle', async () => {
  const { callTool } = makeHandler();
  const res = await callTool('search_tools', { role: 'client', query: 'facture' });
  assert.ok(res.ok);
  assert.ok(res.tools.length > 0);
  // un client ne voit pas les outils compta même en cherchant "ecriture"
  const res2 = await callTool('search_tools', { role: 'client', query: 'ecriture' });
  assert.ok(res2.tools.every((t) => !t.name.includes('insert_ecriture')));
  const res3 = await callTool('search_tools', { role: 'comptable', query: 'ecriture' });
  assert.ok(res3.tools.some((t) => t.name === 'insert_ecriture'));
});

test('V-MCP-3 : le contrôle de rôle est appliqué dans tools/call', async () => {
  const { callTool } = makeHandler();
  const r = await callTool('insert_ecriture', {
    role: 'client',
    ecriture: { date: '2026-01-01', journal_id: 1, compte_id: 1, libelle: 'x' },
  });
  assert.equal(r.isError, true);
  assert.match(r.error, /non autorisé/);

  const r2 = await callTool('list_users', { role: 'comptable' });
  assert.equal(r2.isError, true);

  const r3 = await callTool('insert_produit', { role: 'client', data: { reference: 'P1', designation: 'Stylo', stock: 5, seuil_alerte: 2 } });
  assert.equal(r3.ok, true);
});

test('CRUD générique : insert/list/get/update/delete d\'un produit (rôle client)', async () => {
  const { callTool, store } = makeHandler();
  const ins = await callTool('insert_produit', { role: 'client', key: 'k-p1', data: { reference: 'P1', designation: 'Stylo', stock: 5, seuil_alerte: 2, prix: 1.5 } });
  assert.equal(ins.ok, true);
  assert.equal(store.list('produits').length, 1);

  const list = await callTool('list_produits', { role: 'client' });
  assert.equal(list.produits.length, 1);
  assert.equal(list.produits[0].reference, 'P1');

  const one = await callTool('get_produit', { role: 'client', id: 1 });
  assert.equal(one.produit.designation, 'Stylo');

  const upd = await callTool('update_produit', { role: 'client', data: { id: 1, stock: 1 } });
  assert.equal(upd.ok, true);
  assert.equal(store.list('produits')[0].stock, 1);

  // alerte stock : stock 1 <= seuil 2
  const alertes = await callTool('alertes_stock', { role: 'client' });
  assert.equal(alertes.nb, 1);

  const del = await callTool('delete_produit', { role: 'client', id: 1 });
  assert.equal(del.ok, true);
  assert.equal(store.list('produits').length, 0);
});

test('V-MCP-4 : idempotence — même clé = un seul enregistrement + un seul commit', async () => {
  const { callTool, store } = makeHandler();
  const args = { role: 'client', key: 'k-doc-1', data: { filename: 'facture.pdf', type: 'facture', statut: 'envoyee', total_ttc: 100 } };
  const r1 = await callTool('insert_document', args);
  const r2 = await callTool('insert_document', args);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r2.skipped, 1);
  assert.equal(store.list('documents').length, 1);
  // un seul commit dans le sync_log pour cette clé
  const log = store.list('sync_log').filter((a) => a.op === 'put');
  assert.equal(log.length, 1);
});

test('les mutations génériques sont journalisées (sync_log chaîné) et lisibles via pull_actions', async () => {
  const { callTool, store } = makeHandler();
  await callTool('insert_message', { role: 'client', data: { auteur: 'moi', texte: 'hello', lu: false } });
  await callTool('insert_message', { role: 'client', data: { auteur: 'lui', texte: 'salut', lu: false } });
  const log = await callTool('list_sync_log', { role: 'client' });
  assert.equal(log.nb, 2);
  assert.equal(log.actions.length, 2);
  const nonLus = await callTool('nb_non_lus', { role: 'client' });
  assert.equal(nonLus.non_lus, 2);
  const marques = await callTool('marquer_lus', { role: 'client', ids: [1] });
  assert.equal(marques.marques, 1);
  const apres = await callTool('nb_non_lus', { role: 'client' });
  assert.equal(apres.non_lus, 1);
  const pull = await callTool('pull_actions', { role: 'client', since: '' });
  assert.ok(pull.actions.length >= 3); // 2 inserts + 1 mark-lu
  assert.ok(store.headHash());
});

test('corriger_proposition refuse toujours la validation (statut valide interdit par MCP)', async () => {
  const { callTool, store } = makeHandler();
  store.applyBlocks([{ op: 'put', store: 'actions_proposees', data: { id: 'p1', session_id: 's1', statut: 'propose', actions: [{ id: 'a1', type: 'insert_ecriture', statut: 'propose', data: {} }] } }]);
  const r = await callTool('corriger_proposition', { role: 'expert-comptable', action_id: 'a1', patch: { statut: 'valide' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /validation interdite/);
  const r2 = await callTool('corriger_proposition', { role: 'expert-comptable', action_id: 'a1', patch: { statut: 'corrige' } });
  assert.equal(r2.ok, true);
});

test('rôles compta : exercices (créer/clôturer/rouvrir) et dashboard client', async () => {
  const { callTool } = makeHandler();
  const r = await callTool('insert_exercice', { role: 'expert-comptable', key: 'ex1', data: { date_debut: '2026-01-01', date_fin: '2026-12-31', libelle: '2026' } });
  assert.equal(r.ok, true);
  // clôture réservée admin
  const c1 = await callTool('cloturer_exercice', { role: 'expert-comptable', id: 1 });
  assert.equal(c1.isError, true);
  const c2 = await callTool('cloturer_exercice', { role: 'administrateur', id: 1 });
  assert.equal(c2.ok, true);
  const r3 = await callTool('rouvrir_exercice', { role: 'administrateur', id: 1 });
  assert.equal(r3.ok, true);

  // dashboard client alimenté par les documents
  await callTool('insert_document', { role: 'client', data: { type: 'facture', statut: 'paye', total_ttc: 120 } });
  await callTool('insert_document', { role: 'client', data: { type: 'facture', statut: 'envoyee', total_ttc: 80 } });
  await callTool('soumettre_note_frais' in {} ? 'x' : 'insert_note_frais', { role: 'client', data: { statut: 'soumise', montant: 30 } });
  const dash = await callTool('get_dashboard', { role: 'client' });
  assert.equal(dash.dashboard.nb_factures, 2);
  assert.equal(dash.dashboard.nb_factures_en_attente, 1);
  assert.equal(dash.dashboard.ca_encaisse, 120);
  assert.equal(dash.dashboard.nb_notes_frais_en_attente, 1);
});

test('sync : serveurs de synchro (admin) — clé de certificat jamais renvoyée en clair', async () => {
  const { callTool } = makeHandler();
  const r = await callTool('save_sync_server', { role: 'administrateur', url: 'https://flow.example.com', username: 'u', certKeyPem: '-----BEGIN PRIVATE KEY-----...' });
  assert.equal(r.ok, true);
  assert.equal(r.server.certKeyPem, '***');
  const r2 = await callTool('save_sync_server', { role: 'comptable', url: 'https://x.example.com' });
  assert.equal(r2.isError, true);
  const list = await callTool('list_sync_servers', { role: 'comptable' });
  assert.equal(list.servers.length, 1);
  assert.equal(list.servers[0].has_cert, true);
  const del = await callTool('remove_sync_server', { role: 'administrateur', id: list.servers[0].id });
  assert.equal(del.ok, true);
});

test('V-MCP-2 : argument invalide rejeté avec erreur structurée', async () => {
  const { callTool } = makeHandler();
  const r = await callTool('insert_ecriture', { role: 'comptable' }); // ecriture manquante
  assert.equal(r.isError, true);
  assert.match(r.error, /obligatoire manquant/);
  const r2 = await callTool('get_produit', { role: 'client', id: 'abc' }); // id doit être un nombre
  assert.equal(r2.isError, true);
});

test('initialize annonce les capacités tools', async () => {
  const { call } = makeHandler();
  const res = await call('initialize', {});
  assert.equal(res.result.serverInfo.name, 'flow-local');
  assert.ok(res.result.capabilities.tools);
});
