// Import FEC côté client (zéro connaissance) : parse le Fichier des Écritures
// Comptables (format à plat tab/| 18 champs, ou XML XSD impots.gouv.fr) et insère
// directement dans IndexedDB. Dédup par clé journal+écriture+compte+montant+libellé.

import { getAll, put, putMany, yieldUi } from './db-local.js';

export const FEC_FIELDS = [
  'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum',
  'CompteLib', 'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate',
  'EcritureLib', 'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate',
  'Montantdevise', 'Idevise',
];

function parseDateFec(value) {
  const v = (value || '').trim().split('T')[0];
  if (!v) return '';
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return v;
  throw new Error(`date invalide « ${value} »`);
}

function parseMontant(value) {
  const v = (value || '').trim().replace(',', '.');
  return v ? parseFloat(v) : 0;
}

export function parseFecFlat(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return { rows: [], error: 'Fichier vide ou sans données' };
  const sep = lines[0].includes('\t') ? '\t' : '|';
  const header = lines[0].split(sep).map((h) => h.trim());
  const idx = {};
  FEC_FIELDS.forEach((f, i) => { idx[f] = header.indexOf(f) >= 0 ? header.indexOf(f) : i; });
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep);
    const row = {};
    for (const f of FEC_FIELDS) row[f] = (cols[idx[f]] || '').trim();
    rows.push(row);
  }
  return { rows, error: null };
}

function localName(tag) { return tag.split('}').pop(); }

function parseFecXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return { rows: [], error: 'XML invalide' };
  const root = doc.documentElement;
  if (localName(root.tagName) !== 'comptabilite') return { rows: [], error: 'Racine <comptabilite> attendue' };
  const child = (el, name) => Array.from(el.children).find((c) => localName(c.tagName) === name);
  const txt = (el, name) => { const c = child(el, name); return c ? (c.textContent || '').trim() : ''; };
  const rows = [];
  for (const journal of root.querySelectorAll('*')) {
    if (localName(journal.tagName) !== 'journal') continue;
    const jcode = txt(journal, 'JournalCode');
    const jlib = txt(journal, 'JournalLib');
    for (const ecr of Array.from(journal.children)) {
      if (localName(ecr.tagName) !== 'ecriture') continue;
      const base = {
        JournalCode: jcode, JournalLib: jlib,
        EcritureNum: txt(ecr, 'EcritureNum'),
        EcritureDate: txt(ecr, 'EcritureDate'),
        EcritureLib: txt(ecr, 'EcritureLib'),
      };
      for (const ligne of Array.from(ecr.children)) {
        if (localName(ligne.tagName) !== 'ligne') continue;
        const row = { ...base,
          CompteNum: txt(ligne, 'CompteNum'), CompteLib: txt(ligne, 'CompteLib'),
          CompAuxNum: txt(ligne, 'CompAuxNum'), CompAuxLib: txt(ligne, 'CompAuxLib'),
          PieceRef: txt(ligne, 'PieceRef'), PieceDate: txt(ligne, 'PieceDate'),
          Debit: txt(ligne, 'Debit'), Credit: txt(ligne, 'Credit'),
          EcritureLet: txt(ligne, 'EcritureLet'), DateLet: txt(ligne, 'DateLet'),
          ValidDate: txt(ligne, 'ValidDate'),
          Montantdevise: txt(ligne, 'Montantdevise'), Idevise: txt(ligne, 'Idevise'),
        };
        rows.push(row);
      }
    }
  }
  return { rows, error: null };
}

export function parseFec(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('<')) return parseFecXml(trimmed);
  return parseFecFlat(trimmed);
}

export function fecKey(row) {
  return [row.JournalCode, row.EcritureNum, row.CompteNum,
    parseMontant(row.Debit), parseMontant(row.Credit), row.EcritureLib].join('|');
}

// Insère les lignes FEC dans IndexedDB. Retourne un rapport {inserees, doublons, ...}.
// EF-46 : import par batchs (une transaction IDB pour BATCH lignes) avec
// callback onProgress(done, total) et rendement régulier de la main, pour
// garder l'IHM fluide pendant l'import d'un gros FEC.
const FEC_BATCH = 500;

export async function importFecRows(rows, filename, onProgress = null) {
  const journaux = await getAll('journaux');
  const comptes = await getAll('comptes');
  const ecritures = await getAll('ecritures');
  const jByCode = new Map(journaux.map((j) => [j.code, j]));
  const cByNum = new Map(comptes.map((c) => [c.numero, c]));
  const seen = new Set(ecritures.map((e) => e.fec_key).filter(Boolean));
  let inserees = 0, doublons = 0, journaux_crees = 0, comptes_crees = 0;
  const erreurs = [];
  let pending = [];
  let traites = 0;
  const flush = async () => {
    if (pending.length) {
      await putMany('ecritures', pending);
      pending = [];
    }
  };
  for (const row of rows) {
    traites++;
    let date;
    try { date = parseDateFec(row.EcritureDate); } catch (e) { erreurs.push(String(e)); continue; }
    let j = jByCode.get(row.JournalCode);
    if (!j) {
      const id = Date.now() + Math.floor(Math.random() * 1e6);
      j = { id, code: row.JournalCode, libelle: row.JournalLib || row.JournalCode };
      await put('journaux', j); jByCode.set(j.code, j); journaux_crees++;
    }
    let c = cByNum.get(row.CompteNum);
    if (!c) {
      const id = Date.now() + Math.floor(Math.random() * 1e6) + 1;
      c = { id, numero: row.CompteNum, libelle: row.CompteLib || row.CompteNum };
      await put('comptes', c); cByNum.set(c.numero, c); comptes_crees++;
    }
    const key = fecKey(row);
    if (seen.has(key)) { doublons++; continue; }
    seen.add(key);
    pending.push({
      id: Date.now() + Math.floor(Math.random() * 1e6) + inserees,
      date,
      journal_id: j.id,
      compte_id: c.id,
      libelle: row.EcritureLib || '',
      debit: parseMontant(row.Debit),
      credit: parseMontant(row.Credit),
      etat: 'valide',
      exercice_id: null,
      ecriture_num: row.EcritureNum || null,
      piece_ref: row.PieceRef || null,
      fec_key: key,
    });
    inserees++;
    if (pending.length >= FEC_BATCH) {
      await flush();
      if (onProgress) onProgress(traites, rows.length);
      await yieldUi(); // laisse le navigateur peindre la barre de progression
    }
  }
  await flush();
  if (onProgress) onProgress(traites, rows.length);
  return {
    lignes: rows.length, inserees, doublons, journaux_crees, comptes_crees, erreurs,
    filename, created_at: new Date().toISOString(),
  };
}

