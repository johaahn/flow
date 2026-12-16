// Serveur MCP de l'app locale (EF-23 + EF-24) : HTTP JSON-RPC 2.0 sur 127.0.0.1 UNIQUEMENT.
// Le LLM externe (via connecteur custom type Vibe) pilote l'application locale.

import { createServer } from 'node:http';
import { proposerCompte } from './label-match.js';

export const MCP_HOST = '127.0.0.1';

const ROLE_ADMIN = 'administrateur';
const ROLE_EXPERT = 'expert-comptable';
const ROLE_COMPTABLE = 'comptable';

function jsonrpc(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function jsonrpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
function toolResult(id, payload, isError = false) {
  return jsonrpc(id, {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError,
  });
}

// Définition des outils : chaque outil déclare son schéma d'entrée, sa sortie,
// et les rôles autorisés (V-MCP-3 : mêmes contrôles d'accès que l'IHM).
function buildTools(store) {
  const tools = [
    {
      name: 'list_ecritures',
      description: 'Liste les écritures comptables de la base locale (saisir/vérifier/traiter).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, journal: { type: 'string' }, compte: { type: 'string' } },
        required: ['role'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ role, journal, compte }) => {
        let rows = store.list('ecritures');
        if (journal) rows = rows.filter((e) => String(e.journal_id) === String(journal));
        if (compte) rows = rows.filter((e) => String(e.compte_id) === String(compte));
        return { ok: true, ecritures: rows };
      },
    },
    {
      name: 'insert_ecriture',
      description: 'Insère une écriture (idempotente via la clé key — V-MCP-4).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' },
          key: { type: 'string' },
          ecriture: {
            type: 'object',
            properties: {
              date: { type: 'string' }, journal_id: { type: 'number' }, compte_id: { type: 'number' },
              libelle: { type: 'string' }, debit: { type: 'number' }, credit: { type: 'number' },
              etat: { type: 'string', enum: ['brouillon', 'valide', 'erreur', 'doublon', 'duplicata'] },
            },
            required: ['date', 'journal_id', 'compte_id', 'libelle'],
          },
        },
        required: ['role', 'ecriture'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ role, key, ecriture }) => {
        const res = store.applyBlocks([
          { op: 'insert_ecriture', data: { id: ecriture.id ?? Date.now(), ...ecriture }, key, ts: new Date().toISOString() },
        ]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'update_ecriture',
      description: 'Modifie une écriture existante (LWW par ts).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' },
          key: { type: 'string' },
          ecriture: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
        },
        required: ['role', 'ecriture'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ role, key, ecriture }) => {
        const res = store.applyBlocks([
          { op: 'update_ecriture', data: { ...ecriture, ts: new Date().toISOString() }, key, ts: new Date().toISOString() },
        ]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'delete_ecriture',
      description: 'Supprime une écriture (double suppression = no-op).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, key: { type: 'string' }, id: { type: 'number' } },
        required: ['role', 'id'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ role, key, id }) => {
        const res = store.applyBlocks([{ op: 'delete_ecriture', data: { id }, key, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'list_comptes',
      description: 'Liste les comptes du plan comptable.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: () => ({ ok: true, comptes: store.list('comptes') }),
    },
    {
      name: 'proposer_compte',
      description: 'Propose un compte (et un tiers) pour un libellé de ligne bancaire/facture, '
        + 'd\'après l\'apprentissage des validations passées (match exact puis flou par tokens).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' },
          label: { type: 'string' },
          montant: { type: 'number' },
        },
        required: ['role', 'label'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ label }) => {
        const proposition = proposerCompte(store.list('apprentissage') || [], String(label || ''));
        const compte = proposition.compte_id != null
          ? (store.list('comptes') || []).find((c) => c.id === proposition.compte_id)
          : null;
        return {
          ok: true,
          ...proposition,
          compte: compte ? { id: compte.id, numero: compte.numero, libelle: compte.libelle } : null,
        };
      },
    },
    {
      name: 'insert_compte',
      description: 'Crée un compte (numéro unique, doublon ignoré).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, numero: { type: 'string' }, libelle: { type: 'string' } },
        required: ['role', 'numero', 'libelle'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT],
      run: ({ role, numero, libelle }) => {
        store.applyBlocks([{ op: 'insert_compte', data: { numero, libelle } }]);
        return { ok: true, comptes: store.list('comptes') };
      },
    },
    {
      name: 'list_exercices',
      description: 'Liste les exercices (date de début/fin).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: () => ({ ok: true, exercices: store.list('exercices') }),
    },
    {
      name: 'list_users',
      description: 'Liste les utilisateurs (réservé administrateur).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN],
      run: () => ({ ok: true, users: [] }),
    },
    {
      name: 'list_clients',
      description: 'Liste les clients (informations légales + base de données) — expert-comptable/admin.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT],
      run: () => ({ ok: true, clients: [] }),
    },
    {
      name: 'verifier_coherence',
      description: 'Vérifie la cohérence de la base locale et renvoie un rapport structuré (V-MCP-5).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: () => {
        const anomalies = [];
        const exercices = store.list('exercices');
        for (const e of store.list('ecritures')) {
          const ex = exercices.find((x) => x.id === e.exercice_id);
          if (ex && (e.date < ex.date_debut || e.date > ex.date_fin)) {
            anomalies.push(`ecriture ${e.id} hors bornes de l'exercice ${ex.id}`);
          }
          if (!e.piece_hash && e.piece_ref) {
            anomalies.push(`ecriture ${e.id} : pièce ${e.piece_ref} sans hash`);
          }
          if (Math.abs((e.debit || 0) - (e.credit || 0)) < 0 && (e.debit || 0) > 0 && (e.credit || 0) > 0) {
            anomalies.push(`ecriture ${e.id} : débit et crédit tous deux renseignés`);
          }
        }
        return { ok: true, nb_ecritures: store.list('ecritures').length, anomalies };
      },
    },
    {
      name: 'sync_status',
      description: 'État de la synchro locale : head courant (hash chaîné) et nombre d\'actions journalisées.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: () => ({ ok: true, head: store.headHash(), nb_actions: store.state.sync_log.length }),
    },
  ];
  return tools;
}

function validateArgs(schema, args) {
  if (typeof args !== 'object' || args === null) return 'arguments doit être un objet';
  for (const req of schema.required || []) {
    if (!(req in args)) return `argument obligatoire manquant : ${req}`;
  }
  for (const [name, spec] of Object.entries(schema.properties || {})) {
    if (name in args && spec.type === 'number' && typeof args[name] !== 'number') {
      return `argument ${name} doit être un nombre`;
    }
    if (name in args && spec.type === 'string' && typeof args[name] !== 'string') {
      return `argument ${name} doit être une chaîne`;
    }
    if (name in args && spec.enum && !spec.enum.includes(args[name])) {
      return `argument ${name} invalide (attendu : ${spec.enum.join('/')})`;
    }
  }
  return null;
}

export function createMcpHandler(store) {
  const tools = buildTools(store);

  return async function handleRpc(body) {
    const { id, method, params = {} } = body;
    if (method === 'initialize') {
      return jsonrpc(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'flow-local', version: '0.1.0' },
      });
    }
    if (method === 'tools/list') {
      return jsonrpc(id, {
        tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      });
    }
    if (method === 'tools/call') {
      const { name, arguments: args = {} } = params;
      const tool = tools.find((t) => t.name === name);
      if (!tool) return jsonrpcError(id, -32602, `outil inconnu : ${name}`);
      const err = validateArgs(tool.inputSchema, args);
      if (err) return toolResult(id, { ok: false, error: err }, true); // V-MCP-2
      const role = args.role;
      if (!tool.roles.includes(role)) {
        return toolResult(id, { ok: false, error: `rôle ${role || 'non renseigné'} non autorisé pour ${name}` }, true); // V-MCP-3
      }
      try {
        return toolResult(id, tool.run(args));
      } catch (e) {
        return toolResult(id, { ok: false, error: String(e) }, true);
      }
    }
    return jsonrpcError(id, -32601, `méthode inconnue : ${method}`);
  };
}

export function createMcpServer({ store, host = MCP_HOST, port = 0 }) {
  const handleRpc = createMcpHandler(store);
  const server = createServer(async (req, res) => {
    // V-MCP-6 / V-ARC-2 : boucle locale uniquement, HTTP POST uniquement
    if (req.socket.localAddress !== '127.0.0.1' && req.socket.localAddress !== '::1' && req.socket.localAddress !== '::ffff:127.0.0.1') {
      res.writeHead(403).end('{"error":"loopback only"}');
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    try {
      const out = await handleRpc(JSON.parse(raw));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jsonrpcError(null, -32700, `JSON invalide : ${e.message}`)));
    }
  });
  return {
    server,
    listen: () => new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(resolve)),
    handleRpc,
  };
}
