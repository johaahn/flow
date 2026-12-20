// EF-53 : tests de llm-ecritures.js (génération LLM pur côté client) — API mockée.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; if (v.id == null) v.id = stores[s].length + 1; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import { parseReponseLlm, genererEcritures } from '../../../app/static/js/llm-ecritures.js';
import { buildSystemPrompt, SKILLS } from '../../../app/static/js/llm-skills.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
});

describe('parseReponseLlm', () => {
  it('parse un JSON noyé dans du texte', () => {
    const rep = parseReponseLlm('Voici : {"date_retenue": "2026-03-15", "actions": []} fin');
    expect(rep.date_retenue).toBe('2026-03-15');
    expect(rep.actions).toEqual([]);
  });
  it('rejette une réponse sans actions', () => {
    expect(() => parseReponseLlm('{"date_retenue": "2026-03-15"}')).toThrow('actions');
    expect(() => parseReponseLlm('pas de json')).toThrow();
  });
});

describe('buildSystemPrompt (skills)', () => {
  it('contient les consignes clés et le flag historique', () => {
    const p = buildSystemPrompt({ type_document: 'facture', avecHistorique: true });
    expect(p).toContain('TVA déductible');
    expect(p).toContain('historique');
    expect(p).toContain('insert_tiers');
    const p2 = buildSystemPrompt({ avecHistorique: false });
    expect(p2).toContain("Aucun historique");
    expect(SKILLS.length).toBeGreaterThan(5);
  });
});

describe('genererEcritures (API mockée)', () => {
  it('appelle l\'API, parse les actions et crée la proposition', async () => {
    const reponseLlm = JSON.stringify({
      date_retenue: '2026-03-15',
      actions: [
        { op: 'insert_tiers', data: { type: 'fournisseur', nom: 'FOURNISSEUR X', siret: '12345678901234', adresse: { ville: 'Paris', pays: 'FR' } }, justification: 'tiers facture', depend_de: [] },
        { op: 'insert_ecriture', data: { date: '2026-03-15', journal: 'AC', compte: '401000', libelle: 'FACT001', debit: 0, credit: 140, piece_ref: 'FACT001' }, justification: 'écriture', depend_de: [] },
      ],
    });
    const fetchImpl = vi.fn(async (url, opts) => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: reponseLlm } }] }),
    }));
    const res = await genererEcritures({
      nom: 'FACT001.pdf', texteOcr: 'FACTURE N FACT001 Total TTC : 140,00 EUR',
      typeDoc: 'facture', apiKey: 'test-key', fetchImpl,
      historiqueFec: null, session_id: 's1',
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.messages[0].content[0].text).toContain('comptable expert');
    expect(res.date_retenue).toBe('2026-03-15');
    expect(res.actions).toHaveLength(2);
    const props = stores.actions_proposees || [];
    expect(props).toHaveLength(1);
    expect(props[0].actions.map((a) => a.op)).toEqual(['insert_tiers', 'insert_ecriture']);
  });

  it('passe l\'historique au LLM quand fourni (pass avec apprentissage)', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"date_retenue":"2026-03-15","actions":[]}' } }] }),
    }));
    await genererEcritures({
      nom: 'FACT001.pdf', texteOcr: '...', apiKey: 'k', fetchImpl,
      historiqueFec: 'JournalCode\t...\nAC\tAchats\t...', session_id: 's2',
    });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    const textes = body.messages[0].content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    expect(textes).toContain('HISTORIQUE');
  });

  it('refuse sans clé API', async () => {
    await expect(genererEcritures({ nom: 'x.pdf', apiKey: '' })).rejects.toThrow('Clé API');
  });
});
