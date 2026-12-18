// Paie simplifiée + DSN — périmètre minimal : à partir d'un salaire brut et
// de taux de charges, produire les écritures de paie (641/645/421/437) et un
// résumé DSN (XML) généré côté client. Les taux sont des valeurs indicatives
// saisies par l'opérateur.

export function calculerPaie({ salaireBrut = 0, tauxSalarial = 0.22, tauxPatronal = 0.42 } = {}) {
  const brut = +(Number(salaireBrut) || 0).toFixed(2);
  const chargesSalariales = +(brut * tauxSalarial).toFixed(2);
  const chargesPatronales = +(brut * tauxPatronal).toFixed(2);
  const net = +(brut - chargesSalariales).toFixed(2);
  const ecritures = [
    { compte: '641000', libelle: 'Salaires et traitements', debit: brut, credit: 0 },
    { compte: '645000', libelle: 'Charges de sécurité sociale patronales', debit: chargesPatronales, credit: 0 },
    { compte: '421000', libelle: 'Personnel — net à payer', debit: 0, credit: net },
    { compte: '437000', libelle: 'Sécurité sociale — charges salariales', debit: 0, credit: chargesSalariales },
  ];
  // équilibre : il manque la contrepartie 437 patronale -> on la met sur 437 aussi
  ecritures[3].credit = +(chargesSalariales + chargesPatronales).toFixed(2);
  ecritures[3].libelle = 'Organismes sociaux — charges salariales et patronales';
  return { salaire_brut: brut, charges_salariales: chargesSalariales, charges_patronales: chargesPatronales, net_a_payer: net, ecritures };
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const fmt = (n) => (Number(n) || 0).toFixed(2);

// Résumé DSN (XML simplifié) : bloc paie du mois pour un salarié.
export function dsnXml(paie, identite = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<dsn type="paie" periode="${esc(identite.periode || '')}">
  <identite siren="${esc(identite.siren || '')}" societe="${esc(identite.societe || '')}"/>
  <paie salaire_brut="${fmt(paie.salaire_brut)}" charges_salariales="${fmt(paie.charges_salariales)}"
        charges_patronales="${fmt(paie.charges_patronales)}" net_a_payer="${fmt(paie.net_a_payer)}"/>
</dsn>`;
}
