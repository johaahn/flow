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
      description: 'Recherche d\'écritures avec filtres (EF-53) : date_debut/date_fin (AAAA-MM-JJ), journal (id), compte (id ou numéro PCG), tiers (id), libelle (sous-chaîne normalisée), piece_ref, montant_min/max (valeur absolue), etat, limit. Renvoie aussi fec_text (rendu FEC 18 champs).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' }, journal: { type: 'string' }, compte: { type: 'string' },
          tiers: { type: 'string' }, libelle: { type: 'string' }, piece_ref: { type: 'string' },
          date_debut: { type: 'string' }, date_fin: { type: 'string' },
          montant_min: { type: 'number' }, montant_max: { type: 'number' },
          etat: { type: 'string' }, limit: { type: 'number' },
        },
        required: ['role'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ role, journal, compte, tiers, libelle, piece_ref, date_debut, date_fin, montant_min, montant_max, etat, limit }) => {
        const comptes = store.list('comptes') || [];
        let rows = store.list('ecritures');
        if (journal) rows = rows.filter((e) => String(e.journal_id) === String(journal));
        if (compte) {
          const c = comptes.find((x) => String(x.numero) === String(compte));
          rows = rows.filter((e) => String(e.compte_id) === String(compte) || (c && e.compte_id === c.id));
        }
        if (tiers) rows = rows.filter((e) => String(e.tiers_id) === String(tiers));
        if (date_debut) rows = rows.filter((e) => String(e.date || '') >= date_debut);
        if (date_fin) rows = rows.filter((e) => String(e.date || '') <= date_fin);
        if (piece_ref) rows = rows.filter((e) => String(e.piece_ref || '').includes(piece_ref));
        if (etat) rows = rows.filter((e) => (e.etat || '') === etat);
        if (libelle) {
          const n = String(libelle).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
          rows = rows.filter((e) => String(e.libelle || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(n));
        }
        if (montant_min != null) rows = rows.filter((e) => Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0)) >= montant_min);
        if (montant_max != null) rows = rows.filter((e) => Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0)) <= montant_max);
        const total = rows.length;
        if (limit && Number.isFinite(limit)) rows = rows.slice(0, limit);
        return { ok: true, ecritures: rows, nb_total: total, fec_text: ecrituresVersFecText(store, rows) };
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
    // --- EF-53 : outils d'accès à l'historique et aux propositions (validation interdite) ---
    {
      name: 'list_tiers',
      description: 'Liste les tiers (fournisseurs/clients/salariés). Filtres : type, nom (recherche floue normalisée).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' }, type: { type: 'string' }, nom: { type: 'string' },
        },
        required: ['role'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ type, nom }) => {
        let rows = store.list('tiers') || [];
        if (type) rows = rows.filter((t) => (t.type || '') === type);
        if (nom) {
          const n = String(nom).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
          rows = rows.filter((t) => String(t.nom || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(n));
        }
        return { ok: true, tiers: rows };
      },
    },
    {
      name: 'get_tiers',
      description: 'Détail d\'un tiers (tous les champs légaux) + solde et écritures liées.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, tiers_id: { type: 'number' } }, required: ['role', 'tiers_id'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ tiers_id }) => {
        const t = (store.list('tiers') || []).find((x) => x.id === tiers_id);
        if (!t) return { ok: false, error: `tiers ${tiers_id} introuvable` };
        const ecritures = (store.list('ecritures') || []).filter((e) => e.tiers_id === tiers_id);
        const solde = ecritures.reduce((s, e) => s + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0);
        return { ok: true, tiers: t, solde, nb_ecritures: ecritures.length };
      },
    },
    {
      name: 'lire_historique_fec',
      description: 'Historique des écritures d\'un exercice rendu en texte FEC (18 champs, séparateur tabulation) — pour apprentissage du LLM.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, annee: { type: 'string' }, date_debut: { type: 'string' }, date_fin: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ annee, date_debut, date_fin }) => {
        let rows = store.list('ecritures') || [];
        if (annee) rows = rows.filter((e) => String(e.date || '').startsWith(String(annee)));
        if (date_debut) rows = rows.filter((e) => String(e.date || '') >= date_debut);
        if (date_fin) rows = rows.filter((e) => String(e.date || '') <= date_fin);
        return { ok: true, nb: rows.length, fec_text: ecrituresVersFecText(store, rows) };
      },
    },
    {
      name: 'lire_document',
      description: 'Métadonnées d\'une pièce jointe (store documents) : nom, hash, fournisseur, présence du contenu.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, fichier: { type: 'string' }, hash: { type: 'string' } }, required: ['role'] },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ fichier, hash }) => {
        const docs = store.list('documents') || [];
        const d = hash ? docs.find((x) => x.hash === hash) : docs.find((x) => x.filename === fichier);
        if (!d) return { ok: false, error: 'document introuvable' };
        return { ok: true, document: { id: d.id, filename: d.filename, hash: d.hash, fournisseur: d.fournisseur, has_content: !!d.contenu } };
      },
    },
    {
      name: 'list_propositions',
      description: 'Liste les propositions d\'actions (store actions_proposees). Filtres : session_id, statut, type_document, groupe_id.',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, session_id: { type: 'string' }, statut: { type: 'string' }, type_document: { type: 'string' }, groupe_id: { type: 'string' } },
        required: ['role'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE],
      run: ({ session_id, statut, type_document, groupe_id }) => {
        let rows = store.list('actions_proposees') || [];
        if (session_id) rows = rows.filter((p) => p.session_id === session_id);
        if (statut) rows = rows.filter((p) => p.statut === statut);
        if (type_document) rows = rows.filter((p) => p.type_document === type_document);
        if (groupe_id) rows = rows.filter((p) => p.groupe_id === groupe_id);
        return { ok: true, propositions: rows };
      },
    },
    {
      name: 'corriger_proposition',
      description: 'Corrige une action d\'une proposition (compte, libellé, montant, statut...). LA VALIDATION EST INTERDITE par MCP (statut "valide" refusé).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' }, action_id: { type: 'string' },
          patch: { type: 'object' },
        },
        required: ['role', 'action_id', 'patch'],
      },
      roles: [ROLE_ADMIN, ROLE_EXPERT],
      run: ({ action_id, patch }) => {
        if (patch.statut === 'valide') return { ok: false, error: "validation interdite par MCP — réservé à l'expert dans l'UI" };
        const props = store.list('actions_proposees') || [];
        for (const p of props) {
          const a = (p.actions || []).find((x) => x.id === action_id);
          if (!a) continue;
          Object.assign(a, patch, { data: { ...(a.data || {}), ...(patch.data || {}) } });
          store.applyBlocks([{ op: 'update', store: 'actions_proposees', data: p, ts: new Date().toISOString() }]);
          return { ok: true, action: a };
        }
        return { ok: false, error: `action ${action_id} introuvable` };
      },
    },
  ];
  return tools;
}

// Rend des écritures en texte FEC (18 champs, tabulations, dates AAAA-MM-JJ, virgule décimale).
export function ecrituresVersFecText(store, ecritures) {
  const journaux = store.list('journaux') || [];
  const comptes = store.list('comptes') || [];
  const tiers = store.list('tiers') || [];
  const header = ['JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
    'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
    'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise'].join('\t');
  const fmt = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
  const lignes = ecritures.map((e) => {
    const j = journaux.find((x) => x.id === e.journal_id) || {};
    const c = comptes.find((x) => x.id === e.compte_id) || {};
    const t = tiers.find((x) => x.id === e.tiers_id) || {};
    return [
      j.code || '', j.libelle || '', String(e.ecriture_num || e.id || ''), e.date || '',
      c.numero || '', c.libelle || '', t.compte_aux || '', t.nom || '',
      e.piece_ref || '', e.date || '', e.libelle || '', fmt(e.debit), fmt(e.credit),
      '', '', e.date || '', '', '',
    ].join('\t');
  });
  return [header, ...lignes].join('\n');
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
