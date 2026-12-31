// Serveur MCP de l'app locale (EF-23 + EF-24) : HTTP JSON-RPC 2.0 sur 127.0.0.1 UNIQUEMENT.
// Le LLM externe (via connecteur custom type Vibe) pilote l'application locale.
//
// Couverture des rôles (V-MCP-1/V-MCP-3) : administrateur, expert-comptable,
// comptable, client. Stratégie « beaucoup d'outils » (recherche web 2026) :
// - domaine de chaque outil (compta / client / sync / admin) + prefixes explicites,
// - meta-outil `search_tools` pour la découverte progressive (tool search),
// - `tools/list` filtrable par rôle/domaine/requête (params.filter) pour ne pas
//   charger toutes les définitions dans le contexte du LLM,
// - annotations standard readOnlyHint/destructiveHint/idempotentHint,
// - contrôle de rôle TOUJOURS réappliqué dans tools/call (défense en profondeur).

import { createServer } from 'node:http';
import { proposerCompte } from './label-match.js';

export const MCP_HOST = '127.0.0.1';

const ROLE_ADMIN = 'administrateur';
const ROLE_EXPERT = 'expert-comptable';
const ROLE_COMPTABLE = 'comptable';
const ROLE_CLIENT = 'client';

const COMPTA = [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE];
const ALL_ROLES = [ROLE_ADMIN, ROLE_EXPERT, ROLE_COMPTABLE, ROLE_CLIENT];
const ADMIN_EXPERT = [ROLE_ADMIN, ROLE_EXPERT];

const norm = (s) => String(s || '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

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

// ---------------------------------------------------------------------------
// Générateur CRUD d'outils sur une table du store (list/get/insert/update/delete).
// ---------------------------------------------------------------------------
function crudTools({ table, name, plural, domain, read, write, del, desc }) {
  const base = { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] };
  const byId = {
    type: 'object',
    properties: { role: { type: 'string' }, id: { type: 'number' } },
    required: ['role', 'id'],
  };
  const withKey = {
    type: 'object',
    properties: { role: { type: 'string' }, key: { type: 'string' }, data: { type: 'object' } },
    required: ['role'],
  };
  const tools = [];
  if (read) {
    tools.push({
      name: `list_${plural}`, domain,
      description: `Liste les ${plural} (${desc}).`,
      inputSchema: base, roles: read, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, [plural]: storeSafe(table) }),
    });
    tools.push({
      name: `get_${name}`, domain,
      description: `Détail d'un ${name} par id.`,
      inputSchema: byId, roles: read, annotations: { readOnlyHint: true },
      run: ({ id }) => {
        const row = storeSafe(table).find((x) => x.id === id);
        return row ? { ok: true, [name]: row } : { ok: false, error: `${name} ${id} introuvable` };
      },
    });
  }
  if (write) {
    tools.push({
      name: `insert_${name}`, domain,
      description: `Crée un ${name} (${desc}). Idempotent via la clé optionnelle key.`,
      inputSchema: withKey, roles: write, annotations: { idempotentHint: true },
      run: ({ key, data = {} }) => {
        const res = storeRef.applyBlocks([{ op: 'put', store: table, data, key, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    });
    tools.push({
      name: `update_${name}`, domain,
      description: `Modifie un ${name} existant (id requis, champs à remplacer).`,
      inputSchema: withKey, roles: write,
      run: ({ key, data = {} }) => {
        if (data.id == null) return { ok: false, error: 'id requis' };
        const res = storeRef.applyBlocks([{ op: 'put', store: table, data, key, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    });
  }
  if (del) {
    tools.push({
      name: `delete_${name}`, domain,
      description: `Supprime un ${name} par id.`,
      inputSchema: byId, roles: del, annotations: { destructiveHint: true },
      run: ({ id }) => {
        const res = storeRef.applyBlocks([{ op: 'remove', store: table, data: { id }, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    });
  }
  return tools;
}

// store est injecté paresseusement (buildTools appelé avec le store courant).
let storeRef = null;
function storeSafe(table) {
  return storeRef ? storeRef.list(table) : [];
}

// Définition des outils : chaque outil déclare son schéma d'entrée, sa sortie,
// ses rôles autorisés (V-MCP-3 : mêmes contrôles d'accès que l'IHM) et son domaine.
function buildTools(store) {
  storeRef = store;
  const tools = [
    // --- compta : écritures (rôles compta uniquement, comme l'IHM) ---
    {
      name: 'list_ecritures', domain: 'compta',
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
      roles: COMPTA, annotations: { readOnlyHint: true },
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
          const n = norm(libelle);
          rows = rows.filter((e) => norm(e.libelle).includes(n));
        }
        if (montant_min != null) rows = rows.filter((e) => Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0)) >= montant_min);
        if (montant_max != null) rows = rows.filter((e) => Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0)) <= montant_max);
        const total = rows.length;
        if (limit && Number.isFinite(limit)) rows = rows.slice(0, limit);
        return { ok: true, ecritures: rows, nb_total: total, fec_text: ecrituresVersFecText(store, rows) };
      },
    },
    {
      name: 'insert_ecriture', domain: 'compta',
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
      roles: COMPTA, annotations: { idempotentHint: true },
      run: ({ role, key, ecriture }) => {
        const res = store.applyBlocks([
          { op: 'insert_ecriture', data: { id: ecriture.id ?? Date.now(), ...ecriture }, key, ts: new Date().toISOString() },
        ]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'update_ecriture', domain: 'compta',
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
      roles: COMPTA,
      run: ({ role, key, ecriture }) => {
        const res = store.applyBlocks([
          { op: 'update_ecriture', data: { ...ecriture, ts: new Date().toISOString() }, key, ts: new Date().toISOString() },
        ]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'delete_ecriture', domain: 'compta',
      description: 'Supprime une écriture (double suppression = no-op).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, key: { type: 'string' }, id: { type: 'number' } },
        required: ['role', 'id'],
      },
      roles: COMPTA, annotations: { destructiveHint: true },
      run: ({ role, key, id }) => {
        const res = store.applyBlocks([{ op: 'delete_ecriture', data: { id }, key, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'list_comptes', domain: 'compta',
      description: 'Liste les comptes du plan comptable.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: COMPTA, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, comptes: store.list('comptes') }),
    },
    {
      name: 'proposer_compte', domain: 'compta',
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
      roles: COMPTA, annotations: { readOnlyHint: true },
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
      name: 'insert_compte', domain: 'compta',
      description: 'Crée un compte (numéro unique, doublon ignoré).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, numero: { type: 'string' }, libelle: { type: 'string' } },
        required: ['role', 'numero', 'libelle'],
      },
      roles: ADMIN_EXPERT,
      run: ({ role, numero, libelle }) => {
        store.applyBlocks([{ op: 'insert_compte', data: { numero, libelle } }]);
        return { ok: true, comptes: store.list('comptes') };
      },
    },
    {
      name: 'list_exercices', domain: 'compta',
      description: 'Liste les exercices (date de début/fin).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: COMPTA, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, exercices: store.list('exercices') }),
    },
    {
      name: 'verifier_coherence', domain: 'compta',
      description: 'Vérifie la cohérence de la base locale et renvoie un rapport structuré (V-MCP-5).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: COMPTA, annotations: { readOnlyHint: true },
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
      name: 'sync_status', domain: 'sync',
      description: 'État de la synchro locale : head courant (hash chaîné) et nombre d\'actions journalisées.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, head: store.headHash(), nb_actions: store.state.sync_log.length }),
    },
    // --- EF-53 : historique, documents, propositions ---
    {
      name: 'list_tiers', domain: 'compta',
      description: 'Liste les tiers (fournisseurs/clients/salariés). Filtres : type, nom (recherche floue normalisée).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' }, type: { type: 'string' }, nom: { type: 'string' },
        },
        required: ['role'],
      },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ type, nom }) => {
        let rows = store.list('tiers') || [];
        if (type) rows = rows.filter((t) => (t.type || '') === type);
        if (nom) {
          const n = norm(nom);
          rows = rows.filter((t) => norm(t.nom).includes(n));
        }
        return { ok: true, tiers: rows };
      },
    },
    {
      name: 'get_tiers', domain: 'compta',
      description: 'Détail d\'un tiers (tous les champs légaux) + solde et écritures liées.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, tiers_id: { type: 'number' } }, required: ['role', 'tiers_id'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ tiers_id }) => {
        const t = (store.list('tiers') || []).find((x) => x.id === tiers_id);
        if (!t) return { ok: false, error: `tiers ${tiers_id} introuvable` };
        const ecritures = (store.list('ecritures') || []).filter((e) => e.tiers_id === tiers_id);
        const solde = ecritures.reduce((s, e) => s + (Number(e.debit) || 0) - (Number(e.credit) || 0), 0);
        return { ok: true, tiers: t, solde, nb_ecritures: ecritures.length };
      },
    },
    {
      name: 'lire_historique_fec', domain: 'compta',
      description: 'Historique des écritures d\'un exercice rendu en texte FEC (18 champs, séparateur tabulation) — pour apprentissage du LLM.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, annee: { type: 'string' }, date_debut: { type: 'string' }, date_fin: { type: 'string' } }, required: ['role'] },
      roles: COMPTA, annotations: { readOnlyHint: true },
      run: ({ annee, date_debut, date_fin }) => {
        let rows = store.list('ecritures') || [];
        if (annee) rows = rows.filter((e) => String(e.date || '').startsWith(String(annee)));
        if (date_debut) rows = rows.filter((e) => String(e.date || '') >= date_debut);
        if (date_fin) rows = rows.filter((e) => String(e.date || '') <= date_fin);
        return { ok: true, nb: rows.length, fec_text: ecrituresVersFecText(store, rows) };
      },
    },
    {
      name: 'lire_document', domain: 'client',
      description: 'Métadonnées d\'une pièce jointe (store documents) : nom, hash, fournisseur, présence du contenu.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, fichier: { type: 'string' }, hash: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ fichier, hash }) => {
        const docs = store.list('documents') || [];
        const d = hash ? docs.find((x) => x.hash === hash) : docs.find((x) => x.filename === fichier);
        if (!d) return { ok: false, error: 'document introuvable' };
        return { ok: true, document: { id: d.id, filename: d.filename, hash: d.hash, fournisseur: d.fournisseur, has_content: !!d.contenu } };
      },
    },
    {
      name: 'list_propositions', domain: 'compta',
      description: 'Liste les propositions d\'actions (store actions_proposees). Filtres : session_id, statut, type_document, groupe_id.',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, session_id: { type: 'string' }, statut: { type: 'string' }, type_document: { type: 'string' }, groupe_id: { type: 'string' } },
        required: ['role'],
      },
      roles: COMPTA, annotations: { readOnlyHint: true },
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
      name: 'corriger_proposition', domain: 'compta',
      description: 'Corrige une action d\'une proposition (compte, libellé, montant, statut...). LA VALIDATION EST INTERDITE par MCP (statut "valide" refusé).',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string' }, action_id: { type: 'string' },
          patch: { type: 'object' },
        },
        required: ['role', 'action_id', 'patch'],
      },
      roles: ADMIN_EXPERT,
      run: ({ action_id, patch }) => {
        if (patch.statut === 'valide') return { ok: false, error: "validation interdite par MCP — réservée à l'expert dans l'UI" };
        const props = store.list('actions_proposees') || [];
        for (const p of props) {
          const a = (p.actions || []).find((x) => x.id === action_id);
          if (!a) continue;
          Object.assign(a, patch, { data: { ...(a.data || {}), ...(patch.data || {}) } });
          store.applyBlocks([{ op: 'put', store: 'actions_proposees', data: p, ts: new Date().toISOString() }]);
          return { ok: true, action: a };
        }
        return { ok: false, error: `action ${action_id} introuvable` };
      },
    },
  ];

  // --- CRUD génériques par domaine (tables du store) ---
  tools.push(
    ...crudTools({ table: 'journaux', name: 'journal', plural: 'journaux', domain: 'compta', read: COMPTA, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'code + libellé du journal' }),
    ...crudTools({ table: 'comptes', name: 'compte', plural: 'comptes', domain: 'compta', read: null, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'compte du plan comptable' }),
    ...crudTools({ table: 'exercices', name: 'exercice', plural: 'exercices', domain: 'compta', read: null, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'exercice comptable' }),
    ...crudTools({ table: 'tiers', name: 'tiers', plural: 'tiers', domain: 'compta', read: null, write: ALL_ROLES, del: ADMIN_EXPERT, desc: 'tiers (fournisseur/client/salarié)' }),
    ...crudTools({ table: 'documents', name: 'document', plural: 'documents', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: ADMIN_EXPERT, desc: 'document commercial / pièce jointe' }),
    ...crudTools({ table: 'releve_lignes', name: 'releve_ligne', plural: 'releve_lignes', domain: 'compta', read: ALL_ROLES, write: COMPTA, del: [ROLE_ADMIN], desc: 'ligne de relevé bancaire' }),
    ...crudTools({ table: 'liasses', name: 'liasse', plural: 'liasses', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'liasse fiscale par exercice' }),
    ...crudTools({ table: 'ca3_declarations', name: 'ca3', plural: 'ca3', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'déclaration CA3' }),
    ...crudTools({ table: 'fec_imports', name: 'fec_import', plural: 'fec_imports', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'session d\'import FEC' }),
    ...crudTools({ table: 'change_blocks', name: 'change_block', plural: 'change_blocks', domain: 'sync', read: ALL_ROLES, write: null, del: null, desc: 'bloc de changement (undo applicatif)' }),
    ...crudTools({ table: 'conflits', name: 'conflit', plural: 'conflits', domain: 'sync', read: COMPTA, write: null, del: null, desc: 'conflit de merge détecté' }),
    ...crudTools({ table: 'apprentissage', name: 'apprentissage', plural: 'apprentissages', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'règle d\'apprentissage libellé → compte' }),
    ...crudTools({ table: 'cycles', name: 'cycle', plural: 'cycles', domain: 'compta', read: COMPTA, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'cycle de révision (espace expert-comptable)' }),
    ...crudTools({ table: 'feuilles_revision', name: 'feuille_revision', plural: 'feuilles_revision', domain: 'compta', read: COMPTA, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'feuille de révision' }),
    ...crudTools({ table: 'fiches_lcb', name: 'fiche_lcb', plural: 'fiches_lcb', domain: 'compta', read: COMPTA, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'fiche LCB-FT (NPLAB)' }),
    ...crudTools({ table: 'declarations_lcb', name: 'declaration_lcb', plural: 'declarations_lcb', domain: 'compta', read: COMPTA, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'journal des déclarations LCB' }),
    ...crudTools({ table: 'immobilisations', name: 'immobilisation', plural: 'immobilisations', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'immobilisation' }),
    ...crudTools({ table: 'sessions_inventaire', name: 'session_inventaire', plural: 'sessions_inventaire', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'session d\'inventaire' }),
    ...crudTools({ table: 'ecritures_inventaire', name: 'ecriture_inventaire', plural: 'ecritures_inventaire', domain: 'compta', read: COMPTA, write: COMPTA, del: [ROLE_ADMIN], desc: 'écriture d\'inventaire' }),
    // client
    ...crudTools({ table: 'produits', name: 'produit', plural: 'produits', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: ALL_ROLES, desc: 'produit du catalogue (stock, seuil, prix)' }),
    ...crudTools({ table: 'messages', name: 'message', plural: 'messages', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: [ROLE_ADMIN], desc: 'message de la messagerie' }),
    ...crudTools({ table: 'notes_frais', name: 'note_frais', plural: 'notes_frais', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: [ROLE_ADMIN], desc: 'note de frais (statut : soumise/validee/refusee)' }),
    ...crudTools({ table: 'sessions_import', name: 'session_import', plural: 'sessions_import', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: [ROLE_ADMIN], desc: 'session d\'import de documents' }),
    ...crudTools({ table: 'connecteurs', name: 'connecteur', plural: 'connecteurs', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: [ROLE_ADMIN], desc: 'config connecteur (ex. Powens) — credentials chiffrées dans le vault' }),
    ...crudTools({ table: 'sections_analytiques', name: 'section_analytique', plural: 'sections_analytiques', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: ALL_ROLES, desc: 'section analytique' }),
    ...crudTools({ table: 'repartitions_analytiques', name: 'repartition_analytique', plural: 'repartitions_analytiques', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: ALL_ROLES, desc: 'répartition analytique' }),
    ...crudTools({ table: 'releves_mensuels', name: 'releve_mensuel', plural: 'releves_mensuels', domain: 'client', read: ALL_ROLES, write: COMPTA, del: [ROLE_ADMIN], desc: 'relevé mensuel' }),
    ...crudTools({ table: 'theme_doc', name: 'theme', plural: 'theme', domain: 'client', read: ALL_ROLES, write: ALL_ROLES, del: null, desc: 'thème de l\'IHM (enregistrement unique id="theme")' }),
    // admin
    ...crudTools({ table: 'users', name: 'user', plural: 'users', domain: 'admin', read: [ROLE_ADMIN], write: [ROLE_ADMIN], del: [ROLE_ADMIN], desc: 'utilisateur (rôle : administrateur/expert-comptable/comptable/client/salarie)' }),
    ...crudTools({ table: 'clients', name: 'client_cabinet', plural: 'clients_cabinet', domain: 'admin', read: ADMIN_EXPERT, write: ADMIN_EXPERT, del: [ROLE_ADMIN], desc: 'client du cabinet (infos légales + base)' }),
    ...crudTools({ table: 'modeles', name: 'modele', plural: 'modeles', domain: 'admin', read: ALL_ROLES, write: null, del: null, desc: 'état des modèles LLM/OCR téléchargés' }),
  );

  // --- Outils spéciaux ---
  tools.push(
    {
      name: 'search_tools', domain: 'meta',
      description: 'Recherche d\'outils par mots-clés (découverte progressive) : renvoie les définitions des outils dont le nom ou la description correspond à la requête. Toujours disponible.',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, query: { type: 'string' }, domain: { type: 'string' } },
        required: ['role', 'query'],
      },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ role, query, domain }, allTools) => {
        const q = norm(query);
        const matches = allTools
          .filter((t) => t.name !== 'search_tools')
          .filter((t) => t.roles.includes(role))
          .filter((t) => !domain || t.domain === domain)
          .filter((t) => !q || norm(t.name).includes(q) || norm(t.description).includes(q))
          .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
        return { ok: true, nb: matches.length, tools: matches };
      },
    },
    {
      name: 'insert_exercice', domain: 'compta',
      description: 'Crée un exercice (date_debut, date_fin, libelle).',
      inputSchema: {
        type: 'object',
        properties: { role: { type: 'string' }, key: { type: 'string' }, data: { type: 'object', properties: { date_debut: { type: 'string' }, date_fin: { type: 'string' }, libelle: { type: 'string' } }, required: ['date_debut', 'date_fin'] } },
        required: ['role', 'data'],
      },
      roles: ADMIN_EXPERT, annotations: { idempotentHint: true },
      run: ({ key, data }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'exercices', data, key, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'cloturer_exercice', domain: 'compta',
      description: 'Clôture un exercice (réservé administrateur, comme l\'IHM).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'number' } }, required: ['role', 'id'] },
      roles: [ROLE_ADMIN],
      run: ({ id }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'exercices', data: { id, cloture: true, ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'rouvrir_exercice', domain: 'compta',
      description: 'Rouvre un exercice clôturé (réservé administrateur, comme l\'IHM).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'number' } }, required: ['role', 'id'] },
      roles: [ROLE_ADMIN],
      run: ({ id }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'exercices', data: { id, cloture: false, ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'valider_note_frais', domain: 'client',
      description: 'Valide une note de frais (statut -> validee) — rôles compta (comme l\'IHM).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'number' }, commentaire: { type: 'string' } }, required: ['role', 'id'] },
      roles: COMPTA,
      run: ({ id, commentaire = '' }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'notes_frais', data: { id, statut: 'validee', commentaire, ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'refuser_note_frais', domain: 'client',
      description: 'Refuse une note de frais (statut -> refusee, motif requis) — rôles compta.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'number' }, motif: { type: 'string' } }, required: ['role', 'id', 'motif'] },
      roles: COMPTA,
      run: ({ id, motif }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'notes_frais', data: { id, statut: 'refusee', motif, ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'approuver_session_import', domain: 'client',
      description: 'Approuve une session d\'import (statut -> approuvee) — rôles compta.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'string' } }, required: ['role', 'id'] },
      roles: COMPTA,
      run: ({ id }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'sessions_import', data: { id, statut: 'approuvee', ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'refuser_session_import', domain: 'client',
      description: 'Refuse une session d\'import (statut -> refusee, motif requis) — rôles compta.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'string' }, motif: { type: 'string' } }, required: ['role', 'id', 'motif'] },
      roles: COMPTA,
      run: ({ id, motif }) => {
        const res = store.applyBlocks([{ op: 'put', store: 'sessions_import', data: { id, statut: 'refusee', motif, ts: new Date().toISOString() } }]);
        return { ok: res.errors.length === 0, ...res };
      },
    },
    {
      name: 'resoudre_conflit', domain: 'sync',
      description: 'Résout un conflit de merge (choix: "local" ou "distant") et le retire de la liste — administrateur/expert-comptable.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'number' }, choix: { type: 'string', enum: ['local', 'distant'] } }, required: ['role', 'id', 'choix'] },
      roles: ADMIN_EXPERT,
      run: ({ id, choix }) => {
        const res = store.applyBlocks([{ op: 'remove', store: 'conflits', data: { id }, ts: new Date().toISOString() }]);
        return { ok: res.errors.length === 0, choix, ...res };
      },
    },
    {
      name: 'alertes_stock', domain: 'client',
      description: 'Produits dont le stock est sous le seuil d\'alerte.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: () => {
        const alertes = (store.list('produits') || [])
          .filter((p) => p.seuil_alerte != null && (Number(p.stock) || 0) <= p.seuil_alerte)
          .map((p) => ({ id: p.id, reference: p.reference, designation: p.designation, stock: p.stock, seuil_alerte: p.seuil_alerte }));
        return { ok: true, nb: alertes.length, alertes };
      },
    },
    {
      name: 'nb_non_lus', domain: 'client',
      description: 'Nombre de messages non lus.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, non_lus: (store.list('messages') || []).filter((m) => !m.lu).length }),
    },
    {
      name: 'marquer_lus', domain: 'client',
      description: 'Marque des messages comme lus (ids).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, ids: { type: 'array' } }, required: ['role', 'ids'] },
      roles: ALL_ROLES,
      run: ({ ids }) => {
        const wanted = new Set((ids || []).map(Number));
        // put unitaire par message (préserve les autres champs)
        let applied = 0;
        for (const m of store.list('messages')) {
          if (wanted.has(Number(m.id))) {
            store.applyBlocks([{ op: 'put', store: 'messages', data: { id: m.id, lu: true, ts: new Date().toISOString() } }]);
            applied += 1;
          }
        }
        return { ok: true, marques: applied };
      },
    },
    {
      name: 'get_dashboard', domain: 'client',
      description: 'Indicateurs du tableau de bord client : nb documents, factures en attente, CA encaissé, notes de frais en attente, alertes stock.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: () => {
        const docs = store.list('documents') || [];
        const factures = docs.filter((d) => d.type === 'facture');
        const enAttente = factures.filter((d) => d.statut === 'envoyee' || d.statut === 'en_retard');
        const encaisse = factures.filter((d) => d.statut === 'paye').reduce((s, d) => s + (Number(d.total_ttc) || 0), 0);
        const notes = store.list('notes_frais') || [];
        const alertes = (store.list('produits') || []).filter((p) => p.seuil_alerte != null && (Number(p.stock) || 0) <= p.seuil_alerte).length;
        return {
          ok: true,
          dashboard: {
            nb_documents: docs.length,
            nb_factures: factures.length,
            nb_factures_en_attente: enAttente.length,
            ca_encaisse: encaisse,
            nb_notes_frais_en_attente: notes.filter((n) => n.statut === 'soumise').length,
            nb_alertes_stock: alertes,
          },
        };
      },
    },
    {
      name: 'list_sync_servers', domain: 'sync',
      description: 'Liste les serveurs de synchro configurés (multi-serveurs).',
      inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
      roles: COMPTA, annotations: { readOnlyHint: true },
      run: () => ({ ok: true, servers: store.listSyncServers().map(({ certKeyPem, ...s }) => ({ ...s, has_cert: !!certKeyPem })) }),
    },
    {
      name: 'save_sync_server', domain: 'sync',
      description: 'Ajoute/met à jour un serveur de synchro (url, username, certKeyPem). Réservé administrateur.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, url: { type: 'string' }, username: { type: 'string' }, certKeyPem: { type: 'string' } }, required: ['role', 'url'] },
      roles: [ROLE_ADMIN],
      run: (args) => {
        const saved = store.saveSyncServer(args);
        return saved ? { ok: true, server: { ...saved, certKeyPem: '***' } } : { ok: false, error: 'URL manquante' };
      },
    },
    {
      name: 'remove_sync_server', domain: 'sync',
      description: 'Supprime un serveur de synchro par id. Réservé administrateur.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, id: { type: 'string' } }, required: ['role', 'id'] },
      roles: [ROLE_ADMIN], annotations: { destructiveHint: true },
      run: ({ id }) => store.removeSyncServer(id),
    },
    {
      name: 'pull_actions', domain: 'sync',
      description: 'Actions journalisées (sync_log) depuis un hash `since` (chaîne de hash), + head courant.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, since: { type: 'string' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ since = '' }) => ({ ok: true, ...store.pullActions(since) }),
    },
    {
      name: 'list_sync_log', domain: 'sync',
      description: 'Journal complet des actions locales (sync_log, hash chaîné) — vue Historique.',
      inputSchema: { type: 'object', properties: { role: { type: 'string' }, limit: { type: 'number' } }, required: ['role'] },
      roles: ALL_ROLES, annotations: { readOnlyHint: true },
      run: ({ limit }) => {
        let log = store.list('sync_log');
        if (limit && Number.isFinite(limit)) log = log.slice(-limit);
        return { ok: true, nb: store.list('sync_log').length, actions: log, head: store.headHash() };
      },
    },
    // list_users / list_clients : CRUD génériques ci-dessus couvrent users/clients_cabinet.
  );

  // Compat V-MCP-1 : list_users et list_clients existaient déjà (stubs) — on les
  // remplace par des alias vers les CRUD génériques pour ne rien casser.
  tools.push({
    name: 'list_users', domain: 'admin',
    description: 'Liste les utilisateurs (réservé administrateur).',
    inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
    roles: [ROLE_ADMIN], annotations: { readOnlyHint: true },
    run: () => ({ ok: true, users: store.list('users') }),
  });
  tools.push({
    name: 'list_clients', domain: 'admin',
    description: 'Liste les clients du cabinet (informations légales + base de données) — expert-comptable/admin.',
    inputSchema: { type: 'object', properties: { role: { type: 'string' } }, required: ['role'] },
    roles: ADMIN_EXPERT, annotations: { readOnlyHint: true },
    run: () => ({ ok: true, clients: store.list('clients') }),
  });

  // Déduplique par nom (le premier outil déclaré gagne : les outils dédiés
  // priment sur les CRUD génériques de même nom).
  const seen = new Set();
  return tools.filter((t) => (seen.has(t.name) ? false : (seen.add(t.name), true)));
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
    if (name in args && spec.type === 'array' && !Array.isArray(args[name])) {
      return `argument ${name} doit être un tableau`;
    }
    if (name in args && spec.type === 'object' && (typeof args[name] !== 'object' || args[name] === null || Array.isArray(args[name]))) {
      return `argument ${name} doit être un objet`;
    }
    if (name in args && spec.enum && !spec.enum.includes(args[name])) {
      return `argument ${name} invalide (attendu : ${spec.enum.join('/')})`;
    }
  }
  return null;
}

function publicTool(t) {
  const { name, description, inputSchema, annotations } = t;
  const out = { name, description, inputSchema };
  if (annotations) out.annotations = annotations;
  return out;
}

export function createMcpHandler(store) {
  const tools = buildTools(store);

  return async function handleRpc(body) {
    const { id, method, params = {} } = body;
    if (method === 'initialize') {
      return jsonrpc(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'flow-local', version: '0.2.0' },
      });
    }
    if (method === 'ping') {
      return jsonrpc(id, {});
    }
    if (method === 'tools/list') {
      // Filtrage optionnel (progressive disclosure) : params.filter = {role?, domain?, query?}
      const f = params.filter || {};
      let list = tools;
      if (f.role) list = list.filter((t) => t.roles.includes(f.role));
      if (f.domain) list = list.filter((t) => t.domain === f.domain);
      if (f.query) {
        const q = norm(f.query);
        list = list.filter((t) => norm(t.name).includes(q) || norm(t.description).includes(q));
      }
      return jsonrpc(id, { tools: list.map(publicTool) });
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
        return toolResult(id, tool.run(args, tools));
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
