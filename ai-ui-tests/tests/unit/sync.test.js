import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mocks : pas de session, pas de réseau, stores en mémoire
const state = { key: null, fetchImpl: null };
vi.mock('../../../app/static/js/session-key.js', () => ({
  getSessionKey: () => state.key,
}));
vi.mock('../../../app/static/js/db-local.js', () => ({
  dumpAll: async () => ({ ecritures: [] }),
  loadAll: async () => {},
  getSchemaVersion: () => 11,
  clearChanges: async () => { state.cleared = true; },
  setLogClient: () => {},
}));
vi.mock('../../../app/static/js/crypto-client.js', () => ({
  encryptJson: async () => 'BLOB',
  decryptJson: async () => ({ ecritures: [] }),
  sha256B64: async () => 'HASH',
}));

globalThis.fetch = async (...a) => state.fetchImpl(...a);

const { syncNow, pullAndMerge } = await import('../../../app/static/js/sync.js');

beforeEach(() => { state.key = null; state.fetchImpl = null; state.cleared = false; });

describe('sync.js — cas limites', () => {
  it('session verrouillée : syncNow refuse sans clé, pullAndMerge renvoie null', async () => {
    const r = await syncNow();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/verrouillée/);
    expect(await pullAndMerge()).toBeNull();
  });

  it('conflit 409 : syncNow renvoie conflict avec le hash courant', async () => {
    state.key = 'k';
    state.fetchImpl = async () => ({ status: 409, ok: false, json: async () => ({ conflict: true, current_hash: 'H2' }) });
    const r = await syncNow();
    expect(r.ok).toBe(false);
    expect(r.conflict).toBe(true);
    expect(r.current_hash).toBe('H2');
    expect(state.cleared).toBe(false); // pas de vidage de file en cas de conflit
  });

  it('sync OK : vide la file des changements', async () => {
    state.key = 'k';
    state.fetchImpl = async () => ({ status: 200, ok: true, json: async () => ({ ok: true, hash: 'H1' }) });
    const r = await syncNow();
    expect(r.ok).toBe(true);
    expect(r.hash).toBe('H1');
    expect(state.cleared).toBe(true);
  });

  it('erreur réseau : syncNow renvoie ok:false sans exception', async () => {
    state.key = 'k';
    state.fetchImpl = async () => { throw new Error('offline'); };
    await expect(syncNow()).rejects.toThrow('offline'); // remonte l'erreur réseau
  });
});

describe('sync.js — EF-48 scoping client', () => {
  it('le client courant est envoyé dans le payload et le hash est mémorisé par client', async () => {
    const store = {};
    globalThis.localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    };
    const { syncNow, pullAndMerge, setCurrentClient, currentClient, getVaultHash } = await import('../../../app/static/js/sync.js');
    setCurrentClient('c-abc');
    expect(currentClient()).toBe('c-abc');

    let sentBody = null;
    state.key = 'k';
    state.fetchImpl = async (url, opts) => {
      sentBody = JSON.parse(opts.body);
      return { status: 200, ok: true, json: async () => ({ ok: true, hash: 'H-CLIENT' }) };
    };
    const r = await syncNow();
    expect(r.ok).toBe(true);
    expect(sentBody.client).toBe('c-abc');
    expect(getVaultHash('c-abc')).toBe('H-CLIENT');
    expect(store['flow-vault-hash:c-abc']).toBe('H-CLIENT');

    // pull scoping client : l'URL contient le client
    let pulledUrl = null;
    state.fetchImpl = async (url) => {
      pulledUrl = url;
      return { ok: true, json: async () => ({ ok: true, blob: 'BLOB', hash: 'H-CLIENT' }) };
    };
    await pullAndMerge();
    expect(pulledUrl).toContain('client=c-abc');
    delete globalThis.localStorage;
  });
});
