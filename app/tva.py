"""Module dédié à la TVA : calcul TVA (collectée/déductible/à payer) et cerfa 3310-CA3 (XML/PDF)."""

import xml.etree.ElementTree as ET

from app.liasse import _comptes_index, _soldes, _fmt
from app.pdf import make_pdf


def calcul_tva(data: dict) -> dict:
    """TVA de la période : collectée (comptes 4457), déductible (comptes 4456), à payer / crédit."""
    comptes = _comptes_index(data)
    soldes = _soldes(data)
    collectee = 0.0
    deductible = 0.0
    for cid, (d, c) in soldes.items():
        numero = comptes.get(cid, {}).get("numero", "")
        if numero.startswith("4457"):
            collectee += c - d
        elif numero.startswith("4456"):
            deductible += d - c
    collectee = round(collectee, 2)
    deductible = round(deductible, 2)
    a_payer = round(collectee - deductible, 2)
    return {
        "collectee": collectee,
        "deductible": deductible,
        "a_payer": a_payer if a_payer >= 0 else 0.0,
        "credit_tva": -a_payer if a_payer < 0 else 0.0,
    }


def cerfa_3310_xml(data: dict) -> str:
    res = calcul_tva(data)
    root = ET.Element("cerfa", type="tva", formulaire="3310-CA3")
    ET.SubElement(root, "tvaCollectee", montant=_fmt(res["collectee"]))
    ET.SubElement(root, "tvaDeductible", montant=_fmt(res["deductible"]))
    ET.SubElement(root, "tvaAPayer", montant=_fmt(res["a_payer"]))
    ET.SubElement(root, "creditTva", montant=_fmt(res["credit_tva"]))
    return ET.tostring(root, encoding="unicode")


def cerfa_3310_pdf(data: dict) -> bytes:
    res = calcul_tva(data)
    lines = [
        "3310-CA3 — Déclaration de TVA",
        f"TVA collectée (4457) : {_fmt(res['collectee'])} €",
        f"TVA déductible (4456) : {_fmt(res['deductible'])} €",
        f"TVA à payer : {_fmt(res['a_payer'])} €",
        f"Crédit de TVA : {_fmt(res['credit_tva'])} €",
    ]
    return make_pdf("Cerfa 3310-CA3 — TVA", lines)
