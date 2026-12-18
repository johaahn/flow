#!/usr/bin/env python3
"""Enrichit les `liasses/[id]-[millesime].json` avec les règles `source` (mapping compte → case)
issues de app/nomenclature.py (COMPTE_TO_CASE_*), et marque les cases non soldées.

- case trouvée dans un mapping → source = { comptes: "<prefix>*", op: "debit-credit"|"credit-debit" }
  (op déduit de la classe : 2xx/6xx = solde débit, 1xx/7xx = solde crédit ; 4xx selon mapping 2050/2051)
- case absente des mappings (texte, case à cocher, identité, total calculé) →
  source = { "type": "manuel" } (laissée vide côté client, remplie à la main ou calculée)

Affiche le % de couverture (cases avec source balance / cases totales) par liasse.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

NOMENCLATURE = Path(__file__).resolve().parents[1] / "app" / "nomenclature.py"
LIASSES = Path(__file__).resolve().parents[1] / "app" / "static" / "liasses"

# formulaire JSON -> table nomenclature
FORM_TO_MAPPING = {
    "2050": "COMPTE_TO_CASE_2050",
    "2051": "COMPTE_TO_CASE_2051",
    "2052": "COMPTE_TO_CASE_2052",
    "2072": "COMPTE_TO_CASE_2072",
    "3310CA3": "COMPTE_TO_CASE_3310CA3",
    "2051": "COMPTE_TO_CASE_2051",
    "2052": "COMPTE_TO_CASE_2052",
}

RESULTAT_FORMS = {"2065", "2031", "2033", "2035", "2058C"}


def load_mappings() -> dict[str, dict[str, str]]:
    src = NOMENCLATURE.read_text(encoding="utf-8")
    out = {}
    for m in re.finditer(r"(COMPTE_TO_CASE_\w+)\s*=\s*\{(.*?)\n\}", src, re.S):
        body = m.group(2)
        pairs = re.findall(r'"([0-9]+\*?)"\s*:\s*"([0-9A-Z]+)"', body)
        out[m.group(1)] = dict(pairs)
    return out


def op_for(prefix: str) -> str:
    """Sens du solde selon la classe comptable du préfixe."""
    if prefix[0] in "267":  # actif immobilisé/charges → solde débit
        return "debit-credit"
    if prefix[0] in "13":   # capitaux/passif → solde crédit
        return "credit-debit"
    if prefix[0] == "7":    # produits → crédit
        return "credit-debit"
    if prefix[0] == "6":    # charges → débit
        return "debit-credit"
    return "credit-debit"   # 4xx (tiers) : selon bilan, crédit par défaut


def enrich(form: str, mapping: dict[str, str], spec: dict) -> tuple[int, int]:
    """Ajoute source aux cases ; retourne (nb avec source balance, nb total)."""
    existing = {c["code"]: c for c in spec.get("cases", [])}
    if mapping:  # formulaire couvert par nomenclature : reconstruit les cases depuis le mapping
        case_to_prefix: dict[str, str] = {}
        for prefix, case in mapping.items():
            case_to_prefix.setdefault(case, prefix)
        cases = []
        for code in sorted(case_to_prefix):
            prefix = case_to_prefix[code]
            c = existing.get(code, {"code": code, "label": "", "type": "montant"})
            c["source"] = {"comptes": prefix + ("*" if len(prefix) < 6 else ""), "op": op_for(prefix)}
            cases.append(c)
        # cases OCR non reconnues (hors mapping) : manuelles
        for code, c in existing.items():
            if code not in case_to_prefix:
                c.setdefault("source", {"type": "manuel"})
                cases.append(c)
        spec["cases"] = cases
        if form in RESULTAT_FORMS:
            spec["cases"].append({"code": "RESULTAT", "label": "Resultat fiscal (benefice/deficit)", "type": "montant", "source": {"type": "resultat"}})
            return len(case_to_prefix) + 1, len(spec["cases"])
        return len(case_to_prefix), len(cases)
    # pas de mapping : tout est manuel, sauf le résultat fiscal
    for c in spec.get("cases", []):
        c.setdefault("source", {"type": "manuel"})
    if form in RESULTAT_FORMS:
        spec["cases"].append({"code": "RESULTAT", "label": "Resultat fiscal (benefice/deficit)", "type": "montant", "source": {"type": "resultat"}})
        return 1, len(spec["cases"])
    return 0, len(spec.get("cases", []))


def main() -> int:
    mappings = load_mappings()
    print(f"{'liasse':10s} {'cases':>5s} {'avec source':>12s} {'couverture':>10s}")
    for f in sorted(LIASSES.glob("*-2026.json")):
        spec = json.loads(f.read_text(encoding="utf-8"))
        form = spec["id"]
        mapping = mappings.get(FORM_TO_MAPPING.get(form, ""), {})
        n_src, total = enrich(form, mapping, spec)
        f.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        pct = f"{100 * n_src / total:.0f}%" if total else "—"
        print(f"{form:10s} {total:5d} {n_src:12d} {pct:>10s}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
