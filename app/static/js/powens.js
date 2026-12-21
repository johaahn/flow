// Connecteur Powens (ex-Budget Insight) — 100 % côté client, zéro connaissance serveur.
// Même pattern que superpdp.js (EF-34) : le navigateur appelle directement l'API Powens
// (https://<domaine>.biapi.pro/2.0/...) avec des credentials saisis localement et stockés
// dans IndexedDB (store 'connecteurs', chiffrés dans le blob de synchro).
// La connexion bancaire (choix banque + SCA) se fait via la Webview Powens embarquée
// (webview.powens.com) ; ensuite les transactions du mois sont lues par API et
// deviennent des lignes proposées (releve_lignes) rattachées à une session d'import.
// Ref: client Python validé pypowens (github.com/bartolije/pypowens) — endpoints identiques.

import { getAll, put } from './db-local.js';
import { creerSession, proposerCompteEtTiers, recalculerReleveMensuel } from './imports.js';

export const POWENS_DEFAULT_DOMAIN = 'sandbox'; // -> https://sandbox.biapi.pro
export const POWENS_WEBVIEW = 'https://webview.powens.com';
export const CONFIG_ID = 'powens';
export const API_PATH = '/2.0';

function defaultRedirectUri() {
  const origin = typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost:5000';
  return `${origin}/powens-callback`;
}

// --- Configuration (credentials locaux, jamais envoyés au serveur Flow) ---

export function domaineVersHost(domain) {
  const d = String(domain || '').trim().replace(/\/+$/, '');
  if (!d) return null;
  if (d.startsWith('http://') || d.startsWith('https://')) return d;
  if (d.includes('.')) return `https://${d}`;
  return `https://${d}.biapi.pro`;
}

export async function getConfig() {
  const tous = await getAll('connecteurs');
  return tous.find((c) => c.id === CONFIG_ID) || null;
}

export async function saveConfig({ domain, client_id, client_secret, redirect_uri }) {
  if (!domain || !client_id || !client_secret) {
    return { error: 'domain, client_id et client_secret sont requis' };
  }
  await put('connecteurs', {
    id: CONFIG_ID,
    domain: String(domain).trim(),
    host: domaineVersHost(domain),
    client_id,
    client_secret,
    redirect_uri: redirect_uri || defaultRedirectUri(),
    updated_at: new Date().toISOString(),
  });
  return { ok: true };
}

// --- Appels API (fetch injectable pour les tests) ---

async function api(cfg, method, endpoint, { params = null, body = null, token = null, auth = true } = {}, fetchImpl = fetch) {
  const host = cfg.host || domaineVersHost(cfg.domain);
  let url = `${host}${API_PATH}/${endpoint}`;
  if (params) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
    const qs = q.toString();
    if (qs) url += `?${qs}`;
  }
  const headers = { Accept: 'application/json' };
  if (auth) {
    if (!token) throw new Error('Token Powens absent : appeler authInit() d\'abord');
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetchImpl(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Powens ${method} ${endpoint} en erreur (${res.status})`);
  }
  return data;
}

// POST /auth/init : crée un user Powens et renvoie un token PERMANENT.
export async function authInit(cfg, fetchImpl = fetch) {
  const data = await api(cfg, 'POST', 'auth/init', {
    body: { client_id: cfg.client_id, client_secret: cfg.client_secret },
    auth: false,
  }, fetchImpl);
  const token = data.access_token || data.auth_token;
  if (!token) throw new Error('auth/init sans token');
  // Le token permanent est stocké côté client (chiffré dans le blob de synchro).
  await put('connecteurs', { ...cfg, access_token: token, id_user: data.id_user, updated_at: new Date().toISOString() });
  return { access_token: token, id_user: data.id_user };
}

// GET /auth/token/code?type=singleAccess : code temporaire pour la Webview.
export async function getTemporaryCode(cfg, token, fetchImpl = fetch) {
  const data = await api(cfg, 'GET', 'auth/token/code', { params: { type: 'singleAccess' }, token }, fetchImpl);
  return data.code;
}

// Construit l'URL de la Webview Powens (parcours connexion bancaire + SCA).
// Le segment langue est obligatoire : /fr/connect (sans /fr -> 503 CloudFront).
export function buildWebviewUrl(cfg, temporaryCode, { connectorIds = null, connectionId = null, flow = 'connect', lang = 'fr' } = {}) {
  const host = cfg.host || domaineVersHost(cfg.domain);
  const hostName = new URL(host).hostname;
  const params = new URLSearchParams({
    domain: hostName,
    client_id: cfg.client_id,
    redirect_uri: cfg.redirect_uri || defaultRedirectUri(),
    code: temporaryCode,
  });
  if (connectorIds && connectorIds.length) params.set('connector_ids', connectorIds.join(','));
  if (connectionId != null) params.set('connection_id', String(connectionId));
  return `${POWENS_WEBVIEW}/${lang}/${flow}?${params.toString()}`;
}

// Une connexion est à réparer quand la banque redemande une authentification
// (SCA périodique DSP2 ~90 j) ou que les credentials ont expiré.
export const ETATS_A_REPARER = ['webauthRequired', 'error', 'expired'];
export function estAReparer(conn) {
  return ETATS_A_REPARER.includes(String(conn.state || ''));
}

// GET /connectors?country_codes=fr : banques disponibles.
export async function listerConnecteurs(cfg, token, countryCodes = 'fr', fetchImpl = fetch) {
  const data = await api(cfg, 'GET', 'connectors', { params: { country_codes: countryCodes }, token, auth: !!token }, fetchImpl);
  return data.connectors || [];
}

// GET /users/me/connections?expand=connector,accounts
export async function listerConnexions(cfg, token = cfg.access_token, fetchImpl = fetch) {
  const out = [];
  let data = await api(cfg, 'GET', 'users/me/connections', { params: { expand: 'connector,accounts' }, token }, fetchImpl);
  for (;;) {
    out.push(...(data.connections || []));
    const next = data._links && data._links.next && data._links.next.href;
    if (!next) break;
    data = await api(cfg, 'GET', next.replace(/^https?:\/\/[^/]+/, ''), { token }, fetchImpl);
  }
  return out;
}

// GET /users/me/accounts
export async function listerComptes(cfg, token = cfg.access_token, fetchImpl = fetch) {
  const data = await api(cfg, 'GET', 'users/me/accounts', { token }, fetchImpl);
  return data.accounts || [];
}

// GET /users/me/accounts/{id}/transactions?min_date&max_date&limit — pagination _links.next.
export async function listerTransactions(cfg, token, accountId, { minDate = null, maxDate = null, limit = 1000 } = {}, fetchImpl = fetch) {
  const out = [];
  const seen = new Set();
  let endpoint = `users/me/accounts/${accountId}/transactions`;
  let params = { min_date: minDate, max_date: maxDate, limit };
  for (let pages = 0; pages < 1000; pages++) {
    const data = await api(cfg, 'GET', endpoint, { params, token }, fetchImpl);
    out.push(...(data.transactions || []));
    let next = data._links && data._links.next && data._links.next.href;
    if (!next) break;
    if (seen.has(next)) break; // href répété : on stoppe
    seen.add(next);
    // next est un href relatif (/2.0/...) ou absolu sur le même host
    endpoint = next.replace(/^https?:\/\/[^/]+/, '');
    if (endpoint.startsWith(API_PATH + '/')) endpoint = endpoint.slice(API_PATH.length + 1);
    params = null; // les params sont déjà dans le href
  }
  return out;
}

// --- Mapping transaction Powens -> ligne de relevé flow ---

export function transactionVersLigne(t) {
  return {
    date: String(t.date || '').slice(0, 10),
    libelle: t.wording || t.original_wording || t.simplified_wording || '',
    montant: Number(t.value) || 0, // négatif = débit (même convention que parse_releve)
    donnees_json: t,
  };
}

async function hashLigne(ligne) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${ligne.date}|${ligne.montant}|${ligne.libelle}`)
  );
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bornesMois(annee, mois) {
  const d0 = new Date(Date.UTC(annee, mois - 1, 1));
  const d1 = new Date(Date.UTC(annee, mois, 0));
  const iso = (d) => d.toISOString().slice(0, 10);
  return { minDate: iso(d0), maxDate: iso(d1) };
}

// Importe le relevé d'un mois pour une connexion/compte Powens :
// crée une session d'import (source 'api_banque'), dédoublonne par hash
// (date+montant+libellé), propose compte/tiers via l'apprentissage (IMP-9),
// recalcule le relevé mensuel (IMP-2).
export async function importerReleveMensuel(cfg, { annee, mois, connectionId = null, accountId = null }, fetchImpl = fetch) {
  const token = cfg.access_token;
  if (!token) return { error: 'Non authentifié auprès de Powens (authInit d\'abord)' };
  const { minDate, maxDate } = bornesMois(annee, mois);

  let comptes = [];
  if (accountId != null) {
    comptes = [{ id: accountId }];
  } else {
    const connexions = await listerConnexions(cfg, token, fetchImpl);
    const cible = connectionId != null ? connexions.find((c) => c.id === connectionId) : connexions[0];
    if (!cible) return { error: 'Aucune connexion bancaire active' };
    comptes = (cible.accounts || []).filter((a) => !a.disabled);
    if (!comptes.length) {
      // repli sur la liste globale des comptes
      const tous = await listerComptes(cfg, token, fetchImpl);
      comptes = tous.filter((a) => a.id_connection === cible.id && !a.disabled);
    }
    if (!comptes.length) return { error: `Aucun compte actif sur la connexion #${cible.id}` };
  }

  const session = await creerSession({
    type_document: 'releve_bancaire',
    source: 'api_banque',
    reference: `powens:${connectionId ?? 'all'}:${annee}-${String(mois).padStart(2, '0')}`,
    date: minDate,
  });

  const lignes = await getAll('releve_lignes');
  const connus = new Set(lignes.map((l) => l.piece_hash).filter(Boolean));
  let nbImport = 0, nbDuplicata = 0;
  for (const compte of comptes) {
    const txns = await listerTransactions(cfg, token, compte.id, { minDate, maxDate }, fetchImpl);
    for (const t of txns) {
      const lg = transactionVersLigne(t);
      if (!lg.date || !lg.libelle) continue;
      const hash = await hashLigne(lg);
      if (connus.has(hash)) { nbDuplicata++; continue; }
      const prop = await proposerCompteEtTiers(lg);
      await put('releve_lignes', {
        id: Date.now() + Math.floor(Math.random() * 1e6) + nbImport,
        source: `powens:${compte.id}`,
        session_id: session.id,
        type_document: 'releve_bancaire',
        date: lg.date,
        libelle: lg.libelle,
        montant: lg.montant,
        compte_id: prop.compte_id,
        confiance: prop.confiance,
        tiers_id: prop.tiers_id ?? null,
        statut: 'propose',
        ecriture_id: null,
        piece_hash: hash,
        donnees_json: JSON.stringify(lg.donnees_json),
        created_at: new Date().toISOString(),
      });
      nbImport++;
    }
  }
  const releves = await getAll('releves_mensuels');
  const releve = releves.find((r) => r.session_id === session.id);
  if (releve) await recalculerReleveMensuel(releve.id);
  return { session, nb: nbImport, nbDuplicata, periode: `${annee}-${String(mois).padStart(2, '0')}` };
}
