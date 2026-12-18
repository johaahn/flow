// Recouvrement clients (mission connexe de l'expert-comptable) : échéancier des
// créances clients (comptes 411*) et lettres de relance, calculés côté client.

function numeroCompte(comptes, compteId) {
  const c = (comptes || []).find((x) => x.id === compteId);
  return c ? String(c.numero) : '';
}

function addJours(dateStr, jours) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + jours);
  return d.toISOString().slice(0, 10);
}

// Échéancier : pour chaque compte 411*, solde créance = débit - crédit,
// échéance = date de l'écriture + délai de paiement, en retard si
// échéance < date de référence.
export function calculerRecouvrement(ecritures, comptes, tiers, { delaiJours = 30, dateRef = new Date() } = {}) {
  const ref = dateRef.toISOString().slice(0, 10);
  const parCompte = new Map();
  for (const e of ecritures || []) {
    const num = numeroCompte(comptes, e.compte_id);
    if (!num.startsWith('411')) continue;
    const solde = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (solde <= 0) continue;
    const cur = parCompte.get(num) || { compte: num, solde: 0, premiereDate: e.date, tiers_id: e.tiers_id || null };
    cur.solde += solde;
    if (e.date < cur.premiereDate) cur.premiereDate = e.date;
    parCompte.set(num, cur);
  }
  const rows = [];
  for (const c of parCompte.values()) {
    const t = (tiers || []).find((x) => x.id === c.tiers_id) || (tiers || []).find((x) => x.compte_aux === c.compte);
    const echeance = addJours(c.premiereDate, delaiJours);
    rows.push({
      compte: c.compte,
      tiers: t ? t.nom : c.compte,
      solde: +c.solde.toFixed(2),
      date: c.premiereDate,
      echeance,
      en_retard: echeance < ref,
    });
  }
  rows.sort((a, b) => (a.en_retard === b.en_retard ? a.echeance.localeCompare(b.echeance) : a.en_retard ? -1 : 1));
  return { date_ref: ref, delai_jours: delaiJours, rows, total_du: +rows.reduce((s, r) => s + r.solde, 0).toFixed(2), nb_en_retard: rows.filter((r) => r.en_retard).length };
  }

const eur = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace('.', ',') + ' €';

// Lettre de relance (lignes pour le PDF) pour un client en retard.
export function lettreRelanceTexte(row, identite = {}) {
  const today = (identite.dateRef || new Date().toISOString().slice(0, 10));
  return [
    `LETTRE DE RELANCE — ${identite.societe || ''}`,
    `Le ${today}`,
    '',
    `À l'attention de ${row.tiers} (compte ${row.compte})`,
    '',
    `Objet : relance — facture échue depuis le ${row.echeance}`,
    '',
    `Nous constatons un solde impayé de ${eur(row.solde)} au ${today}.`,
    `Nous vous remercions de bien vouloir procéder au règlement sous 8 jours.`,
    '',
    'Cordialement,',
  ];
}
