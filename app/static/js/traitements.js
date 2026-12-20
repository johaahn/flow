// Traitements comptables côté client (zéro connaissance) : tous les calculs
// se font dans le navigateur sur les données déchiffrées d'IndexedDB.

function compteNumero(comptes, id) {
  const c = comptes.find((x) => x.id === id);
  return c ? c.numero : String(id);
}

function journalCode(journaux, id) {
  const j = journaux.find((x) => x.id === id);
  return j ? j.code : String(id);
}

// Grand livre : écritures groupées par compte, soldées.
export function grandLivre(ecritures, comptes, journaux) {
  const parCompte = new Map();
  for (const e of ecritures) {
    const num = compteNumero(comptes, e.compte_id);
    if (!parCompte.has(num)) parCompte.set(num, { compte: num, lignes: [], debit: 0, credit: 0 });
    const g = parCompte.get(num);
    const debit = Number(e.debit) || 0;
    const credit = Number(e.credit) || 0;
    g.lignes.push({
      date: e.date, journal: journalCode(journaux, e.journal_id),
      libelle: e.libelle, debit, credit, etat: e.etat,
    });
    g.debit += debit;
    g.credit += credit;
  }
  const out = Array.from(parCompte.values()).sort((a, b) => a.compte.localeCompare(b.compte));
  for (const g of out) g.solde = +(g.debit - g.credit).toFixed(2);
  return out;
}

// Compte de résultat simplifié : produits (classe 7) vs charges (classe 6).
export function compteResultat(ecritures, comptes) {
  let produits = 0, charges = 0;
  const parCompte = new Map();
  for (const e of ecritures) {
    const num = compteNumero(comptes, e.compte_id);
    const cls = num.charAt(0);
    const montant = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (cls === '7') { produits += -montant; parCompte.set(num, (parCompte.get(num) || 0) - montant); }
    if (cls === '6') { charges += montant; parCompte.set(num, (parCompte.get(num) || 0) + montant); }
  }
  const resultat = +(produits - charges).toFixed(2);
  return {
    produits: +produits.toFixed(2),
    charges: +charges.toFixed(2),
    resultat,
    detail: Array.from(parCompte.entries())
      .map(([compte, montant]) => ({ compte, montant: +montant.toFixed(2) }))
      .sort((a, b) => a.compte.localeCompare(b.compte)),
  };
}

// Bilan simplifié : actif (classes 2,4 débiteurs) vs passif (classes 1,4 créditeurs).
export function plaquetteBilan(ecritures, comptes) {
  let actif = 0, passif = 0;
  const parCompte = new Map();
  for (const e of ecritures) {
    const num = compteNumero(comptes, e.compte_id);
    const cls = num.charAt(0);
    const solde = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (cls === '2' || cls === '3' || cls === '5' || (cls === '4' && solde >= 0)) { actif += solde; parCompte.set(num, (parCompte.get(num) || 0) + solde); }
    else if (cls === '1' || (cls === '4' && solde < 0)) { passif += -solde; parCompte.set(num, (parCompte.get(num) || 0) - solde); }
  }
  return {
    actif: +actif.toFixed(2),
    passif: +passif.toFixed(2),
    detail: Array.from(parCompte.entries())
      .map(([compte, montant]) => ({ compte, montant: +montant.toFixed(2) }))
      .sort((a, b) => a.compte.localeCompare(b.compte)),
  };
}

// TVA simplifiée : TVA collectée (comptes 4457*) - TVA déductible (44566*, 44571*).
export function tva(ecritures, comptes) {
  let collectee = 0, deductible = 0, dueIntracom = 0;
  for (const e of ecritures) {
    const num = compteNumero(comptes, e.compte_id);
    const solde = (Number(e.credit) || 0) - (Number(e.debit) || 0);
    if (num.startsWith('4457')) collectee += solde;
    if (num.startsWith('44566') || num.startsWith('44571') || num.startsWith('44552')) deductible += (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (num.startsWith('4452')) dueIntracom += (Number(e.credit) || 0) - (Number(e.debit) || 0);
  }
  return {
    tva_collectee: +collectee.toFixed(2),
    tva_deductible: +deductible.toFixed(2),
    tva_due_intracom: +dueIntracom.toFixed(2),
    tva_a_payer: +(collectee + dueIntracom - deductible).toFixed(2),
  };
}

// IS simplifié : résultat comptable * taux (taux réduit 15% jusqu'à 42 500 €, puis 25%).
export function impotSocietes(resultat) {
  const r = Number(resultat) || 0;
  if (r <= 0) return { base: 0, is: 0, taux_moyen: 0 };
  const tranche = Math.min(r, 42500);
  const is = +(tranche * 0.15 + Math.max(0, r - 42500) * 0.25).toFixed(2);
  return { base: +r.toFixed(2), is, taux_moyen: +((is / r) * 100).toFixed(2) };
}
