"""Conversion d'un PDF de liasse fiscale en XML structuré (avec numéros de cases).

Pipeline : extraction texte PDF (couche texte + OCR PaddleOCR hors ligne si scanné),
puis parsing des formulaires (2050/2051/2052/2053/2065/2072-S) et de leurs cases.
Si un LLM est configuré (FLOW_LLM_MODEL / FLOW_LLM_ENDPOINT), il est utilisé pour
structurer le texte brut ; sinon repli sur un parsing regex déterministe.
"""

import re
import xml.etree.ElementTree as ET

from app import llm, nomenclature as nom, ocr

_FORMULAIRES_RE = re.compile(
    r"(?:N°|N|n°)\s*(2050|2051|2052|2053|2065|2072)[\s\-–]*(?:SD|LIASSE|S)?", re.IGNORECASE
)
_CASE_RE = re.compile(
    r"^\s*([A-Z]{1,2}\d?|\d{1,2}[A-Z]?|[A-Z]{2})\b.*?([\d\s]+[.,]\d{2})\s*$"
)
_MONTANT_RE = re.compile(r"([\d\s]+[.,]\d{2})\s*$")
_CODE_RE = re.compile(r"^([A-Z]{1,2}\d?|\d{1,2}[A-Z]?|[A-Z]{2})\b")


def _parse_cases_regex(texte: str) -> dict[str, dict[str, float]]:
    """Parse déterministe : regroupe les cases par formulaire détecté."""
    resultats: dict[str, dict[str, float]] = {}
    courant = None
    for ligne in texte.splitlines():
        m = _FORMULAIRES_RE.search(ligne)
        if m:
            courant = m.group(1)
            resultats.setdefault(courant, {})
            continue
        if courant is None:
            continue
        ligne = ligne.strip()
        if not ligne:
            continue
        mm = _MONTANT_RE.search(ligne)
        if not mm:
            continue
        montant_str = mm.group(1)
        try:
            montant = float(montant_str.replace(" ", "").replace(",", "."))
        except ValueError:
            continue
        code_part = ligne[: mm.start()].strip()
        cm = _CODE_RE.match(code_part)
        if cm:
            code = cm.group(1)
            resultats[courant][code] = montant
    return resultats


def _parse_avec_llm(texte: str) -> dict[str, dict[str, float]] | None:
    """Utilise le LLM pour structurer le texte en cases par formulaire."""
    prompt = (
        "Voici le texte brut d'une liasse fiscale (PDF OCR). Identifie chaque formulaire "
        "(2050, 2051, 2052, 2053, 2065, 2072-S) et pour chacun liste les cases avec leur code "
        "(ex: FL, AA, R1) et leur montant en euros.\n"
        "Réponds UNIQUEMENT en JSON : {\"2050\": {\"AA\": 10000.0, ...}, \"2052\": {...}}.\n\n"
        "TEXTE:\n" + texte[:8000]
    )
    try:
        raw = llm.generate(prompt)
        start = raw.find("{")
        end = raw.rfind("}")
        if start == -1 or end == -1:
            return None
        import json
        data = json.loads(raw[start : end + 1])
        out: dict[str, dict[str, float]] = {}
        for form, cases in data.items():
            if isinstance(cases, dict):
                out[str(form)] = {str(k): float(v) for k, v in cases.items() if isinstance(v, (int, float))}
        return out if out else None
    except (llm.LlmUnavailable, ValueError, KeyError):
        return None


def pdf_liasse_vers_xml(pdf_bytes: bytes, siren: str = "", societe: str = "") -> str:
    """Convertit un PDF de liasse fiscale en XML structuré avec les numéros de cases."""
    texte = ocr.extract_text_from_pdf(pdf_bytes)

    cases = _parse_avec_llm(texte)
    if cases is None:
        cases = _parse_cases_regex(texte)

    type_detecte = "2072-S" if "2072" in cases else ("2065" if "2065" in cases else "IS")

    root = ET.Element("liasseFiscale", source="pdf", siren=siren, societe=societe,
                       type=type_detecte, millésime="2026")

    titres = {
        "2050": "Bilan — actif", "2051": "Bilan — passif",
        "2052": "Compte de résultat (charges)", "2053": "Compte de résultat (produits)",
        "2065": "Déclaration de résultat IS", "2072-S": "Déclaration revenus fonciers SCI",
        "2072": "Déclaration revenus fonciers SCI",
    }
    nomenclatures = {
        "2050": nom.CASES_2050, "2051": nom.CASES_2051,
        "2052": nom.CASES_2052, "2053": nom.CASES_2052,
        "2065": nom.CASES_2065, "2072": nom.CASES_2072_R, "2072-S": nom.CASES_2072_R,
    }

    for numero in sorted(cases.keys()):
        f = ET.SubElement(root, "formulaire", numero=numero,
                          titre=titres.get(numero, f"Formulaire {numero}"))
        nomenclature = nomenclatures.get(numero, {})
        for code in sorted(cases[numero].keys()):
            ET.SubElement(f, "case", code=code,
                          libelle=nomenclature.get(code, ""),
                          montant=f"{cases[numero][code]:.2f}")

    return ET.tostring(root, encoding="unicode")
