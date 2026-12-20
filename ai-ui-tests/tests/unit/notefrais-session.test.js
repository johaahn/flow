// Tests unitaires — notes de frais « session » du salarié (EF-67/68/69/70).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => {
    stores[s] = stores[s] || [];
    if (v.id == null) v.id = Date.now() + Math.floor(Math.random() * 1e6); // keyPath autoIncrement
    const i = stores[s].findIndex((x) => x.id === v.id);
    if (i >= 0) stores[s][i] = v; else stores[s].push(v);
    return v.id;
  },
  del: async (s, id) => { stores[s] = (stores[s] || []).filter((x) => x.id !== id); },
}));

import {
  creerSession, listerSessionsSalarie, listerSessions, getSession,
  ajouterLigne, modifierLigne, supprimerLigne, soumettreSession,
  approuverSession, refuserSession, marquerTraitee,
  joindrePiece, getPiece,
  getConfigNF, saveConfigNF, calculerForfait,
} from '../../../app/static/js/notefrais-session.js';
import { pdfNoteFrais } from '../../../app/static/js/notefrais-pdf.js';

const fakeFile = (name, type, contenu = 'CONTENU') => ({
  name, type,
  arrayBuffer: async () => new TextEncoder().encode(contenu).buffer,
});

// PNG minimal 8 bits RGB (parsePng ne vérifie pas les CRC).
function fakePng(w, h) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  const chunk = (type, data) => {
    const b = new Uint8Array(12 + data.length);
    b[0] = (data.length >>> 24) & 255; b[1] = (data.length >>> 16) & 255; b[2] = (data.length >>> 8) & 255; b[3] = data.length & 255;
    for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    b.set(data, 8);
    return b;
  };
  const ihdr = new Uint8Array(13);
  ihdr[0] = (w >>> 24) & 255; ihdr[1] = (w >>> 16) & 255; ihdr[2] = (w >>> 8) & 255; ihdr[3] = w & 255;
  ihdr[4] = (h >>> 24) & 255; ihdr[5] = (h >>> 16) & 255; ihdr[6] = (h >>> 8) & 255; ihdr[7] = h & 255;
  ihdr[8] = 8; ihdr[9] = 2;
  const parts = [new Uint8Array(sig), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array([1, 2, 3])), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.comptes = [
    { id: 1, numero: '625100', libelle: 'Voyages et déplacements' },
    { id: 2, numero: '625400', libelle: 'Frais de repas' },
    { id: 3, numero: '445660', libelle: 'TVA récupérable' },
    { id: 4, numero: '421000', libelle: 'Rémunérations' },
  ];
  stores.journaux = [{ id: 10, code: 'ACH' }];
  stores.tiers = [{ id: 7, type: 'salarie', nom: 'Jean', compte_aux: '421000' }];
  stores.sections_analytiques = [{ id: 50, code: 'PROJ1', libelle: 'Projet 1', type: 'projet', active: true }];
});

describe('EF-67 — sessions : uniquement celles du salarié', () => {
  it('listerSessionsSalarie ne retourne que les siennes', async () => {
    await creerSession({ user_id: 'jean@x.fr', tiers_id: 7, titre: 'Juin' });
    await creerSession({ user_id: 'marie@x.fr', tiers_id: null, titre: 'Mai' });
    const miennes = await listerSessionsSalarie('jean@x.fr');
    expect(miennes).toHaveLength(1);
    expect(miennes[0].titre).toBe('Juin');
    expect((await listerSessions({})).length).toBe(2);
  });
});

describe('EF-68 — lignes HT/TTC éditables, indication, compte analytique', () => {
  it('ajoute/modifie/supprime des lignes et recalcule les totaux', async () => {
    const { session } = await creerSession({ user_id: 'jean@x.fr', tiers_id: 7 });
    const r = await ajouterLigne(session.id, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20 });
    const ligne = r.ligne;
    expect(ligne.id).toBeTruthy();
    const m = await modifierLigne(session.id, ligne.id, { montant_ht: 20, montant_ttc: 24, indication: 'trajet du 23/05 et 24/05', section_analytique_id: 50 });
    expect(m.ligne.montant_ttc).toBe(24);
    expect(m.ligne.indication).toMatch(/23\/05/);
    expect(m.ligne.section_analytique_id).toBe(50);
    const s = await getSession(session.id);
    expect(s.total_ttc).toBe(24);
    await supprimerLigne(session.id, ligne.id);
    expect((await getSession(session.id)).lignes).toHaveLength(0);
  });

  it('forfaits km et panier calculés depuis la config (EF-70)', async () => {
    await saveConfigNF({ bareme_km: [{ cv: '5 CV', eur_km: 0.70 }], panier_repas_ht: 15, panier_repas_tva: 10 });
    const cfg = await getConfigNF();
    expect(cfg.bareme_km[0].eur_km).toBe(0.7);
    const km = calculerForfait('km', { km: 100, cv: '5 CV' }, cfg);
    expect(km.montant_ht).toBe(70);
    expect(km.montant_ttc).toBe(70); // IK non soumises à TVA
    expect(km.tva_taux).toBe(0);
    const panier = calculerForfait('panier', { nb: 2 }, cfg);
    expect(panier.montant_ht).toBe(30);
    expect(panier.montant_ttc).toBe(33); // 30 + 10 %
  });

  it('pièce justificative conservée (PDF/PNG/JPEG), anti-doublon, type refusé (V-NF-1)', async () => {
    const { session } = await creerSession({ user_id: 'jean@x.fr', tiers_id: 7 });
    const { ligne } = await ajouterLigne(session.id, { type: 'justificatif', categorie: 'restaurant', montant_ht: 30, montant_ttc: 33, tva_taux: 10 });
    const r = await joindrePiece(session.id, ligne.id, fakeFile('ticket.pdf', 'application/pdf', 'PDF-123'));
    expect(r.piece).toBeTruthy();
    expect(r.ligne.piece_id).toBe(r.piece.id);
    // relisible tout au long de la note
    const relue = await getPiece(r.piece.id);
    expect(new TextDecoder().decode(relue.bytes)).toBe('PDF-123');
    // doublon hash
    const d = await joindrePiece(session.id, ligne.id, fakeFile('ticket2.pdf', 'application/pdf', 'PDF-123'));
    expect(d.error).toMatch(/doublon/);
    // type non pris en charge
    const bad = await joindrePiece(session.id, ligne.id, fakeFile('notes.txt', 'text/plain'));
    expect(bad.error).toMatch(/PDF, PNG, JPEG/);
  });
});

describe('EF-69 — workflow soumission → approbation → compta', () => {
  async function sessionAvecLignes() {
    const { session } = await creerSession({ user_id: 'jean@x.fr', tiers_id: 7, titre: 'Mai 2026' });
    const l1 = (await ajouterLigne(session.id, { type: 'justificatif', categorie: 'peage', date: '2026-05-23', montant_ht: 10, montant_ttc: 12, tva_taux: 20, indication: 'trajet du 23/05 et 24/05', section_analytique_id: 50 })).ligne;
    const l2 = (await ajouterLigne(session.id, { type: 'panier', categorie: 'panier', date: '2026-05-24', montant_ht: 15, montant_ttc: 16.5, tva_taux: 10 })).ligne;
    return { session, l1, l2 };
  }

  it('soumet : une proposition d\'écriture PAR LIGNE avec indication + analytique + note_frais_id (V-WF-2)', async () => {
    const { session } = await sessionAvecLignes();
    const r = await soumettreSession(session.id);
    expect(r.session.statut).toBe('soumis');
    expect(r.nbPropositions).toBe(2);
    const props = stores.actions_proposees.filter((p) => p.session_id === `nf:${session.id}`);
    expect(props).toHaveLength(2);
    const lignes = (await getSession(session.id)).lignes;
    const prop1 = props.find((p) => p.groupe_id === `nf:${session.id}:${lignes[0].id}`);
    const ops = prop1.actions.map((a) => a.op);
    expect(ops).toEqual(['insert_ecriture', 'insert_ecriture', 'insert_ecriture']); // charge + TVA + crédit
    const charge = prop1.actions[0].data;
    expect(charge.compte_id).toBe(1); // 6251 déplacements
    expect(charge.debit).toBe(10);
    expect(charge.libelle).toMatch(/trajet du 23\/05 et 24\/05/);
    expect(charge.commentaire).toBe('trajet du 23/05 et 24/05'); // indication = commentaire de l'écriture
    expect(charge.section_analytique_id).toBe(50);
    expect(charge.note_frais_id).toBe(session.id);
    expect(charge.piece_ref).toBe(`nf:${session.id}:${prop1.groupe_id.split(':').pop()}`);
    const credit = prop1.actions[2].data;
    expect(credit.credit).toBe(12);
    expect(credit.compte_id).toBe(4); // 421 via compte_aux du tiers
    // verrou : plus de modification après soumission
    const m = await modifierLigne(session.id, (await getSession(session.id)).lignes[0].id, { montant_ttc: 99 });
    expect(m.error).toMatch(/soumise/);
  });

  it('refuse la soumission si une ligne n\'a pas de montant TTC', async () => {
    const { session } = await creerSession({ user_id: 'jean@x.fr', tiers_id: 7 });
    await ajouterLigne(session.id, { type: 'justificatif', categorie: 'peage', montant_ht: 0, montant_ttc: 0 });
    const r = await soumettreSession(session.id);
    expect(r.error).toMatch(/montant TTC/);
  });

  it('approbation client : visible compta + injection dans l\'apprentissage (prédiction d\'écriture)', async () => {
    const { session } = await sessionAvecLignes();
    await soumettreSession(session.id);
    const r = await approuverSession(session.id, { user: 'client-a' });
    expect(r.session.statut).toBe('approuve');
    expect(r.injecte).toBeGreaterThanOrEqual(2); // lignes de charge injectées
    const apprentissages = stores.apprentissage || [];
    expect(apprentissages.length).toBeGreaterThanOrEqual(2);
    expect(apprentissages.some((a) => a.compte_id === 1 && a.label_norm.includes('peage'))).toBe(true);
    // transitions invalides
    expect((await refuserSession(session.id)).error).toMatch(/soumise/);
    expect((await marquerTraitee(session.id)).session.statut).toBe('traite');
    expect((await approuverSession(session.id)).error).toMatch(/soumise/);
  });

  it('refus : soumis → refuse avec motif', async () => {
    const { session } = await sessionAvecLignes();
    await soumettreSession(session.id);
    const r = await refuserSession(session.id, 'justificatif illisible');
    expect(r.session.statut).toBe('refuse');
    expect(r.session.refuse_motif).toBe('justificatif illisible');
  });

  it('PDF du listing : lignes, annexes numérotées, espace signature (V-PDF-1)', async () => {
    const { session, l1 } = await sessionAvecLignes();
    await joindrePiece(session.id, l1.id, {
      name: 'ticket.png', type: 'image/png',
      arrayBuffer: async () => fakePng(10, 10).buffer,
    });
    await soumettreSession(session.id);
    const pdf = await pdfNoteFrais(session.id);
    const txt = new TextDecoder('utf-8').decode(pdf);
    expect(txt.startsWith('%PDF-1.4')).toBe(true);
    expect(txt).toContain('Signature du salarié');
    expect(txt).toContain('Annexe 1');
    expect(txt).toContain('PROJ1');
    expect(txt).toContain('/Subtype /Image'); // image embarquée en XObject
  });
});
