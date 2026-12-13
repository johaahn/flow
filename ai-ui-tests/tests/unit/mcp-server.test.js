// EF-23 / EF-24 : tests du serveur MCP HTTP local de l'app Electron.
// V-MCP-1 (tools/list couvre les fonctions), V-MCP-2 (schéma JSON + erreur structurée),
// V-MCP-3 (contrôle d'accès par rôle), V-MCP-4 (idempotence via clé), V-MCP-5 (rapport),
// V-ARC-2 (boucle locale uniquement).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createMcpServer, createMcpHandler, MCP_HOST } from '../../../electron/mcp-server.js';
import { createMemoryStore } from '../../../electron/store.js';
import { renderTemplate } from '../../../electron/ui-server.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

let store;
let mcp;
let port;

async function rpc(method, params = {}, id = 1) {
  const res = await fetch(`http://${MCP_HOST}:${port}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return res.json();
}

async function callTool(name, args, id = 2) {
  const res = await rpc('tools/call', { name, arguments: args }, id);
  if (res.error) return { rpcError: res.error };
  return { ...JSON.parse(res.result.content[0].text), isError: res.result.isError || false };
}

beforeAll(async () => {
  store = createMemoryStore();
  mcp = createMcpServer({ store, host: MCP_HOST, port: 0 });
  port = await mcp.listen();
});

afterAll(async () => {
  await mcp.close();
});

describe('V-MCP-1 : tools/list couvre les fonctions de l\'application', () => {
  it('initialize annonce les capacités tools', async () => {
    const res = await rpc('initialize');
    expect(res.result.serverInfo.name).toBe('flow-local');
    expect(res.result.capabilities.tools).toBeDefined();
  });

  it('la liste couvre écritures, comptes, exercices, utilisateurs, clients, vérification, sync', async () => {
    const res = await rpc('tools/list');
    const names = res.result.tools.map((t) => t.name);
    for (const attendu of [
      'list_ecritures', 'insert_ecriture', 'update_ecriture', 'delete_ecriture',
      'list_comptes', 'insert_compte', 'list_exercices', 'list_users', 'list_clients',
      'verifier_coherence', 'sync_status',
    ]) {
      expect(names).toContain(attendu);
    }
    for (const t of res.result.tools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.required).toContain('role');
    }
  });
});

describe('V-MCP-2 : schéma JSON d\'entrée et erreur structurée', () => {
  it('outil inconnu -> erreur JSON-RPC', async () => {
    const res = await rpc('tools/call', { name: 'inconnu', arguments: { role: 'comptable' } });
    expect(res.error.code).toBe(-32602);
  });

  it('argument obligatoire manquant -> isError avec message', async () => {
    const out = await callTool('insert_ecriture', { role: 'comptable' });
    expect(out.isError).toBe(true);
    expect(out.error).toContain('ecriture');
  });

  it('type invalide -> rejeté', async () => {
    const out = await callTool('delete_ecriture', { role: 'comptable', id: 'abc' });
    expect(out.isError).toBe(true);
    expect(out.error).toContain('nombre');
  });
});

describe('V-MCP-3 : contrôle d\'accès par rôle', () => {
  it('list_users refusé pour un comptable', async () => {
    const out = await callTool('list_users', { role: 'comptable' });
    expect(out.isError).toBe(true);
    expect(out.error).toContain('non autorisé');
  });

  it('list_users autorisé pour un administrateur', async () => {
    const out = await callTool('list_users', { role: 'administrateur' });
    expect(out.ok).toBe(true);
  });

  it('insert_compte refusé pour un comptable, autorisé pour expert-comptable', async () => {
    const refuse = await callTool('insert_compte', { role: 'comptable', numero: '607', libelle: 'Achats' });
    expect(refuse.isError).toBe(true);
    const ok = await callTool('insert_compte', { role: 'expert-comptable', numero: '607', libelle: 'Achats' });
    expect(ok.ok).toBe(true);
    expect(ok.comptes.some((c) => c.numero === '607')).toBe(true);
  });
});

describe('V-MCP-4 : pipeline identique à l\'IHM (idempotence + journal hashé)', () => {
  it('double appel avec la même clé -> une seule écriture, sync_log chaîné', async () => {
    const ecriture = { date: '2026-03-15', journal_id: 1, compte_id: 1, libelle: 'Facture F1', debit: 100, credit: 0, etat: 'brouillon' };
    const a = await callTool('insert_ecriture', { role: 'comptable', key: 'w1', ecriture });
    const b = await callTool('insert_ecriture', { role: 'comptable', key: 'w1', ecriture });
    expect(a.ok).toBe(true);
    expect(b.skipped).toBe(1);
    expect(store.list('ecritures')).toHaveLength(1);
    const log = store.state.sync_log;
    expect(log).toHaveLength(1);
    expect(log[0].hash).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('V-MCP-5 : outil de vérification de cohérence', () => {
  it('remonte les anomalies (écriture hors exercice, pièce sans hash)', async () => {
    store.applyBlocks([{ op: 'insert_ecriture', data: { id: 50, date: '2027-01-01', journal_id: 1, compte_id: 1, libelle: 'hors exercice', debit: 1, credit: 0, exercice_id: 1 } }]);
    store.applyBlocks([{ op: 'insert_ecriture', data: { id: 51, date: '2026-03-15', journal_id: 1, compte_id: 1, libelle: 'pièce sans hash', debit: 1, credit: 0, piece_ref: 'f.pdf' } }]);
    store.state.exercices.push({ id: 1, date_debut: '2026-01-01', date_fin: '2026-12-31' });
    const out = await callTool('verifier_coherence', { role: 'comptable' });
    expect(out.ok).toBe(true);
    expect(out.anomalies.some((a) => a.includes('hors bornes'))).toBe(true);
    expect(out.anomalies.some((a) => a.includes('sans hash'))).toBe(true);
  });
});

describe('V-ARC-2 : boucle locale uniquement', () => {
  it('le handler est interne au serveur ; le port est écouté sur 127.0.0.1', async () => {
    expect(MCP_HOST).toBe('127.0.0.1');
    const res = await fetch(`http://${MCP_HOST}:${port}/`, { method: 'GET' });
    expect(res.status).toBe(405);
  });
});

describe('UI Electron : rendu des templates existants', () => {
  it('index.html rendu sans Jinja (url_for remplacé, user injecté)', () => {
    const html = renderTemplate(path.join(root, 'app/templates/index.html'), { user: 'test@example.com' });
    expect(html).not.toContain('{{');
    expect(html).toContain('/static/js/main.js');
    expect(html).toContain('test@example.com');
  });

  it('V-ARC-6 : le rendu Electron a les mêmes id interactifs que le template source', () => {
    const src = readFileSync(path.join(root, 'app/templates/index.html'), 'utf8');
    const html = renderTemplate(path.join(root, 'app/templates/index.html'), { user: 'u' });
    const ids = (text) => [...text.matchAll(/<(?:button|input|select|a)\b[^>]*id="([^"]+)"/g)].map((m) => m[1]).sort();
    expect(ids(html)).toEqual(ids(src));
  });
});

describe('V-ARC-7 : mode debug du Python embarqué dans Electron (FLOW_DEBUG)', () => {
  it('electron/main.js contient le branchement FLOW_DEBUG et le spawn journalisé du sous-processus Python', () => {
    const mainJs = readFileSync(path.join(root, 'electron/main.js'), 'utf8');
    expect(mainJs).toContain("process.env.FLOW_DEBUG === '1'");
    expect(mainJs).toContain('FLOW_LOG');
    expect(mainJs).toContain('startPythonBackend');
    expect(mainJs).toContain("spawn(");
    expect(mainJs).toContain('debugLog');
  });
});
