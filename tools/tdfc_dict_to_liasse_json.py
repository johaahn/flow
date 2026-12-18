#!/usr/bin/env python3
"""Convertit le dictionnaire officiel EDI-TDFC (XLS DGFiP) en specs `liasses/[id]-2026.json`.

Source : dictionnaire_tdfc_<campagne>_editeurs_v2026.xls (impots.gouv.fr, cahier des charges EDI-TDFC),
feuille du millésime, colonnes : Imprimé, Code EDI (case), Libellé.
Produit une spec COMPLÈTE par formulaire (toutes les cases, libellés officiels).

Usage :
    python3 tools/tdfc_dict_to_liasse_json.py /chemin/dictionnaire_tdfc.xls [--millesime 2026] [--out app/static/liasses]
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import xlrd

# id Flow -> préfixe d'imprimé TDFC (feuilles 2026 : 2033A..G, 2072S, 2072SA1…)
FORM_TO_TDFC = {
    "2065": "2065", "2050": "2050", "2031": "2031", "2035": "2035",
    "2033": "2033", "2072": "2072",
    "2051": "2051", "2052": "2052", "2053": "2053", "2058A": "2058A", "2058C": "2058C", "2059G": "2059G",
}
# formulaires hors liasse TDFC : extraits de leur notice officielle (codes LIGNE / lignes)
NOTICE_FORMS = {"3310CA3", "2571", "2572"}

BLOC = {"3310CA3": "3310CA3", "2571": "2571", "2572": "2572"}
ENDPOINT = {"3310CA3": "declaration-marque-blanche", "2571": "declaration-marque-blanche", "2572": "declaration-marque-blanche"}


def extract_form(xls_path: str, imprime: str, sheet: str, prefix_match: bool = False) -> list[dict]:
    wb = xlrd.open_workbook(xls_path)
    sh = wb.sheet_by_name(sheet)
    seen, cases = set(), []
    for r in range(1, sh.nrows):
        form = str(sh.cell_value(r, 3)).replace(".0", "")
        if not (form.startswith(imprime) if prefix_match else form == imprime):
            continue
        code = str(sh.cell_value(r, 5)).strip()
        label = str(sh.cell_value(r, 10)).strip()
        if not code or code in seen:
            continue
        seen.add(code)
        cases.append({"code": code, "label": label, "type": "montant"})
    return cases


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("xls")
    ap.add_argument("--millesime", type=int, default=2026)
    ap.add_argument("--out", default="app/static/liasses")
    args = ap.parse_args(argv)

    sheet = str(args.millesime)  # feuille "2026"
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    index = {}
    for form_id, prefix in FORM_TO_TDFC.items():
        cases = extract_form(args.xls, prefix, sheet, prefix_match=True)
        if not cases:
            print(f"{form_id}: aucune case trouvée (imprimés {prefix}*)")
            continue
        spec = {
            "id": form_id,
            "label": f"Formulaire {form_id} (DGFiP {args.millesime})",
            "millesime": args.millesime,
            "source": f"Dictionnaire EDI-TDFC officiel DGFiP, campagne {args.millesime} (impots.gouv.fr)",
            "endpoint": ENDPOINT.get(form_id, "liasse"),
            "bloc": BLOC.get(form_id, "zones_formulaires"),
            "cases": cases,
        }
        path = out / f"{form_id}-{args.millesime}.json"
        path.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        index[form_id] = [args.millesime]
        print(f"{path} — {len(cases)} cases complètes")
    (out / "index.json").write_text(json.dumps({
        "forms": index, "source": "Dictionnaire EDI-TDFC officiel DGFiP",
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
