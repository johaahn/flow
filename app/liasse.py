"""Module dédié à la liasse : grand livre, compte de résultat, bilan (plaquette), liasse cerfa.

Tous les documents sont calculés à partir des écritures **validées** (état EF-8) de la base
client, et produits en XML ou PDF.
"""

import xml.etree.ElementTree as ET

from app.pdf import make_pdf

CLASSES_ACTIF = ("2", "3", "5")
CLASSE_TIERS = "4"
CLASSE_PASSIF = "1"
CLASSE_CHARGES = "6"
CLASSE_PRODUITS = "7"


def _comptes_index(data: dict) -> dict:
    return {c["id"]: c for c in data["comptes"]}


def _ecritures_valides(data: dict) -> list[dict]:
    return [e for e in data["ecritures"] if (e.get("etat") or "brouillon") == "valide"]


def _soldes(data: dict) -> dict:
    """Solde (debit, credit) par compte, écritures validées uniquement."""
    soldes: dict[int, list[float]] = {}
    for e in _ecritures_valides(data):
        d, c = soldes.get(e["compte_id"], [0.0, 0.0])
        soldes[e["compte_id"]] = [d + float(e["debit"]), c + float(e["credit"])]
    return soldes


def grand_livre(data: dict) -> list[dict]:
    """Grand livre : écritures validées regroupées par compte, avec solde par compte."""
    comptes = _comptes_index(data)
    journaux = {j["id"]: j for j in data["journaux"]}
    par_compte: dict[int, list[dict]] = {}
    for e in _ecritures_valides(data):
        par_compte.setdefault(e["compte_id"], []).append(e)
    result = []
    for cid, ecritures in par_compte.items():
        c = comptes.get(cid, {})
        ecritures.sort(key=lambda e: (e["date"], e["id"]))
        debit = sum(float(e["debit"]) for e in ecritures)
        credit = sum(float(e["credit"]) for e in ecritures)
        result.append(
            {
                "numero": c.get("numero", ""),
                "libelle": c.get("libelle", ""),
                "solde": debit - credit,
                "ecritures": [
                    {
                        "date": e["date"],
                        "journal": journaux.get(e["journal_id"], {}).get("code", ""),
                        "ecriture_num": e.get("ecriture_num") or "",
                        "libelle": e["libelle"],
                        "piece_ref": e.get("piece_ref", ""),
                        "debit": float(e["debit"]),
                        "credit": float(e["credit"]),
                    }
                    for e in ecritures
                ],
            }
        )
    result.sort(key=lambda c: c["numero"])
    return result


def compte_resultat(data: dict) -> dict:
    comptes = _comptes_index(data)
    soldes = _soldes(data)
    charges, produits = [], []
    for cid, (d, c) in soldes.items():
        numero = comptes.get(cid, {}).get("numero", "")
        ligne = {
            "numero": numero,
            "libelle": comptes.get(cid, {}).get("libelle", ""),
            "montant": round(d - c, 2) if numero.startswith(CLASSE_CHARGES) else round(c - d, 2),
        }
        if numero.startswith(CLASSE_CHARGES):
            charges.append(ligne)
        elif numero.startswith(CLASSE_PRODUITS):
            produits.append(ligne)
    total_charges = round(sum(l["montant"] for l in charges), 2)
    total_produits = round(sum(l["montant"] for l in produits), 2)
    return {
        "charges": sorted(charges, key=lambda l: l["numero"]),
        "produits": sorted(produits, key=lambda l: l["numero"]),
        "total_charges": total_charges,
        "total_produits": total_produits,
        "resultat": round(total_produits - total_charges, 2),
    }


def bilan(data: dict) -> dict:
    """Actif (classes 2, 3, 5 + tiers débiteurs) / passif (classe 1 + tiers créditeurs + résultat)."""
    comptes = _comptes_index(data)
    soldes = _soldes(data)
    cr = compte_resultat(data)
    actif, passif = [], []
    for cid, (d, c) in soldes.items():
        numero = comptes.get(cid, {}).get("numero", "")
        solde = round(d - c, 2)
        ligne = {"numero": numero, "libelle": comptes.get(cid, {}).get("libelle", ""), "montant": abs(solde)}
        if numero.startswith(CLASSES_ACTIF):
            if solde >= 0:
                actif.append(ligne)
            else:
                passif.append({**ligne, "montant": abs(solde)})
        elif numero.startswith(CLASSE_PASSIF):
            passif.append({**ligne, "montant": round(c - d, 2)})
        elif numero.startswith(CLASSE_TIERS):
            if solde >= 0:
                actif.append(ligne)
            else:
                passif.append({**ligne, "montant": round(c - d, 2)})
    total_actif = round(sum(l["montant"] for l in actif), 2)
    passif.append({"numero": "", "libelle": "Résultat de l'exercice", "montant": cr["resultat"]})
    total_passif = round(sum(l["montant"] for l in passif), 2)
    return {
        "actif": sorted(actif, key=lambda l: l["numero"]),
        "passif": sorted(passif, key=lambda l: l["numero"]),
        "total_actif": total_actif,
        "total_passif": total_passif,
    }


def plaquette(data: dict) -> dict:
    return {"bilan": bilan(data), "compte_de_resultat": compte_resultat(data)}


def _fmt(v: float) -> str:
    return f"{v:.2f}"


def grand_livre_xml(data: dict) -> str:
    root = ET.Element("grandLivre")
    for c in grand_livre(data):
        el = ET.SubElement(root, "compte", numero=c["numero"], libelle=c["libelle"], solde=_fmt(c["solde"]))
        for e in c["ecritures"]:
            ET.SubElement(
                el, "ecriture", date=e["date"], journal=e["journal"],
                libelle=e["libelle"], pieceRef=e.get("piece_ref") or "",
                debit=_fmt(e["debit"]), credit=_fmt(e["credit"]),
            )
    return ET.tostring(root, encoding="unicode")


def grand_livre_pdf(data: dict) -> bytes:
    lines = []
    for c in grand_livre(data):
        lines.append(f"{c['numero']} — {c['libelle']}  solde {_fmt(c['solde'])}")
        for e in c["ecritures"]:
            lines.append(
                f"  {e['date']} {e['journal']} {e['libelle']} ({e['piece_ref']}) "
                f"D:{_fmt(e['debit'])} C:{_fmt(e['credit'])}"
            )
    return make_pdf("Grand livre", lines)


def compte_resultat_xml(cr: dict) -> str:
    root = ET.Element("compteDeResultat")
    ch = ET.SubElement(root, "charges", total=_fmt(cr["total_charges"]))
    for l in cr["charges"]:
        ET.SubElement(ch, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    pr = ET.SubElement(root, "produits", total=_fmt(cr["total_produits"]))
    for l in cr["produits"]:
        ET.SubElement(pr, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    ET.SubElement(root, "resultat", montant=_fmt(cr["resultat"]))
    return ET.tostring(root, encoding="unicode")


def compte_resultat_pdf(cr: dict) -> bytes:
    lines = ["CHARGES (classe 6)"]
    for l in cr["charges"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"Total charges: {_fmt(cr['total_charges'])}")
    lines.append("PRODUITS (classe 7)")
    for l in cr["produits"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"Total produits: {_fmt(cr['total_produits'])}")
    lines.append(f"RESULTAT: {_fmt(cr['resultat'])}")
    return make_pdf("Compte de résultat", lines)


def plaquette_xml(pl: dict) -> str:
    root = ET.Element("plaquette")
    b = ET.SubElement(root, "bilan")
    a = ET.SubElement(b, "actif", total=_fmt(pl["bilan"]["total_actif"]))
    for l in pl["bilan"]["actif"]:
        ET.SubElement(a, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    p = ET.SubElement(b, "passif", total=_fmt(pl["bilan"]["total_passif"]))
    for l in pl["bilan"]["passif"]:
        ET.SubElement(p, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    root.append(ET.fromstring(compte_resultat_xml(pl["compte_de_resultat"])))
    return ET.tostring(root, encoding="unicode")


def plaquette_pdf(pl: dict) -> bytes:
    lines = ["BILAN — ACTIF"]
    for l in pl["bilan"]["actif"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"Total actif: {_fmt(pl['bilan']['total_actif'])}")
    lines.append("BILAN — PASSIF")
    for l in pl["bilan"]["passif"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"Total passif: {_fmt(pl['bilan']['total_passif'])}")
    cr = pl["compte_de_resultat"]
    lines.append("COMPTE DE RESULTAT")
    lines.append(f"  Charges: {_fmt(cr['total_charges'])}  Produits: {_fmt(cr['total_produits'])}")
    lines.append(f"  Résultat: {_fmt(cr['resultat'])}")
    return make_pdf("Plaquette (bilan + compte de résultat)", lines)


def liasse_cerfa_xml(data: dict) -> str:
    """Cerfa de la liasse : 2050 (bilan actif), 2051 (bilan passif), 2052 (compte de résultat)."""
    pl = plaquette(data)
    root = ET.Element("cerfa", type="liasse", siren="")
    b2050 = ET.SubElement(root, "formulaire", numero="2050", titre="Bilan — actif")
    for l in pl["bilan"]["actif"]:
        ET.SubElement(b2050, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    ET.SubElement(b2050, "total", montant=_fmt(pl["bilan"]["total_actif"]))
    b2051 = ET.SubElement(root, "formulaire", numero="2051", titre="Bilan — passif")
    for l in pl["bilan"]["passif"]:
        ET.SubElement(b2051, "ligne", numero=l["numero"], libelle=l["libelle"], montant=_fmt(l["montant"]))
    ET.SubElement(b2051, "total", montant=_fmt(pl["bilan"]["total_passif"]))
    b2052 = ET.SubElement(root, "formulaire", numero="2052", titre="Compte de résultat")
    ET.SubElement(b2052, "totalCharges", montant=_fmt(pl["compte_de_resultat"]["total_charges"]))
    ET.SubElement(b2052, "totalProduits", montant=_fmt(pl["compte_de_resultat"]["total_produits"]))
    ET.SubElement(b2052, "resultat", montant=_fmt(pl["compte_de_resultat"]["resultat"]))
    return ET.tostring(root, encoding="unicode")


def liasse_pdf(data: dict) -> bytes:
    return make_pdf("Liasse fiscale (2050/2051/2052)", _liasse_lines(plaquette(data)))


def _liasse_lines(pl: dict) -> list[str]:
    lines = ["2050 — BILAN ACTIF"]
    for l in pl["bilan"]["actif"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"  Total actif {_fmt(pl['bilan']['total_actif'])}")
    lines += ["2051 — BILAN PASSIF"]
    for l in pl["bilan"]["passif"]:
        lines.append(f"  {l['numero']} {l['libelle']} {_fmt(l['montant'])}")
    lines.append(f"  Total passif {_fmt(pl['bilan']['total_passif'])}")
    cr = pl["compte_de_resultat"]
    lines += ["2052 — COMPTE DE RÉSULTAT",
              f"  Charges {_fmt(cr['total_charges'])}  Produits {_fmt(cr['total_produits'])}",
              f"  Résultat {_fmt(cr['resultat'])}"]
    return lines
