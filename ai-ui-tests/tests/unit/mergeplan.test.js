import { describe, it, expect, vi } from 'vitest';

// mergeplan.js est un module à état interne : on le réimporte frais à chaque test.
async function freshMerge() {
  vi.resetModules();
  return import('../../../app/static/js/mergeplan.js');
}

describe('EF-47 — planification des fusions (mergeplan.js)', () => {
  it('hors travail en cours, requestMerge exécute la fusion immédiatement', async () => {
    const m = await freshMerge();
    let calls = 0;
    m.setMergeFn(async (cause) => { calls++; return { hash: 'h1' }; });
    const r = await m.requestMerge('sse');
    expect(r.merged).toBe(true);
    expect(calls).toBe(1);
    expect(m.mergeState().serverAhead).toBe(false);
  });

  it('pendant un travail en cours, la fusion est différée puis exécutée à la fin', async () => {
    const m = await freshMerge();
    let calls = 0;
    m.setMergeFn(async () => { calls++; });
    m.beginWork();
    m.setServerAhead(true);
    const r1 = await m.requestMerge('sse');
    expect(r1.deferred).toBe(true);
    expect(calls).toBe(0);
    m.endWork();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
    expect(m.mergeState().busyCount).toBe(0);
  });

  it('beginWork/endWork imbriqués : la fusion attend la fin de TOUT le travail', async () => {
    const m = await freshMerge();
    let calls = 0;
    m.setMergeFn(async () => { calls++; });
    m.beginWork();
    m.beginWork();
    await m.requestMerge('auth');
    m.endWork();
    expect(calls).toBe(0);
    m.endWork();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
  });

  it('asWork bloque la fusion pendant fn, puis la déclenche si en attente', async () => {
    const m = await freshMerge();
    let calls = 0;
    m.setMergeFn(async () => { calls++; });
    let resolveFn;
    const p = m.asWork(() => new Promise((r) => { resolveFn = r; }));
    await m.requestMerge('sse');
    expect(calls).toBe(0);
    expect(m.mergeState().mergePending).toBe(true);
    resolveFn();
    await p;
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
  });

  it('état exposé aux abonnés (badge UI)', async () => {
    const m = await freshMerge();
    const seen = [];
    m.onMergeState((st) => seen.push({ ...st }));
    m.setServerAhead(true);
    expect(seen.at(-1).serverAhead).toBe(true);
  });
});
