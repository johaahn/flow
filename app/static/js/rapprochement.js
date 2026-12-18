// Rapprochement bancaire : associe les lignes de relevé (releve_lignes) aux
// écritures bancaires (comptes 512*) par montant égal et date proche.
// Calcul purement côté client.

function numeroCompte(comptes, compteId) {
  const c = (comptes || []).find((x) => x.id === compteId);
  return c ? String(c.numero) : '';
}

function diffJours(d1, d2) {
  return Math.abs((new Date(d1 + 'T00:00:00') - new Date(d2 + 'T00:00:00')) / 86400000);
}

// Retourne { rapprochees: [{ligne, ecriture}], lignes_non_rapprochees, ecritures_non_rapprochees }.
// Une ligne = un mouvement signé ; on rapproche sur la valeur absolue du montant.
export function rapprocher(releveLignes, ecritures, comptes, { toleranceJours = 3 } = {}) {
  const lignes = (releveLignes || []).filter((l) => l.statut === 'valide' || l.statut === 'propose');
  const candidats = (ecritures || []).filter((e) => numeroCompte(comptes, e.compte_id).startsWith('512'));
  const used = new Set();
  const rapprochees = [];
  const lignesNonRapprochees = [];
  for (const l of lignes) {
    const cible = Math.abs(Number(l.montant) || 0);
    const hit = candidats.find((e) => {
      if (used.has(e.id)) return false;
      const m = Math.abs((Number(e.debit) || 0) - (Number(e.credit) || 0));
      return Math.abs(m - cible) < 0.005 && diffJours(l.date, e.date) <= toleranceJours;
    });
    if (hit) {
      used.add(hit.id);
      rapprochees.push({ ligne: l, ecriture: hit });
    } else {
      lignesNonRapprochees.push(l);
    }
  }
  return {
    rapprochees,
    lignes_non_rapprochees: lignesNonRapprochees,
    ecritures_non_rapprochees: candidats.filter((e) => !used.has(e.id)),
  };
}
