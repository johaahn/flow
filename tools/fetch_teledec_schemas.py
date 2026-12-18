#!/usr/bin/env python3
"""Télécharge les schémas JSON publiés par TELEDEC (api-doc/schemas).

Usage (depuis un poste avec accès réseau) :
    python3 tools/fetch_teledec_schemas.py [--force]

Variables d'environnement :
    TELEDEC_SCHEMAS_URL  — base de l'endpoint (défaut https://app.teledec.fr/service/api-doc/schemas)
    TELEDEC_SCHEMAS_DIR  — dossier de cache local, HORS dépôt (défaut specs/teledec/schemas,
                           gitignoré : documents TELEDEC jamais versionnés)

Télécharge : index.json, envelope.json, et <form>-<millesime>.json pour chaque
formulaire/millésime listé dans index.json.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

DEFAULT_URL = "https://app.teledec.fr/service/api-doc/schemas"
DEFAULT_DIR = "specs/teledec/schemas"
RETRIES = 3
TIMEOUT = 30


def _fetch(url: str) -> bytes:
    last = None
    for attempt in range(1, RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                return resp.read()
        except Exception as exc:  # réseau, HTTP, timeout
            last = exc
            if attempt < RETRIES:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f"échec GET {url}: {last}")


def _write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def _index_forms(index: dict) -> list[tuple[str, int]]:
    """index.json : {form: [millesimes]} ou {"forms": {form: [...]}} ou liste de fichiers."""
    data = index.get("forms", index) if isinstance(index, dict) else index
    out = []
    if isinstance(data, dict):
        for form, millesimes in data.items():
            for m in millesimes or []:
                out.append((form, int(m)))
    elif isinstance(data, list):
        for name in data:
            stem = str(name).removesuffix(".json")
            parts = stem.rsplit("-", 1)
            if len(parts) == 2 and parts[1].isdigit():
                out.append((parts[0], int(parts[1])))
    return sorted(set(out))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--force", action="store_true", help="retélécharge même si déjà en cache")
    args = ap.parse_args(argv)

    base = os.environ.get("TELEDEC_SCHEMAS_URL", DEFAULT_URL).rstrip("/")
    dest = Path(os.environ.get("TELEDEC_SCHEMAS_DIR", DEFAULT_DIR))

    index_raw = _fetch(f"{base}/index.json")
    _write_atomic(dest / "index.json", index_raw)
    forms = _index_forms(json.loads(index_raw))

    targets = [("envelope", None)] + [(f, m) for f, m in forms]
    ok, skipped, failed = 0, 0, 0
    for form, millesime in targets:
        name = "envelope.json" if millesime is None else f"{form}-{millesime}.json"
        path = dest / name
        if path.exists() and not args.force:
            skipped += 1
            continue
        try:
            _write_atomic(path, _fetch(f"{base}/{name}"))
            ok += 1
            print(f"OK  {name}")
        except RuntimeError as exc:
            failed += 1
            print(f"KO  {name}: {exc}", file=sys.stderr)

    print(f"\n{ok} téléchargé(s), {skipped} déjà en cache, {failed} échec(s) → {dest}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
