// CA3 (cerfa 3310-CA3) — déclaration de TVA, générée côté client à partir
// des écritures de la période (mois ou trimestre), comme la liasse fiscale.
// Règle d'architecture : le XML du cerfa est produit localement, jamais par le
// serveur (zéro connaissance) ; la passerelle EDI ne reçoit que le XML.

// 'YYYY-MM-DD' -> 'YYYY-MM'
export function periodeDeDate(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

// 'YYYY-MM-DD' -> 'YYYY-Tn' (trimestre 1..4)
export function periodeTrimestreOf(dateStr) {
  const m = periodeDeDate(dateStr).slice(5, 7);
  const mm = parseInt(m, 10);
  if (!mm || mm < 1 || mm > 12) return '';
  return `${periodeDeDate(dateStr).slice(0, 4)}-T${Math.ceil(mm / 3)}`;
}

// Liste des mois 'YYYY-MM' couverts par une période 'YYYY-MM' (mensuelle) ou 'YYYY-Tn' (trimestrielle).
export function moisDePeriode(periode) {
  const p = String(periode || '');
  const t = p.match(/^(\d{4})-T([1-4])$/);
  if (t) {
    const q = parseInt(t[2], 10);
    return [0, 1, 2].map((i) => `${t[1]}-${String((q - 1) * 3 + i + 1).padStart(2, '0')}`);
  }
  return /^\d{4}-\d{2}$/.test(p) ? [p] : [];
}

// La période (mois ou trimestre) couvre-t-elle cette date ?
export function periodeContient(periode, dateStr) {
  return moisDePeriode(periode).includes(periodeDeDate(dateStr));
}

// Crédit de TVA reporté en entrée de période = crédit à reporter de la dernière
// déclaration CA3 antérieure (déclarations enregistrées localement, clé = période).
export function calculerCreditReporte(declarations, periode) {
  const anterieures = (declarations || [])
    .filter((d) => d.id && d.id < periode && typeof d.credit_a_reporter === 'number')
    .sort((a, b) => (b.id < a.id ? -1 : 1));
  return anterieures.length ? anterieures[0].credit_a_reporter : 0;
}

function numeroCompte(comptes, compteId) {
  const c = (comptes || []).find((x) => x.id === compteId);
  return c ? String(c.numero) : '';
}

// CA3 simplifiée de la période : TVA collectée (crédit 4457*), TVA
// déductible (débit 4456*), crédit de TVA reporté en entrée de période.
export function calculerCa3(ecritures, comptes, periode, creditReporte = 0) {
  let collectee = 0;
  let deductible = 0;
  for (const e of ecritures || []) {
    if (!periodeContient(periode, e.date)) continue;
    const num = numeroCompte(comptes, e.compte_id);
    const solde = (Number(e.credit) || 0) - (Number(e.debit) || 0);
    if (num.startsWith('4457')) collectee += solde;
    if (num.startsWith('4456')) deductible += (Number(e.debit) || 0) - (Number(e.credit) || 0);
  }
  collectee = +collectee.toFixed(2);
  deductible = +deductible.toFixed(2);
  const nette = +(collectee - deductible - (creditReporte || 0)).toFixed(2);
  return {
    periode,
    tva_collectee: collectee,
    tva_deductible: deductible,
    credit_reporte: +(creditReporte || 0).toFixed(2),
    tva_nette: nette,
    tva_a_payer: nette > 0 ? nette : 0,
    credit_a_reporter: nette < 0 ? -nette : 0,
  };
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const fmt = (n) => (Number(n) || 0).toFixed(2);

// XML du formulaire 3310-CA3 (cases simplifiées : mêmes montants que le calcul).
export function ca3Xml(ca3, identite = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<formulaire numero="3310-CA3" type="tva" periode="${esc(ca3.periode)}">
  <identite siren="${esc(identite.siren || '')}" societe="${esc(identite.societe || '')}"/>
  <case code="08" libelle="TVA collectée brute" montant="${fmt(ca3.tva_collectee)}"/>
  <case code="15" libelle="TVA déductible" montant="${fmt(ca3.tva_deductible)}"/>
  <case code="16" libelle="Crédit de TVA reporté" montant="${fmt(ca3.credit_reporte)}"/>
  <case code="20" libelle="TVA nette due" montant="${fmt(ca3.tva_nette)}"/>
  <case code="23" libelle="TVA à payer" montant="${fmt(ca3.tva_a_payer)}"/>
  <case code="24" libelle="Crédit de TVA à reporter" montant="${fmt(ca3.credit_a_reporter)}"/>
</formulaire>`;
}
