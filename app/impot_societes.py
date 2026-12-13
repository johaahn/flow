"""Module dédié à l'IS : calcul de l'impôt sur les sociétés et cerfa 2065 (XML/PDF)."""

import xml.etree.ElementTree as ET

from app.liasse import compte_resultat, _fmt
from app.pdf import make_pdf

TAUX_NORMAL = 0.25
TAUX_REDUIT = 0.15
SEUIL_TAUX_REDUIT = 42_500.0


def calcul_is(data: dict) -> dict:
    """IS à partir du résultat comptable (écritures validées). Taux 25 %, 15 % PME ≤ 42 500 €."""
    cr = compte_resultat(data)
    benefice = cr["resultat"]
    if benefice <= 0:
        is_dû = 0.0
    else:
        is_dû = TAUX_REDUIT * min(benefice, SEUIL_TAUX_REDUIT) + TAUX_NORMAL * max(0.0, benefice - SEUIL_TAUX_REDUIT)
    return {
        "benefice": round(benefice, 2),
        "taux_normal": TAUX_NORMAL,
        "taux_reduit": TAUX_REDUIT,
        "seuil_taux_reduit": SEUIL_TAUX_REDUIT,
        "is": round(is_dû, 2),
    }


def cerfa_2065_xml(data: dict) -> str:
    res = calcul_is(data)
    root = ET.Element("cerfa", type="is", formulaire="2065")
    ET.SubElement(root, "beneficeComptable", montant=_fmt(res["benefice"]))
    ET.SubElement(root, "tauxNormal", valeur=str(res["taux_normal"]))
    ET.SubElement(root, "tauxReduitPME", valeur=str(res["taux_reduit"]), seuil=_fmt(res["seuil_taux_reduit"]))
    ET.SubElement(root, "isDu", montant=_fmt(res["is"]))
    return ET.tostring(root, encoding="unicode")


def cerfa_2065_pdf(data: dict) -> bytes:
    res = calcul_is(data)
    lines = [
        "2065 — Déclaration de résultat (IS)",
        f"Bénéfice comptable : {_fmt(res['benefice'])}",
        f"Taux normal : {res['taux_normal']:.0%} — taux réduit PME : {res['taux_reduit']:.0%} jusqu'à {_fmt(res['seuil_taux_reduit'])} €",
        f"IS dû : {_fmt(res['is'])} €",
    ]
    return make_pdf("Cerfa 2065 — IS", lines)
