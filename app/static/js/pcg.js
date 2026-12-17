// EF-48 : plan comptable par défaut à la création d'un client.
// PCG (Plan Comptable Général) français, comptes usuels des classes 1 à 7.
// Le régime juridique (type de société) ne change pas le PCG lui-même, mais
// ajoute des comptes d'impôt sur les sociétés pour les régimes à l'IS
// (à vérifier selon le régime juridique retenu).

const PCG_BASE = [
  // Classe 1 — Capitaux
  ['101000', 'Capital'],
  ['106000', 'Réserves'],
  ['110000', 'Report à nouveau (bénéfice)'],
  ['119000', 'Report à nouveau (déficit)'],
  ['120000', 'Résultat de l\'exercice'],
  ['130000', 'Subventions d\'investissement'],
  ['164000', 'Emprunts auprès des établissements de crédit'],
  ['275000', 'Dépôts et cautionnements versés'],
  // Classe 2 — Immobilisations
  ['205000', 'Concessions, droits similaires, logiciels'],
  ['207000', 'Fonds commercial'],
  ['211000', 'Terrains'],
  ['213000', 'Constructions'],
  ['215000', 'Installations techniques, matériel et outillage'],
  ['218000', 'Autres immobilisations corporelles'],
  ['261000', 'Titres de participation'],
  ['274000', 'Prêts'],
  ['280500', 'Amortissements des logiciels'],
  ['281300', 'Amortissements des constructions'],
  ['281500', 'Amortissements des installations techniques'],
  // Classe 3 — Stocks
  ['310000', 'Matières premières'],
  ['355000', 'Produits finis'],
  ['370000', 'Stocks de marchandises'],
  // Classe 4 — Tiers
  ['401000', 'Fournisseurs'],
  ['411000', 'Clients'],
  ['421000', 'Personnel — rémunérations dues'],
  ['430000', 'Sécurité sociale'],
  ['437000', 'Autres organismes sociaux'],
  ['44566', 'TVA déductible sur autres biens et services'],
  ['44567', 'TVA déductible sur immobilisations'],
  ['44571', 'TVA collectée'],
  ['486000', 'Charges constatées d\'avance'],
  ['487000', 'Produits constatés d\'avance'],
  // Classe 5 — Financiers
  ['512000', 'Banque'],
  ['530000', 'Caisse'],
  // Classe 6 — Charges
  ['601000', 'Achats stockés — matières premières'],
  ['606000', 'Fournitures non stockées'],
  ['607000', 'Achats de marchandises'],
  ['613000', 'Locations'],
  ['615000', 'Entretien et réparations'],
  ['616000', 'Primes d\'assurance'],
  ['621000', 'Personnel extérieur à l\'entreprise'],
  ['622000', 'Rémunérations d\'intermédiaires et honoraires'],
  ['641000', 'Rémunérations du personnel'],
  ['645000', 'Charges de sécurité sociale et de prévoyance'],
  ['681000', 'Dotations aux amortissements'],
  // Classe 7 — Produits
  ['701000', 'Ventes de produits finis'],
  ['706000', 'Prestations de services'],
  ['707000', 'Ventes de marchandises'],
  ['708000', 'Produits des activités annexes'],
];

// Comptes spécifiques au régime de l'impôt sur les sociétés (IS).
// À vérifier selon le régime juridique : une SCI à l'IR n'a pas d'IS (compte
// 695) et constate son résultat en classe 1 (compte 12).
const PCG_IS = [
  ['444000', 'État — Impôt sur les sociétés'],
  ['695000', 'Impôt sur les bénéfices (IS)'],
];

export function comptesPcg(typeSociete = '') {
  const comptes = PCG_BASE.map(([numero, libelle]) => ({ numero, libelle }));
  if (String(typeSociete).endsWith('_IS')) {
    for (const [numero, libelle] of PCG_IS) comptes.push({ numero, libelle });
  }
  return comptes;
}

// Exercice comptable par défaut : année civile en cours.
export function exerciceParDefaut(date = new Date()) {
  const annee = date.getFullYear();
  return { date_debut: `${annee}-01-01`, date_fin: `${annee}-12-31` };
}
