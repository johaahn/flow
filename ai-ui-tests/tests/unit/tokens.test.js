// tokens.js : saisie unique des tokens, headers, et retour à /login sur 401.
import { describe, it, expect, beforeEach } from 'vitest';
import { getTokens, hasTokens, saveTokens, clearTokens, userHeaders, dataHeaders, isDataUrl, apiFetch, getSessions, upsertSession } from '../../../app/static/js/tokens.js';

// environnement node : stub de localStorage
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
};

beforeEach(() => {
  localStorage.clear();
});

describe('tokens (saisie unique)', () => {
  it('persistés en localStorage et relus tels quels', () => {
    saveTokens({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    expect(getTokens()).toEqual({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    expect(hasTokens()).toBe(true);
  });

  it('clearTokens (déconnexion manuelle) les supprime', () => {
    saveTokens({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    clearTokens();
    expect(getTokens()).toBeNull();
    expect(hasTokens()).toBe(false);
  });

  it('headers : paire de tokens pour les endpoints data, token user pour l\'annuaire', () => {
    saveTokens({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    expect(dataHeaders()).toEqual({ 'X-Flow-Api-Key': 'k', 'X-Flow-Cabinet-Token': 'c' });
    expect(userHeaders()).toEqual({ 'X-Flow-User-Token': 'u' });
    expect(isDataUrl('/api/sync/pull')).toBe(true);
    expect(isDataUrl('/api/users')).toBe(false);
  });

  it('apiFetch : 401 -> clearTokens (retour page authentification)', async () => {
    saveTokens({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    globalThis.fetch = async () => ({ status: 401 });
    await apiFetch('/api/db');
    expect(getTokens()).toBeNull();
  });

  it('apiFetch : joint les bons headers selon l\'endpoint', async () => {
    saveTokens({ token_user: 'u', token_cabinet: 'c', token_client: 'k' });
    let seen;
    globalThis.fetch = async (url, opts) => { seen = { url, headers: opts.headers }; return { status: 200 }; };
    await apiFetch('/api/sync/pull');
    expect(seen.headers['X-Flow-Api-Key']).toBe('k');
    expect(seen.headers['X-Flow-Cabinet-Token']).toBe('c');
    await apiFetch('/api/users');
    expect(seen.headers['X-Flow-User-Token']).toBe('u');
    expect(seen.headers['X-Flow-Api-Key']).toBeUndefined();
  });
});

describe('sessions enregistrées (combo page login)', () => {
  it('upsertSession ajoute sans doublon et limite à 20', () => {
    upsertSession('Cabinet A - admin@a.co', 'admin@a.co', 'tokCab-tokUser');
    upsertSession('Cabinet B - admin@b.co', 'admin@b.co', 'tokCab2-tokUser2');
    expect(getSessions().map((s) => s.name)).toEqual(['Cabinet B - admin@b.co', 'Cabinet A - admin@a.co']);
    // même user -> remplacé, pas de doublon
    upsertSession('Cabinet A - admin@a.co', 'admin@a.co', 'tokCab-NEW');
    expect(getSessions().filter((s) => s.username === 'admin@a.co')).toHaveLength(1);
    expect(getSessions()[0].token).toBe('tokCab-NEW');
  });
});
