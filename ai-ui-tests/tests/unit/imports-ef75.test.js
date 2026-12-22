import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : stores en mémoire
const stores = {
  sessions_import: [], releve_lignes: [], documents: [],
  sections_analytiques: [], repartitions_analytiques: [], ecritures: [],
};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; const i = stores[s].findIndex((x) => x.id === v.id); if (i >= 0) stores[s][i] = v; else stores[s].push(v); return v.id ?? stores[s].length; },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  listerSessionsAvecStats, piecesDeSession,
  affecterSectionAnalytiquePiece, avisReconnaissancePiece, repartitionPiecePourEcriture,
} from '../../../app/static/js/imports.js';

beforeEach(() => {
  for (const k of Object.keys(stores)) stores[k] = [];
  stores.sections_analytiques.push({ id: 7, code: 'PROJ-A', libelle: 'Projet Alpha', active: true });
});

describe('EF-75 — listing des imports avec % validées', () => {
  it('listerSessionsAvecStats calcule pièces, proposées, validées et %', async () => {
    stores.sessions_import.push(
      { id: 1, type_document: 'facture_achat', source: 'pdf', periode: '2026-03', date: '2026-03-10', created_at: '2026-03-10T10:00:00Z' },
      { id: 2, type_document: 'releve_bancaire', source: 'pdf', periode: '2026-03', date: '2026-03-11', created_at: '2026-03-11T10:00:00Z' },
    );
    stores.releve_lignes.push(
      { id: 11, session_id: 1, document_id: 100, statut: 'valide', montant: 200 },
      { id: 12, session_id: 1, document_id: 100, statut: 'propose', montant: 50 },
      { id: 13, session_id: 1, document_id: 101, statut: 'propose', montant: -30 },
      { id: 14, session_id: 2, document_id: 102, statut: 'valide', montant: 1200 },
    );
    const stats = await listerSessionsAvecStats();
    const s1 = stats.find((s) => s.id === 1);
    const s2 = stats.find((s) => s.id === 2);
    expect(s1.nb_pieces).toBe(2);
    expect(s1.nb_proposees).toBe(3);
    expect(s1.nb_validees).toBe(1);
    expect(s1.pct_validees).toBe(33);
    expect(s2.pct_validees).toBe(100);
    // tri décroissant par date de création
    expect(stats[0].id).toBe(2);
  });

  it('session sans ligne : pct null', async () => {
    stores.sessions_import.push({ id: 9, type_document: 'facture_vente', source: 'pdf', periode: '2026-03', date: '2026-03-01', created_at: '2026-03-01T00:00:00Z' });
    const [s] = await listerSessionsAvecStats();
    expect(s.pct_validees).toBeNull();
    expect(s.nb_pieces).toBe(0);
  });
});

describe('EF-75 — pièces d\u2019une session, analytique et avis de reconnaissance', () => {
  it('piecesDeSession agrège les lignes par document', async () => {
    stores.releve_lignes.push(
      { id: 1, session_id: 5, document_id: 100, montant: 200, statut: 'propose' },
      { id: 2, session_id: 5, document_id: 100, montant: 40, statut: 'propose' },
      { id: 3, session_id: 5, document_id: 101, montant: -240, statut: 'propose' },
      { id: 4, session_id: 6, document_id: 100, montant: 1, statut: 'propose' }, // autre session
    );
    stores.documents.push(
      { id: 100, filename: 'fa-118.pdf', hash: 'abc', fournisseur: 'Fournitures SARL' },
      { id: 101, filename: 'reglement.pdf', hash: 'def', fournisseur: '' },
    );
    const pieces = await piecesDeSession(5);
    expect(pieces).toHaveLength(2);
    const p100 = pieces.find((p) => p.document.id === 100);
    expect(p100.nb_lignes).toBe(2);
    expect(p100.montant_total).toBe(240);
    expect(p100.fournisseur).toBe('Fournitures SARL');
    expect(p100.section_analytique_id).toBeNull();
  });

  it('affecterSectionAnalytiquePiece pose le compte analytique sur la pièce', async () => {
    stores.documents.push({ id: 100, filename: 'fa-118.pdf', hash: 'abc' });
    const r = await affecterSectionAnalytiquePiece(100, 7);
    expect(r.document.section_analytique_id).toBe(7);
    const absent = await affecterSectionAnalytiquePiece(999, 7);
    expect(absent.error).toBeTruthy();
  });

  it('avisReconnaissancePiece valide / à revoir + corrections', async () => {
    stores.documents.push({ id: 100, filename: 'fa-118.pdf', hash: 'abc' });
    const ko = await avisReconnaissancePiece(100, { statut: 'a_revoir', montant_corrige: 240.5, fournisseur_corrige: 'Fournitures bureau SARL' });
    expect(ko.document.reco_statut).toBe('a_revoir');
    expect(ko.document.reco_montant_corrige).toBe(240.5);
    const ok = await avisReconnaissancePiece(100, { statut: 'valide' });
    expect(ok.document.reco_statut).toBe('valide');
    const invalide = await avisReconnaissancePiece(100, { statut: 'xxx' });
    expect(invalide.error).toBeTruthy();
  });

  it('repartitionPiecePourEcriture reprend la section analytique sur l\u2019écriture', async () => {
    stores.documents.push({ id: 100, filename: 'fa-118.pdf', hash: 'abc', section_analytique_id: 7 });
    await repartitionPiecePourEcriture(100, 555);
    expect(stores.repartitions_analytiques).toHaveLength(1);
    expect(stores.repartitions_analytiques[0].ecriture_id).toBe(555);
    expect(stores.repartitions_analytiques[0].section_id).toBe(7);
    // sans section analytique : rien
    await repartitionPiecePourEcriture(101, 556);
    expect(stores.repartitions_analytiques).toHaveLength(1);
  });
});
