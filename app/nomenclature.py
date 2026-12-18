"""Nomenclature des cases des formulaires fiscaux français (millésime 2026).

Sources :
- data.gouv.fr — Nomenclature fiscale du compte de résultat (Open License v2.0)
  https://www.data.gouv.fr/datasets/nomenclature-fiscale-du-compte-de-resultat/
- Formulaires officiels DGFiP 2050-LIASSE, 2065-SD, 2072-S-SD (impots.gouv.fr)
- Projet open source paperasse (licence MIT) — github.com/romainsimon/paperasse
"""

# --- Compte de résultat 2052/2053 (régime réel normal IS/BIC) ---
# Source : nomenclature-liasse-fiscale.csv (data.gouv.fr, Open License v2.0)
CASES_2052 = {
    "FL": "Chiffre d'affaires nets",
    "FM": "Production stockée",
    "FN": "Production immobilisée",
    "FO": "Subvention d'exploitation",
    "FP": "Reprises sur amortissements et provisions, transfert de charges",
    "FQ": "Autres produits",
    "FR": "Total des produits d'exploitation",
    "FS": "Achats de marchandises",
    "FT": "Variation de stock (marchandises)",
    "FU": "Achats de matières premières et autres approvisionnements",
    "FV": "Variation de stock (matières premières)",
    "FW": "Autres achats et charges externes",
    "FX": "Impôts, taxes, versements assimilés",
    "FY": "Salaires et traitements",
    "FZ": "Charges sociales",
    "GA": "Dotations d'exploitation aux amortissements (immobilisations)",
    "GB": "Dotations d'exploitation aux amortissements (actif circulant)",
    "GC": "Dotations d'exploitation aux provisions",
    "GD": "Dotations d'exploitation autres",
    "GE": "Autres charges",
    "GF": "Total des charges d'exploitation",
    "GG": "RÉSULTAT D'EXPLOITATION",
    "GH": "Bénéfice attribué ou perte transférée",
    "GI": "Perte supportée ou bénéfice transféré",
    "GJ": "Produits financiers de participations",
    "GK": "Produits des autres valeurs mobilières",
    "GL": "Autres intérêts et produits assimilés",
    "GM": "Reprises sur provisions et transfert de charges",
    "GN": "Différences positives de change",
    "GO": "Produits nets sur cessions de VMP",
    "GP": "Total des produits financiers",
    "GQ": "Dotations financières aux amortissements et provisions",
    "GR": "Intérêts et charges assimilées",
    "GS": "Différences négatives de change",
    "GT": "Charges nettes sur cession de VMP",
    "GU": "Total des charges financières",
    "GV": "RÉSULTAT FINANCIER",
    "GW": "RÉSULTAT COURANT AVANT IMPÔTS",
    "HA": "Produits exceptionnels sur opérations de gestion",
    "HB": "Produits exceptionnels sur opérations en capital",
    "HC": "Reprises sur provisions et transfert de charges",
    "HD": "Total des produits exceptionnels",
    "HE": "Charges exceptionnelles sur opérations de gestion",
    "HF": "Charges exceptionnelles sur opérations en capital",
    "HG": "Dotations exceptionnelles aux amortissements et provisions",
    "HH": "Total des charges exceptionnelles",
    "HI": "RÉSULTAT EXCEPTIONNEL",
    "HJ": "Participation des salariés",
    "HK": "Impôts sur les bénéfices",
    "HL": "Total des produits",
    "HM": "Total des charges",
    "HN": "RÉSULTAT NET (bénéfice ou perte)",
}

# --- Bilan actif 2050-SD (IS/BIC réel normal) ---
CASES_2050 = {
    "AA": "Capital souscrit non appelé",
    "AB": "Frais d'établissement (brut)",
    "AC": "Frais de recherche et développement (brut)",
    "AD": "Concessions, brevets, licences, marques (brut)",
    "AE": "Fonds commercial (brut)",
    "AF": "Autres immobilisations incorporelles (brut)",
    "AG": "Avances et acomptes sur immobilisations incorporelles",
    "AH": "Terrains (brut)",
    "AI": "Constructions (brut)",
    "AJ": "Installations techniques, matériel et outillage (brut)",
    "AK": "Autres immobilisations corporelles (brut)",
    "AL": "Immobilisations corporelles en cours",
    "AM": "Avances et acomptes sur immobilisations corporelles",
    "AN": "Participations évaluées par mise en équivalence",
    "AO": "Autres participations",
    "AP": "Créances rattachées à des participations",
    "AQ": "Autres titres immobilisés",
    "AR": "Prêts",
    "AS": "Autres immobilisations financières",
    "AT": "Total I (actif immobilisé brut)",
    "AU": "Amortissements et dépréciations des immobilisations incorporelles",
    "AV": "Amortissements et dépréciations des immobilisations corporelles",
    "AW": "Dépréciations des autres immobilisations",
    "AX": "Total II (amortissements et dépréciations)",
    "AY": "Total III (actif immobilisé net)",
    "BA": "Matières premières et approvisionnements (stock)",
    "BB": "En-cours de production de biens",
    "BC": "En-cours de production de services",
    "BD": "Produits intermédiaires et finis",
    "BE": "Marchandises",
    "BF": "Total I (stocks et en-cours)",
    "BG": "Avances et acomptes versés sur commandes",
    "BH": "Créances clients et comptes rattachés",
    "BI": "Autres créances",
    "BJ": "Capital souscrit appelé, non versé",
    "BK": "Valeurs mobilières de placement",
    "BL": "Disponibilités",
    "BM": "Charges constatées d'avance",
    "BN": "Total II (actif circulant)",
    "BO": "Frais d'émission d'emprunts à étaler",
    "BP": "Primes de remboursement des obligations",
    "BQ": "Écarts de conversion actif",
    "BR": "TOTAL GÉNÉRAL (actif)",
}

# --- Bilan passif 2051-SD (IS/BIC réel normal) ---
CASES_2051 = {
    "DA": "Capital social ou individuel",
    "DB": "Primes d'émission, de fusion, d'apport",
    "DC": "Écarts de réévaluation",
    "DD": "Réserves (légale, statutaires, autres)",
    "DE": "Report à nouveau",
    "DF": "Résultat de l'exercice (bénéfice ou perte)",
    "DG": "Subventions d'investissement",
    "DH": "Provisions réglementées",
    "DI": "Total I (capitaux propres)",
    "DJ": "Provisions pour risques",
    "DK": "Provisions pour charges",
    "DL": "Total II (provisions pour risques et charges)",
    "DM": "Emprunts obligataires convertibles",
    "DN": "Autres emprunts obligataires",
    "DO": "Emprunts et dettes auprès des établissements de crédit",
    "DP": "Emprunts et dettes financières divers",
    "DQ": "Avances et acomptes reçus sur commandes",
    "DR": "Dettes fournisseurs et comptes rattachés",
    "DS": "Dettes fiscales et sociales",
    "DT": "Dettes sur immobilisations et comptes rattachés",
    "DU": "Autres dettes",
    "DV": "Produits constatés d'avance",
    "DW": "Total III (dettes)",
    "DX": "Écarts de conversion passif",
    "DY": "TOTAL GÉNÉRAL (passif)",
}

# --- Déclaration de résultat IS 2065-SD (sélection de cases clés) ---
CASES_2065 = {
    "1A": "Bénéfice comptable de l'exercice",
    "1B": "Perte comptable de l'exercice",
    "2A": "Réintégrations (total)",
    "2B": "Déductions (total)",
    "3A": "Résultat fiscal (bénéfice)",
    "3B": "Déficit fiscal",
    "4A": "IS au taux de droit commun (25%)",
    "4B": "IS au taux réduit PME (15% sur 42 500 €)",
    "5A": "Crédits d'impôt (total)",
    "6A": "IS net à payer",
    "7A": "Acomptes déjà versés",
    "8A": "Solde de l'IS à payer",
}

# --- Déclaration SCI à l'IR : 2072-S-SD (revenus fonciers) ---
# Cadre R (formulaire principal) et lignes de l'annexe A1
CASES_2072_R = {
    "R1": "Revenus bruts (loyers + lignes 19+20+22 de l'annexe A1)",
    "R2": "Travaux réalisés (ligne 9 de l'annexe A1)",
    "R3": "Frais et charges déductibles (ligne 16 de l'annexe A1)",
    "R4": "Intérêts d'emprunts (ligne 17 de l'annexe A1)",
    "R5": "Revenu net (+) ou déficit net (-) (ligne 23 de l'annexe A1)",
}

CASES_2072_A1 = {
    "5": "Revenus bruts de l'immeuble (loyers)",
    "9": "Travaux réalisés dans l'immeuble",
    "16": "Frais et charges déductibles de l'immeuble",
    "17": "Intérêts d'emprunts pour l'immeuble",
    "18": "Revenu ou déficit (lignes 5 - 16 - 17)",
    "19": "Quote-part de revenus de SCI translucides",
    "20": "Rémunérations des associés (non déductibles)",
    "21": "Revenu net après rémunérations (18 + 19 - 20)",
    "22": "Revenus ou déficits d'autres SCI translucides",
    "23": "Revenu net total de la SCI (21 + 22)",
}

# Mapping compte PCG (préfixe) -> case 2052/2053
COMPTE_TO_CASE_2052 = {
    "701": "FL", "706": "FL", "707": "FL", "708": "FL",
    "713": "FM",
    "72": "FN",
    "74": "FO",
    "781": "FP", "79": "FP",
    "75": "FQ", "76": "FQ", "77": "FQ",
    "601": "FS", "602": "FS", "606": "FS", "607": "FS",
    "603": "FT",
    "604": "FU", "605": "FU",
    "6037": "FV",
    "61": "FW", "62": "FW",
    "63": "FX",
    "641": "FY",
    "645": "FZ", "64": "FZ",
    "681": "GA", "6811": "GA",
    "6812": "GB", "6815": "GB", "6816": "GC",
    "687": "GD",
    "66": "GE",
    "681": "GQ", "686": "GQ",
    "661": "GR", "686": "GR",
    "665": "GS",
    "675": "GT",
    "683": "HA", "671": "HA",
    "775": "HB", "778": "HB",
    "781": "HC",
    "681": "HE", "671": "HE",
    "675": "HF", "678": "HF",
    "687": "HG",
    "645": "HJ",
    "695": "HK",
}

# Mapping compte PCG (préfixe) -> case 2050 (actif)
COMPTE_TO_CASE_2050 = {
    "20": "AB", "203": "AC", "205": "AD", "206": "AE", "207": "AF", "208": "AF",
    "21": "AH", "211": "AH", "213": "AI", "215": "AJ", "218": "AK",
    "23": "AO", "26": "AQ", "27": "AR", "274": "AS", "275": "AS",
    "31": "BA", "32": "BB", "33": "BC", "34": "BD", "35": "BE",
    "37": "BE",
    "40": "BH", "41": "BI", "467": "BI",
    "44": "BI",
    "50": "BK",
    "51": "BL", "512": "BL",
    "48": "BM",
    "44": "DS",
    "42": "DR", "43": "DR",
    "45": "DR",
}

# Mapping compte PCG (préfixe) -> case 2051 (passif)
COMPTE_TO_CASE_2051 = {
    "10": "DA", "101": "DA", "109": "DB",
    "11": "DD", "110": "DD", "119": "DC",
    "12": "DE",
    "13": "DG", "14": "DH",
    "15": "DJ", "151": "DJ", "153": "DK",
    "16": "DM", "17": "DO", "164": "DO", "165": "DP", "168": "DP", "169": "DP",
    "42": "DR", "43": "DR",
    "44": "DS",
    "45": "DT",
    "46": "DU", "47": "DU", "48": "DU",
    "419": "DQ",
    "487": "DV",
}

# Mapping compte PCG (préfixe) -> case 2072-S (SCI à l'IR)
# Les SCI à l'IR ont des comptes spécifiques revenus fonciers
COMPTE_TO_CASE_2072 = {
    "613": "R1",   # Loyers (produits fonciers)
    "614": "R1",   # Charges récupérées sur locataires
    "615": "R2",   # Travaux
    "616": "R3",   # Autres charges foncières
    "622": "R4",   # Intérêts d'emprunts
    "626": "R3",   # Frais de gestion
    "65": "R3",    # Autres charges
    "70": "R1",    # Produits des activités annexes
}

# Types de société supportés
TYPE_SOCIETE_LABELS = {
    "SCI_IR": "SCI à l'IR (2072-S)",
    "SCI_IS": "SCI à l'IS (2065 + 2050-2059)",
    "SAS_IS": "SAS à l'IS (2065 + 2050-2059)",
}

# --- EF-49 : mapping CA3 (porte de tva.py) ---
COMPTE_TO_CASE_3310CA3 = {
    "4457": "08",   # TVA collectée taux normal
    "4456": "20",   # TVA déductible
    "4455": "15",   # TVA antérieurement déduite à reverser
    "445": "2C",    # TVA autres opérations
    "4452": "09",   # TVA collectée taux réduit/intermédiaire (selon notice)
    "4451": "9B",   # TVA collectée taux réduit
    "4458": "21",   # TVA à reverser / régularisations
    "4452": "09",
    "708": "A1",    # ventes (base HT) — ligne A1
    "701": "A1",
}
