// Gestion des tokens saisis UNE SEULE FOIS (persistés en localStorage).
//
// - token_user    : mot de passe de l'utilisateur (header X-Flow-User-Token, annuaire)
// - token_cabinet : token du cabinet (header X-Flow-Cabinet-Token, données)
// - token_client  : token du client choisi (header X-Flow-Api-Key, données)
//
// Changement de tokens UNIQUEMENT par : déconnexion manuelle (clearTokens)
// ou rejet d'authentification par le serveur (401 -> clearTokens + page /login).

const KEY = 'flow.tokens';

export function getTokens() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

export function hasTokens() {
  const t = getTokens();
  return !!(t && t.token_user && t.token_cabinet && t.token_client);
}

export function saveTokens(t) {
  localStorage.setItem(KEY, JSON.stringify(t));
}

export function clearTokens() {
  localStorage.removeItem(KEY);
}

// --- Sessions enregistrées (combo de la page de login) ---
// flow.sessions = [{ name: "Nom cabinet - user", username, token }] où token est le
// token fusionné « [token_cabinet]-[token_user] » saisi au login.
const SESSIONS_KEY = 'flow.sessions';

export function getSessions() {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
  } catch {
    return [];
  }
}

export function upsertSession(name, username, token) {
  const list = getSessions().filter((s) => s.username !== username);
  list.unshift({ name, username, token });
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(list.slice(0, 20)));
}

export function userHeaders() {
  const t = getTokens();
  return t && t.token_user ? { 'X-Flow-User-Token': t.token_user } : {};
}

export function dataHeaders() {
  const t = getTokens();
  if (!t || !t.token_client || !t.token_cabinet) return {};
  return { 'X-Flow-Api-Key': t.token_client, 'X-Flow-Cabinet-Token': t.token_cabinet };
}

export function onUnauthorized() {
  clearTokens();
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    // tuer aussi la session serveur (sinon /login redirige vers /) puis retour à /login
    fetch('/logout', { method: 'POST' })
      .catch(() => {})
      .finally(() => { window.location.href = '/login'; });
  }
}

// Endpoints "data" (vault/sync/EDI/OCR) : paire token_client + token_cabinet.
// Le reste de /api/* (annuaire) : token utilisateur.
const DATA_PREFIXES = ['/api/db', '/api/sync', '/api/history', '/api/restore', '/api/cerfa', '/api/banque', '/api/liasse'];

export function isDataUrl(url) {
  return DATA_PREFIXES.some((p) => url.startsWith(p));
}

// fetch wrapper : attache les bons headers selon l'endpoint et renvoie à la
// page d'authentification si le serveur rejette l'authentification (401).
export async function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}), ...(isDataUrl(url) ? dataHeaders() : userHeaders()) };
  const res = await fetch(url, { ...opts, headers });
  if (res.status === 401) {
    onUnauthorized();
  }
  return res;
}
