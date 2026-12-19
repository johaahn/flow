// MVP rôle client (EF-59) — dashboard trésorerie : agrégats 100 % côté client
// calculés depuis la compta locale (écritures validées) + banque Powens + documents.

import { getAll } from './db-local.js';
import { statutRelance } from './commerce.js';
import { alertesStock } from './catalogue.js';

function moisDe(dateIso) {
  return String(dateIso || '').slice(0, 7);
}

// Compte par préfixe de numéro (PCG).
function numeroCompte(comptes, compteId) {
  const c = (comptes || []).find((x) => x.id === compteId);
  return c ? String(c.numero || '') : '';
}

// --- Agrégats du mois en cours (V-DASH-1) ---

export function agregatsMois(ecritures, comptes, moisIso) {
  const valides = (ecritures || []).filter((e) => e.etat === 'valide' && moisDe(e.date) === moisIso);
  let ca = 0;
  let charges = 0;
  let tvaCollectee = 0;
  let tvaDeductible = 0;
  for (const e of valides) {
    const num = numeroCompte(comptes, e.compte_id);
    const debit = Number(e.debit) || 0;
    const credit = Number(e.credit) || 0;
    if (num.startsWith('7')) ca += credit - debit;
    if (/^6/.test(num)) charges += debit - credit;
    if (num.startsWith('4457')) tvaCollectee += credit - debit;
    if (num.startsWith('4456')) tvaDeductible += debit - credit;
  }
  return {
    ca: Math.round(ca * 100) / 100,
    charges: Math.round(charges * 100) / 100,
    tva_due: Math.round(Math.max(0, tvaCollectee - tvaDeductible) * 100) / 100,
  };
}

// Solde bancaire = somme des soldes des comptes 512* (ou dernier solde Powens).
export function soldeBancaire(ecritures, comptes, soldesPowens = null) {
  if (soldesPowens && soldesPowens.length) {
    return Math.round(soldesPowens.reduce((s, x) => s + (Number(x.solde) || 0), 0) * 100) / 100;
  }
  let solde = 0;
  for (const e of (ecritures || [])) {
    if (e.etat !== 'valide') continue;
    if (numeroCompte(comptes, e.compte_id).startsWith('512')) {
      solde += (Number(e.debit) || 0) - (Number(e.credit) || 0);
    }
  }
  return Math.round(solde * 100) / 100;
}

// --- EF-59 : prévisionnel 30/60/90 j (V-DASH-2) ---
// solde actuel + encaissements attendus (factures out non payées à échéance)
// - dépenses récurrentes (moyenne des charges des 3 derniers mois) - TVA due.
export function previsionnel(docs, solde, chargesRecurrentes, tvaDue, todayIso) {
  const today = todayIso || new Date().toISOString().slice(0, 10);
  const aEncaisser = (docs || [])
    .filter((d) => d.type === 'facture' && d.sens === 'out'
      && (d.statut === 'envoye' || d.statut === 'en_retard')
      && statutRelance(d, today) !== 'paye')
    .reduce((s, d) => s + (d.totaux ? d.totaux.ttc : 0), 0);
  const out = {};
  for (const j of [30, 60, 90]) {
    const cible = new Date(`${today}T00:00:00`);
    cible.setDate(cible.getDate() + j);
    const cibleIso = cible.toISOString().slice(0, 10);
    const encaissements = (docs || [])
      .filter((d) => d.type === 'facture' && d.sens === 'out'
        && (d.statut === 'envoye' || d.statut === 'en_retard')
        && d.echeance && d.echeance <= cibleIso)
      .reduce((s, d) => s + (d.totaux ? d.totaux.ttc : 0), 0);
    const moisJ = j / 30;
    out[j] = Math.round((solde + encaissements - chargesRecurrentes * moisJ - tvaDue) * 100) / 100;
  }
  return { a_encaisser: Math.round(aEncaisser * 100) / 100, prevision: out };
}

// Moyenne des charges mensuelles sur les n derniers mois complets.
export function chargesRecurrentes(ecritures, comptes, moisIso, nbMois = 3) {
  const totaux = [];
  const [y, m] = moisIso.split('-').map(Number);
  for (let i = 1; i <= nbMois; i++) {
    const d = new Date(y, m - 1 - i, 1);
    const mIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    totaux.push(agregatsMois(ecritures, comptes, mIso).charges);
  }
  const moyenne = totaux.reduce((s, v) => s + v, 0) / (totaux.length || 1);
  return Math.round(moyenne * 100) / 100;
}

// --- Assemblage dashboard (appelé par la vue) ---

export async function calculerDashboard(todayIso) {
  const today = todayIso || new Date().toISOString().slice(0, 10);
  const mois = today.slice(0, 7);
  const [ecritures, comptes, docs, banque] = await Promise.all([
    getAll('ecritures'), getAll('comptes'), getAll('doc_commerciaux'), getAll('banque_powens'),
  ]);
  const powens = banque.find((b) => b.provider === 'powens');
  const soldes = powens && powens.comptes ? powens.comptes : [];
  const agg = agregatsMois(ecritures, comptes, mois);
  const solde = soldeBancaire(ecritures, comptes, soldes);
  const recurrentes = chargesRecurrentes(ecritures, comptes, mois);
  const prev = previsionnel(docs, solde, recurrentes, agg.tva_due, today);
  return {
    date: today,
    solde,
    ca_mois: agg.ca,
    charges_mois: agg.charges,
    tva_due: agg.tva_due,
    a_encaisser: prev.a_encaisser,
    prevision: prev.prevision,
    alertes_stock: await alertesStock(),
  };
}
