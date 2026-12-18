#!/usr/bin/env python3
"""Génère un `liasses/[id]-[millesime].json` depuis une notice/formulaire DGFiP extrait en texte.

Usage :
    python3 tools/generate_liasse_json.py <notice.txt|notice.md> --id 2065 --millesime 2026 \
        [--out app/static/liasses/2065-2026.json]

La source est un texte extrait du PDF officiel (OCR) ou un markdown de notice :
les lignes de cases sont reconnues (table markdown `| AA | libellé | type |` ou
lignes « AA Libellé... »). Le JSON produit est dérivé d'un document public DGFiP
et peut être commité. Ne JAMAIS utiliser ce script sur des documents TELEDEC
(schemas api-doc) : ceux-ci ne sont pas versionnés.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

CASE_MD = re.compile(r"^\|\s*([0-9A-Z]{1,4})\s*\|\s*(.+?)\s*\|\s*([a-zé ]+)?\|?\s*$", re.I)
CASE_TXT = re.compile(r"^\s*([0-9A-Z]{2,4})\s+([A-ZÀ-Ü][^|]{3,80})$")
CASE_LIGNE = re.compile(r"(?i)\bLIGNE\s+([0-9A-Z]{2,4})\b[:\s]+(.{3,80})")
CASE_CELL = re.compile(r"^\|\s*([0-9A-Z]{2,4})\s*\|\s*([^|]{3,80})\|")
CASE_CODES_ROW = re.compile(r"^(?:\|\s*[0-9A-Z]{2,4}\s*\|?)+\s*$")
CASE_ROW_END = re.compile(r"^(.{3,80}?)\|[^|]*\|\s*([0-9A-Z]{2,4})\s*\|?\s*$")
CASE_ROW_END_LETTER = re.compile(r"^(.{3,80}?)\|[^|]*\|\s*\*\*([a-j])\*\*\s*\|?\s*$")
CASE_LIGNE2 = re.compile(r"(?i)\b(?:case|ligne)\s+([IVX]+-[A-Z][0-9]{2}|[0-9]{2}[A-Z]?)\b[:\s]+(.{3,80})")
CASE_CELL2 = re.compile(r"(?i)^\|\s*(?:case|ligne)\s+([IVX]+-[A-Z][0-9]{2}|[0-9]{2}[A-Z]?)\s*\|\s*(.{3,80}?)\s*\|")
CASE_LETTER = re.compile(r"([^|]{3,80}?)\s*\*\*([a-j])\*\*")  # Libellé… **a** (cases en lettres)


def _ok(code: str, label: str) -> bool:
    if "|" in label or len(label) > 100:
        return False
    return bool(re.fullmatch(r"[0-9A-Z]{2,4}", code)) and not code.isdigit()


def extract_cases(text: str) -> list[dict]:
    cases = {}
    for line in text.splitlines():
        line = line.strip()
        for m in (CASE_MD.match(line), CASE_CELL.match(line)):
            if m and not set(m.group(1)) <= {"-"}:
                code, label = m.group(1).upper(), m.group(2).strip(" *")
                if code not in cases and _ok(code, label):
                    cases[code] = {"code": code, "label": label, "type": "montant"}
        for m2 in CASE_LIGNE2.finditer(line):
            code, label = m2.group(1).upper(), m2.group(2).strip()
            if code not in cases and _ok(code, label):
                cases[code] = {"code": code, "label": label[:100], "type": "montant"}
        m2 = CASE_CELL2.match(line)
        if m2:
            code, label = m2.group(1).upper(), m2.group(2).strip(" *")
            if code not in cases and _ok(code, label):
                cases[code] = {"code": code, "label": label[:100], "type": "montant"}
        m = CASE_LIGNE.search(line)
        if m and m.group(1).upper() not in cases and _ok(m.group(1).upper(), m.group(2).strip()):
            cases[m.group(1).upper()] = {"code": m.group(1).upper(), "label": m.group(2).strip(), "type": "montant"}
        m = CASE_TXT.match(line)
        if m:
            code, label = m.group(1).upper(), m.group(2).strip()
            if code not in cases and _ok(code, label):
                cases[code] = {"code": code, "label": label, "type": "montant"}
        if CASE_CODES_ROW.match(line):  # ligne de cases seules : | AA |  | AC |
            for code in re.findall(r"([0-9A-Z]{2,4})", line):
                if _ok(code, "") and code not in cases:
                    cases[code] = {"code": code, "label": "", "type": "montant"}
        m = CASE_ROW_END.match(line)  # libellé ... | code en dernière cellule
        if m:
            code, label = m.group(2).upper(), m.group(1).strip(" *|")
            if code not in cases and _ok(code, label):
                cases[code] = {"code": code, "label": label, "type": "montant"}
        m = CASE_ROW_END_LETTER.match(line)  # Libellé | … | **a** (lettre en dernière cellule)
        if m:
            code, label = m.group(2), m.group(1).strip(" *|:")
            if code not in cases and label:
                cases[code] = {"code": code, "label": label[:100], "type": "montant"}
        for lm in CASE_LETTER.finditer(line):  # Libellé… **a** : code en lettre après le libellé
            label, code = lm.group(1).strip(" *|:"), lm.group(2)
            if code not in cases and label:
                cases[code] = {"code": code, "label": label[:100], "type": "montant"}
    return [cases[k] for k in sorted(cases)]


def build_spec(notice_text: str, form_id: str, millesime: int, label: str, bloc: str, endpoint: str) -> dict:
    return {
        "id": form_id,
        "label": label,
        "millesime": millesime,
        "source": "DGFiP — formulaire/notice officiel impots.gouv.fr",
        "endpoint": endpoint,
        "bloc": bloc,
        "cases": extract_cases(notice_text),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("notice", help="fichier texte/markdown extrait du PDF officiel DGFiP")
    ap.add_argument("--id", required=True, help="ex. 2065")
    ap.add_argument("--millesime", type=int, required=True)
    ap.add_argument("--label", default="")
    ap.add_argument("--bloc", default="", help="clé de bloc marque blanche TELEDEC (ex. 3310CA3, zones_formulaires pour la liasse)")
    ap.add_argument("--endpoint", default="declaration-marque-blanche")
    ap.add_argument("--out", help="défaut app/static/liasses/<id>-<millesime>.json")
    args = ap.parse_args(argv)

    text = Path(args.notice).read_text(encoding="utf-8")
    spec = build_spec(text, args.id, args.millesime, args.label or f"Formulaire {args.id}", args.bloc, args.endpoint)
    out = Path(args.out or f"app/static/liasses/{args.id}-{args.millesime}.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{out} — {len(spec['cases'])} cases extraites")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
