// EF-49 — client TELEDEC marque blanche, côté navigateur.
// Toutes les URLs sont injectables (tests/mock) ; en prod : auth via le serveur Flow
// (POST /api/teledec/token, échange client_credentials), API directe navigateur → TELEDEC.

export const TDC_STATES = [
  'NotCompleted', 'ReadyToBeSent', 'Sent', 'CompleteWithErrors',
  'CompleteWithWarnings', 'OK', 'Accepted', 'ERREUR', 'Rejected',
];

const OK_STATES = ['OK', 'Accepted'];
const ERR_STATES = ['ERREUR', 'Rejected', 'CompleteWithErrors'];

// Normalise un résultat TELEDEC (statut + compte-rendu) en { ok, status, errors[] }.
// Couvre tous les motifs d'échec : états TELEDEC, erreurs DGFiP (declarationErreurs /
// compteRendus), et erreurs de transport (réseau, HTTP 401/5xx, timeout).
export function normalizeOutcome({ status, compteRendus, declarationErreurs, transportError, httpStatus }) {
  const errors = [];
  if (transportError) errors.push(`transport: ${transportError}`);
  if (httpStatus === 401) errors.push('auth: jeton expiré ou refusé (401) — réauthentification nécessaire');
  if (httpStatus && httpStatus >= 500) errors.push(`serveur TELEDEC indisponible (HTTP ${httpStatus})`);
  if (httpStatus === 404) return { ok: false, status: 'NotCompleted', errors: [] };
  if (declarationErreurs) {
    for (const e of declarationErreurs) errors.push(`DGFiP: ${typeof e === 'string' ? e : e.message || e.code || JSON.stringify(e)}`);
  }
  if (compteRendus) {
    for (const cr of compteRendus) {
      if (cr.erreurs && cr.erreurs.length) errors.push(...cr.erreurs.map((e) => `compte-rendu: ${e}`));
    }
  }
  if (ERR_STATES.includes(status)) {
    if (!errors.length) errors.push(`déclaration rejetée par TELEDEC (état ${status})`);
    return { ok: false, status, errors };
  }
  if (status === 'CompleteWithWarnings') return { ok: true, status, errors: errors.length ? errors : ['avertissements TELEDEC'] };
  return { ok: OK_STATES.includes(status), status, errors };
}

export function createTeledecClient({ authUrl, apiUrl, tokenProvider, fetchImpl, now } = {}) {
  const _fetch = fetchImpl || ((...a) => fetch(...a));
  let cachedToken = null;
  let tokenExpiry = 0;

  async function getToken() {
    if (cachedToken && (now ? now() : Date.now()) < tokenExpiry) return cachedToken;
    const res = await _fetch(authUrl || '/api/teledec/token', { method: 'POST' });
    if (!res.ok) throw new Error(`auth HTTP ${res.status}`);
    const body = await res.json();
    cachedToken = body.access_token;
    tokenExpiry = (now ? now() : Date.now()) + (body.expires_in - 60) * 1000;
    return cachedToken;
  }

  async function call(path, { method = 'GET', body } = {}) {
    const token = await getToken();
    let res;
    try {
      res = await _fetch(`${apiUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      return { transportError: e.message };
    }
    if (res.status === 401) {
      cachedToken = null; // re-essaie une fois avec un nouveau jeton
      return call(path, { method, body });
    }
    const json = await res.json().catch(() => ({}));
    return { httpStatus: res.status, ...json };
  }

  return {
    getToken,
    async submitMarqueBlanche(payload) {
      const r = await call('/service/declaration-marque-blanche', { method: 'POST', body: payload });
      if (r.transportError || (r.httpStatus && r.httpStatus >= 400)) {
        return normalizeOutcome({ transportError: r.transportError, httpStatus: r.httpStatus, declarationErreurs: r.declarationErreurs });
      }
      return { ok: true, reference: r.reference || r.id || null, status: 'Sent', errors: [] };
    },
    async getStatus(form) {
      const r = await call(`/service/declaration-status?formulaire=${encodeURIComponent(form)}`);
      return normalizeOutcome({ status: r.statut || r.status, httpStatus: r.httpStatus, compteRendus: r.compteRendus, declarationErreurs: r.declarationErreurs, transportError: r.transportError });
    },
    async listDeclarations() {
      const r = await call('/service/declarations');
      return r.declarations || [];
    },
  };
}
