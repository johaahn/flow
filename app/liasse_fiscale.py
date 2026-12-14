"""Génération des liasses fiscales XML par type de société, avec numéros de cases.

Types de société supportés :
- SCI_IR  : SCI à l'IR  -> formulaire 2072-S (revenus fonciers) + annexes A1/A2
- SCI_IS  : SCI à l'IS  -> déclaration 2065 + liasse 2050-2059 (comme SAS_IS)
- SAS_IS  : SAS à l'IS  -> déclaration 2065 + liasse 2050-2059

Le XML généré contient pour chaque formulaire les cases avec leur code (ex: FL, R1, AA).
"""

import xml.etree.ElementTree as ET

from app import nomenclature as nom
from app.liasse import bilan, compte_resultat


def _fmt(v: float) -> str:
    return f"{v:.2f}"


def _prefix_match(numero: str, mapping: dict) -> str | None:
    """Trouve la case correspondant au numéro de compte (match par préfixe décroissant)."""
    best = None
    best_len = 0
    for prefix, case in mapping.items():
        if numero.startswith(prefix) and len(prefix) > best_len:
            best = case
            best_len = len(prefix)
    return best


def _soldes_par_compte(data: dict) -> dict:
    comptes = {c["id"]: c for c in data["comptes"]}
    soldes: dict[str, float] = {}
    for e in data["ecritures"]:
        if (e.get("etat") or "brouillon") != "valide":
            continue
        numero = comptes.get(e["compte_id"], {}).get("numero", "")
        d, c = float(e["debit"]), float(e["credit"])
        if numero.startswith(nom.CLASSE_CHARGES if hasattr(nom, "CLASSE_CHARGES") else "6"):
            soldes[numero] = soldes.get(numero, 0.0) + (d - c)
        elif numero.startswith("7"):
            soldes[numero] = soldes.get(numero, 0.0) + (c - d)
        else:
            soldes[numero] = soldes.get(numero, 0.0) + (d - c)
    return soldes


def liasse_is_xml(data: dict, siren: str = "", societe: str = "") -> str:
    """Génère la liasse fiscale IS (2065 + 2050/2051/2052/2053) en XML avec cases."""
    pl = {"bilan": bilan(data), "compte_de_resultat": compte_resultat(data)}
    cr = pl["compte_de_resultat"]
    bl = pl["bilan"]
    soldes = _soldes_par_compte(data)

    root = ET.Element("liasseFiscale", type="IS", millésime="2026", siren=siren, societe=societe)

    # --- 2065 : déclaration de résultat IS ---
    f2065 = ET.SubElement(root, "formulaire", numero="2065", titre="Déclaration de résultat IS")
    resultat = cr["resultat"]
    ET.SubElement(f2065, "case", code="1A" if resultat >= 0 else "1B",
                  libelle=nom.CASES_2065["1A" if resultat >= 0 else "1B"],
                  montant=_fmt(abs(resultat)))
    ET.SubElement(f2065, "case", code="3A", libelle=nom.CASES_2065["3A"], montant=_fmt(abs(resultat)))
    is_montant = round(abs(resultat) * 0.15, 2) if abs(resultat) <= 42500 else round(abs(resultat) * 0.25, 2)
    ET.SubElement(f2065, "case", code="4B" if abs(resultat) <= 42500 else "4A",
                  libelle=nom.CASES_2065["4B" if abs(resultat) <= 42500 else "4A"],
                  montant=_fmt(is_montant))
    ET.SubElement(f2065, "case", code="6A", libelle=nom.CASES_2065["6A"], montant=_fmt(is_montant))

    # --- 2050 : bilan actif ---
    f2050 = ET.SubElement(root, "formulaire", numero="2050", titre="Bilan — actif")
    cases_2050: dict[str, float] = {}
    for ligne in bl["actif"]:
        case = _prefix_match(ligne["numero"], nom.COMPTE_TO_CASE_2050)
        if case:
            cases_2050[case] = cases_2050.get(case, 0.0) + ligne["montant"]
    for code in sorted(cases_2050):
        ET.SubElement(f2050, "case", code=code,
                      libelle=nom.CASES_2050.get(code, ""),
                      montant=_fmt(cases_2050[code]))
    ET.SubElement(f2050, "case", code="BR", libelle=nom.CASES_2050["BR"],
                  montant=_fmt(bl["total_actif"]))

    # --- 2051 : bilan passif ---
    f2051 = ET.SubElement(root, "formulaire", numero="2051", titre="Bilan — passif")
    cases_2051: dict[str, float] = {}
    for ligne in bl["passif"]:
        if ligne["numero"] == "":
            continue
        case = _prefix_match(ligne["numero"], nom.COMPTE_TO_CASE_2051)
        if case:
            cases_2051[case] = cases_2051.get(case, 0.0) + ligne["montant"]
    ET.SubElement(f2051, "case", code="DF", libelle=nom.CASES_2051["DF"],
                  montant=_fmt(cr["resultat"]))
    for code in sorted(cases_2051):
        ET.SubElement(f2051, "case", code=code,
                      libelle=nom.CASES_2051.get(code, ""),
                      montant=_fmt(cases_2051[code]))
    ET.SubElement(f2051, "case", code="DY", libelle=nom.CASES_2051["DY"],
                  montant=_fmt(bl["total_passif"]))

    # --- 2052/2053 : compte de résultat ---
    f2052 = ET.SubElement(root, "formulaire", numero="2052", titre="Compte de résultat (charges)")
    f2053 = ET.SubElement(root, "formulaire", numero="2053", titre="Compte de résultat (produits)")
    cases_charges: dict[str, float] = {}
    cases_produits: dict[str, float] = {}
    for ligne in cr["charges"]:
        case = _prefix_match(ligne["numero"], nom.COMPTE_TO_CASE_2052)
        if case:
            cases_charges[case] = cases_charges.get(case, 0.0) + ligne["montant"]
    for ligne in cr["produits"]:
        case = _prefix_match(ligne["numero"], nom.COMPTE_TO_CASE_2052)
        if case:
            cases_produits[case] = cases_produits.get(case, 0.0) + ligne["montant"]
    for code in sorted(cases_produits):
        ET.SubElement(f2053, "case", code=code,
                      libelle=nom.CASES_2052.get(code, ""),
                      montant=_fmt(cases_produits[code]))
    ET.SubElement(f2053, "case", code="HL", libelle=nom.CASES_2052["HL"],
                  montant=_fmt(cr["total_produits"] + cr["total_charges"]))
    for code in sorted(cases_charges):
        ET.SubElement(f2052, "case", code=code,
                      libelle=nom.CASES_2052.get(code, ""),
                      montant=_fmt(cases_charges[code]))
    ET.SubElement(f2052, "case", code="HM", libelle=nom.CASES_2052["HM"],
                  montant=_fmt(cr["total_charges"]))
    ET.SubElement(f2052, "case", code="HN", libelle=nom.CASES_2052["HN"],
                  montant=_fmt(cr["resultat"]))

    return ET.tostring(root, encoding="unicode")


def liasse_sci_ir_xml(data: dict, siren: str = "", societe: str = "") -> str:
    """Génère la déclaration 2072-S (SCI à l'IR, revenus fonciers) en XML avec cases."""
    soldes = _soldes_par_compte(data)
    cr = compte_resultat(data)

    root = ET.Element("declaration", type="2072-S", millésime="2026", siren=siren, societe=societe)

    # --- Formulaire principal 2072-S : cadre R ---
    f2072 = ET.SubElement(root, "formulaire", numero="2072-S", titre="Déclaration revenus fonciers SCI")
    cases_r: dict[str, float] = {}
    for numero, solde in soldes.items():
        case = _prefix_match(numero, nom.COMPTE_TO_CASE_2072)
        if case:
            cases_r[case] = cases_r.get(case, 0.0) + abs(solde)

    r1 = cases_r.get("R1", 0.0)
    r2 = cases_r.get("R2", 0.0)
    r3 = cases_r.get("R3", 0.0)
    r4 = cases_r.get("R4", 0.0)
    r5 = r1 - r2 - r3 - r4

    for code in ["R1", "R2", "R3", "R4", "R5"]:
        montant = {"R1": r1, "R2": r2, "R3": r3, "R4": r4, "R5": r5}[code]
        ET.SubElement(f2072, "case", code=code,
                      libelle=nom.CASES_2072_R[code],
                      montant=_fmt(montant))

    # --- Annexe A1 : détail par immeuble (simplifié : un seul cadre VII) ---
    a1 = ET.SubElement(root, "annexe", numero="2072-S-A1", titre="Détail par immeuble")
    for code in ["5", "9", "16", "17", "18", "21", "23"]:
        montant = {"5": r1, "9": r2, "16": r3, "17": r4, "18": r5, "21": r5, "23": r5}.get(code, 0.0)
        ET.SubElement(a1, "ligne", numero=code,
                      libelle=nom.CASES_2072_A1.get(code, ""),
                      montant=_fmt(montant))

    return ET.tostring(root, encoding="unicode")


def generer_liasse_xml(type_societe: str, data: dict, siren: str = "", societe: str = "") -> str:
    """Dispatch selon le type de société."""
    if type_societe == "SCI_IR":
        return liasse_sci_ir_xml(data, siren=siren, societe=societe)
    elif type_societe in ("SCI_IS", "SAS_IS"):
        return liasse_is_xml(data, siren=siren, societe=societe)
    else:
        return liasse_is_xml(data, siren=siren, societe=societe)
