import { describe, it, expect } from 'vitest';

const { normalizeOutcome, createTeledecClient, TDC_STATES } = await import('../../../app/static/js/teledec-client.js');

describe('teledec-client — normalizeOutcome : tous les motifs d\'échec', () => {
  it('états OK', () => {
    expect(normalizeOutcome({ status: 'OK' }).ok).toBe(true);
    expect(normalizeOutcome({ status: 'Accepted' }).ok).toBe(true);
  });
  it('états erreur TELEDEC', () => {
    for (const s of ['ERREUR', 'Rejected']) {
      const r = normalizeOutcome({ status: s });
      expect(r.ok).toBe(false);
      expect(r.errors[0]).toContain(s);
    }
  });
  it('erreurs DGFiP (declarationErreurs)', () => {
    const r = normalizeOutcome({ status: 'ERREUR', declarationErreurs: [{ code: 'X01', message: 'Case 08 incohérente' }] });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('Case 08 incohérente');
  });
  it('erreurs compte-rendu', () => {
    const r = normalizeOutcome({ status: 'CompleteWithErrors', compteRendus: [{ erreurs: ['total CA3 faux'] }] });
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('total CA3 faux');
  });
  it('404 = pas encore de déclaration', () => {
    expect(normalizeOutcome({ httpStatus: 404 })).toEqual({ ok: false, status: 'NotCompleted', errors: [] });
  });
  it('erreurs de transport', () => {
    expect(normalizeOutcome({ transportError: 'Failed to fetch' }).errors[0]).toContain('transport');
    expect(normalizeOutcome({ httpStatus: 401 }).errors.join(' ')).toContain('401');
    expect(normalizeOutcome({ httpStatus: 503 }).errors.join(' ')).toContain('503');
  });
  it('tous les états TELEDEC couverts', () => {
    expect(TDC_STATES.length).toBe(9);
  });
});

describe('teledec-client — appels mockés', () => {
  const mk = (responses) => {
    let calls = [];
    const fetchImpl = async (url, opts) => {
      calls.push({ url, opts });
      const r = responses.find((x) => url.includes(x.match)) || { status: 200, body: {} };
      return { ok: r.status < 400, status: r.status, json: async () => r.body };
    };
    return { fetchImpl, calls };
  };

  it('submit marque blanche → référence', async () => {
    const { fetchImpl, calls } = mk([
      { match: '/api/teledec/token', status: 200, body: { access_token: 'T', expires_in: 3600 } },
      { match: 'declaration-marque-blanche', status: 201, body: { reference: 'REF-1' } },
    ]);
    const c = createTeledecClient({ apiUrl: 'https://app.teledec.fr', fetchImpl });
    const r = await c.submitMarqueBlanche({ bloc: '3310CA3' });
    expect(r.ok).toBe(true);
    expect(r.reference).toBe('REF-1');
    expect(calls[1].opts.headers.Authorization).toBe('Bearer T');
  });

  it('statut avec erreur DGFiP remonte les erreurs', async () => {
    const { fetchImpl } = mk([
      { match: '/api/teledec/token', status: 200, body: { access_token: 'T', expires_in: 3600 } },
      { match: 'declaration-status', status: 200, body: { statut: 'ERREUR', declarationErreurs: ['case 20 > case 08'] } },
    ]);
    const c = createTeledecClient({ apiUrl: 'https://app.teledec.fr', fetchImpl });
    const r = await c.getStatus('3310CA3');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('case 20');
  });

  it('transport down → erreur transport', async () => {
    const fetchImpl = async (url) => {
      if (url.includes('/api/teledec/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'T', expires_in: 3600 }) };
      throw new Error('Failed to fetch');
    };
    const c = createTeledecClient({ apiUrl: 'https://app.teledec.fr', fetchImpl });
    const r = await c.getStatus('DAS2');
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('transport');
  });
});
