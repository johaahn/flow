// CFE (cerfa 1447-CFE) et CVAE (cerfa 1335-CVAE) — déclarations générées côté
// client depuis les écritures de l'exercice, comme la liasse fiscale.
// Calcul simplifié : base CFE = valeur brute des immobilisations (classe 2) ;
// CVAE due si CA HT (classe 7) > 500 000 €, abattement forfaitaire de
// 500 000 € puis taux (1,5 % indicatif). Les taux réels dépendent de la
// commune / de la tranche de CA : ils sont saisis par l'opérateur.

function numeroCompte(comptes, compteId) {
  const c = (comptes || []).find((x) => x.id === compteId);
  return c ? String(c.numero) : '';
}

function dansExercice(date, exercice) {
  if (!exercice || !exercice.date_debut || !exercice.date_fin) return true;
  return date >= exercice.date_debut && date <= exercice.date_fin;
}

export function calculerCfeCvae(ecritures, comptes, exercice, { tauxCfe = 0.02, tauxCvae = 0.015 } = {}) {
  let baseImmo = 0;
  let ca = 0;
  for (const e of ecritures || []) {
    if (!dansExercice(e.date, exercice)) continue;
    const num = numeroCompte(comptes, e.compte_id);
    const solde = (Number(e.debit) || 0) - (Number(e.credit) || 0);
    if (num.startsWith('2')) baseImmo += solde;
    if (num.startsWith('7')) ca += (Number(e.credit) || 0) - (Number(e.debit) || 0);
  }
  baseImmo = +baseImmo.toFixed(2);
  ca = +ca.toFixed(2);
  const cfe = +(baseImmo * tauxCfe).toFixed(2);
  const cvae = ca > 500000 ? +((ca - 500000) * tauxCvae).toFixed(2) : 0;
  return {
    exercice: exercice || {},
    base_immo: baseImmo,
    taux_cfe: tauxCfe,
    cfe,
    ca_ht: ca,
    cvae,
  };
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const fmt = (n) => (Number(n) || 0).toFixed(2);

export function cfeXml(r, identite = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<formulaire numero="1447-CFE" type="cfe">
  <identite siren="${esc(identite.siren || '')}" societe="${esc(identite.societe || '')}"/>
  <exercice date_debut="${esc(r.exercice.date_debut || '')}" date_fin="${esc(r.exercice.date_fin || '')}"/>
  <case code="base" libelle="Base valeur locative des immobilisations (classe 2)" montant="${fmt(r.base_immo)}"/>
  <case code="taux" libelle="Taux CFE (commune)" montant="${fmt(r.taux_cfe * 100)}"/>
  <case code="montant" libelle="CFE due" montant="${fmt(r.cfe)}"/>
</formulaire>`;
}

export function cvaeXml(r, identite = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<formulaire numero="1335-CVAE" type="cvae">
  <identite siren="${esc(identite.siren || '')}" societe="${esc(identite.societe || '')}"/>
  <exercice date_debut="${esc(r.exercice.date_debut || '')}" date_fin="${esc(r.exercice.date_fin || '')}"/>
  <case code="ca" libelle="Chiffre d'affaires HT (classe 7)" montant="${fmt(r.ca_ht)}"/>
  <case code="cvae" libelle="CVAE due (si CA > 500 000 €)" montant="${fmt(r.cvae)}"/>
</formulaire>`;
}
