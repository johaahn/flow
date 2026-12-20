// Journal des actions (commits) côté client web : chaîne de hash SHA-1 style git,
// même format que le sync_log du store Electron (sha1(prev|ts|op|data)).

import { describe, it, expect } from 'vitest';
import { chainActionHash } from '../../../app/static/js/db-local.js';
import { sha1Hex } from '../../../app/static/js/crypto-client.js';

describe('sync_log web — chaîne de commits', () => {
  it('chainActionHash est déterministe et chaîné (prev|ts|op|data)', async () => {
    const h1 = await sha1Hex(chainActionHash('', 't1', 'insert_ecriture', { id: 1, libelle: 'A' }));
    const h1b = await sha1Hex(chainActionHash('', 't1', 'insert_ecriture', { id: 1, libelle: 'A' }));
    expect(h1).toBe(h1b); // déterministe
    expect(h1).toHaveLength(40); // SHA-1 hex
    const h2 = await sha1Hex(chainActionHash(h1, 't2', 'update_ecriture', { id: 1, libelle: 'B' }));
    expect(h2).not.toBe(h1); // chaîné : dépend du hash précédent
    // même contenu, ts différent -> hash différent
    const h1c = await sha1Hex(chainActionHash('', 't9', 'insert_ecriture', { id: 1, libelle: 'A' }));
    expect(h1c).not.toBe(h1);
  });

  it('format identique au store Electron (sha1(prev|ts|op|JSON.stringify(data)))', async () => {
    // Electron: createHash('sha1').update(`${prev}|${ts}|${op}|${JSON.stringify(data)}`)
    const prev = 'abc123';
    const ts = '2026-12-21T10:00:00.000Z';
    const op = 'delete_ecriture';
    const data = { id: 42 };
    const web = await sha1Hex(chainActionHash(prev, ts, op, data));
    const node = await import('node:crypto').then(({ createHash }) =>
      createHash('sha1').update(`${prev}|${ts}|${op}|${JSON.stringify(data)}`, 'utf8').digest('hex'));
    expect(web).toBe(node);
  });
});
