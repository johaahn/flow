// Tests unitaires MVP client — messagerie expert <-> client (EF-60, V-MSG-1/2).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));
vi.mock('../../../app/static/js/bus.js', () => ({ notifyChanged: () => {}, onRemoteChange: () => {} }));

import { envoyerMessage, listerMessages, marquerLus, nonLus } from '../../../app/static/js/messages.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.messages = [];
});

describe('EF-60 messagerie', () => {
  it('envoie et liste les messages par client, triés par date', async () => {
    await envoyerMessage({ client_id: 'c1', from_role: 'expert', body: 'Bonjour' });
    await envoyerMessage({ client_id: 'c1', from_role: 'client', body: 'Bonjour !', doc_id: 42 });
    await envoyerMessage({ client_id: 'c2', from_role: 'expert', body: 'Autre client' });
    const msgs = await listerMessages('c1');
    expect(msgs).toHaveLength(2);
    expect(msgs[1].doc_id).toBe(42); // commentaire attaché à un document (V-MSG-2)
    expect(await listerMessages('c1', { doc_id: 42 })).toHaveLength(1);
  });
  it('rejette un message vide ou un rôle invalide', async () => {
    expect((await envoyerMessage({ from_role: 'client', body: '  ' })).error).toMatch(/vide/);
    expect((await envoyerMessage({ from_role: 'admin', body: 'x' })).error).toMatch(/rôle/);
  });
  it('compte les non-lus et marque lus', async () => {
    await envoyerMessage({ client_id: 'c1', from_role: 'client', body: 'A' });
    await envoyerMessage({ client_id: 'c1', from_role: 'client', body: 'B' });
    expect(await nonLus('c1', 'expert')).toBe(2);
    const r = await marquerLus('c1', 'expert');
    expect(r.nb).toBe(2);
    expect(await nonLus('c1', 'expert')).toBe(0);
  });
});
