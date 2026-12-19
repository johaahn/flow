// MVP rôle client (EF-57) — connecteur banque Powens, 100 % côté client, zéro
// connaissance serveur (même modèle que SuperPDP EF-34). RÈGLE DE SÉCURITÉ :
// le scope OAuth demandé est UNIQUEMENT AIS (« accounts transactions ») —
// JAMAIS « payments » : le consentement bancaire n'offre donc aucune initiation
// de paiement, et la banque bloque toute tentative PIS sur ce token. Flow ne
// pousse aucun paiement via Powens (les virements sont préparés en pain.001
// local et soumis via le propre canal de la banque du client, EF-56).

import { getAll, put } from './db-local.js';
import { rapprocher } from './rapprochement.js';

export const POWENS_DEFAULT_BASE = 'https://api.powens.com';
export const CONFIG_ID = 'powens';
// Scope AIS read-only — la seule barrière technique : aucun scope PIS demandé.
export const SCOPE_AIS_ONLY = 'accounts transactions';

// --- Configuration (credentials locaux chiffrés dans le blob de synchro) ---

export async function getConfig() {
  const tous = await getAll('banque_powens');
  return tous.find((c) => c.id === CONFIG_ID) || null;
}

export async function saveConfig({ base_url, client_id, client_secret, redirect_uri }) {
  if (!base_url || !client_id || !client_secret || !redirect_uri) {
    return { error: 'base_url, client_id, client_secret et redirect_uri sont requis' };
  }
  await put('banque_powens', {
    id: CONFIG_ID,
    provider: 'powens',
    base_url: base_url.replace(/\/+$/, ''),
    client_id,
    client_secret,
    redirect_uri,
    scope: SCOPE_AIS_ONLY,
    access_token: null,
    comptes: [],
    dernier_sync: null,
    updated_at: new Date().toISOString(),
  });
  return { ok: true };
}

// --- OAuth (fetch injectable pour les tests) ---

// V-BNQ-1 : l'URL d'autorisation ne doit contenir QUE le scope AIS — jamais « payments ».
export function buildAuthorizeUrl(cfg, state) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.client_id,
    redirect_uri: cfg.redirect_uri,
    scope: SCOPE_AIS_ONLY, // AIS read-only : pas de scope PIS
    state: state || 'flow',
  });
  return `${cfg.base_url}/oauth/authorize?${params}`;
}

export function scopeEstAISOnly(url) {
  const scope = new URL(url).searchParams.get('scope') || '';
  return scope.split(/\s+/).includes('accounts') && scope.split(/\s+/).includes('transactions')
    && !scope.split(/\s+/).includes('payments');
}

export async function echangerCode(cfg, code, fetchImpl = fetch) {
  const res = await fetchImpl(`${cfg.base_url}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.client_id,
      client_secret: cfg.client_secret,
      redirect_uri: cfg.redirect_uri,
      code,
    }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) {
    throw new Error(body.error || `Échec échange de code Powens (${res.status})`);
  }
  return body.access_token;
}

export async function listerComptes(cfg, token, fetchImpl = fetch) {
  const res = await fetchImpl(`${cfg.base_url}/ais/accounts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `Powens /accounts en erreur (${res.status})`);
  return body.accounts || body.data || [];
}

export async function listerTransactions(cfg, token, compteId, { from = null, to = null } = {}, fetchImpl = fetch) {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const res = await fetchImpl(`${cfg.base_url}/ais/accounts/${encodeURIComponent(compteId)}/transactions?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `Powens /transactions en erreur (${res.status})`);
  return body.transactions || body.data || [];
}

// --- Sync complète : comptes + soldes + transactions -> store banque_powens ---

export async function synchroniserBanque(cfg, fetchImpl = fetch) {
  if (!cfg) return { error: 'Connecteur Powens non configuré' };
  if (!cfg.access_token) return { error: 'Non connecté (échanger le code OAuth d\'abord)' };
  const comptes = await listerComptes(cfg, cfg.access_token, fetchImpl);
  const unJour = 90 * 86400000;
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - unJour).toISOString().slice(0, 10);
  const synced = [];
  for (const c of comptes) {
    const transactions = await listerTransactions(cfg, cfg.access_token, c.id, { from, to }, fetchImpl);
    synced.push({
      id: c.id,
      iban_masque: maskIban(c.iban || c.number || ''),
      banque: c.bank_name || c.bank || '',
      solde: Number(c.balance ?? c.solde ?? 0) || 0,
      transactions: transactions.map((t) => ({
        id: t.id,
        date: String(t.date || '').slice(0, 10),
        libelle: t.label || t.libelle || '',
        montant: Number(t.amount ?? t.montant) || 0,
      })),
    });
  }
  const row = { ...cfg, comptes: synced, dernier_sync: new Date().toISOString() };
  await put('banque_powens', row);
  return { ok: true, nbComptes: synced.length, nbTransactions: synced.reduce((s, c) => s + c.transactions.length, 0) };
}

export function maskIban(iban) {
  const digits = String(iban || '').replace(/\s+/g, '');
  if (digits.length < 8) return '****';
  return `${digits.slice(0, 4)} **** **** ${digits.slice(-4)}`;
}

// --- Rapprochement banque live <-> écritures 512* (réutilise rapprochement.js) ---

// Adapte les transactions Powens au format des lignes de relevé attendu par
// rapprocher() (statut valide, montant signé) puis rapproche avec les écritures.
export function rapprochementPowens(transactions, ecritures, comptes) {
  const lignes = (transactions || []).map((t) => ({
    id: `powens:${t.id}`,
    date: t.date,
    libelle: t.libelle,
    montant: t.montant,
    statut: 'valide',
  }));
  return rapprocher(lignes, ecritures, comptes);
}

export async function enregistrerConnexion(cfg, accessToken) {
  const row = { ...cfg, access_token: accessToken, updated_at: new Date().toISOString() };
  await put('banque_powens', row);
  return { ok: true };
}
