#!/usr/bin/env python3
"""Procédure d'installation des poids IA (EF-25, version procédure manuelle).

Usage :
    python tools/install-models.py              # LLM + OCR
    python tools/install-models.py --only llm
    python tools/install-models.py --only ocr

Les poids sont téléchargés dans <DATA_DIR>/models/ (défaut : ./data/models).
Aucune API HTTP exposée : installation manuelle à l'installation du poste.
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.models import MODELS, download_model


def main() -> int:
    parser = argparse.ArgumentParser(description="Installe les poids LLM/OCR (hors ligne ensuite)")
    parser.add_argument("--only", choices=["llm", "ocr"], default=None)
    parser.add_argument("--data-dir", default=os.environ.get("FLOW_DATA_DIR", "data"))
    args = parser.parse_args()

    targets = [args.only] if args.only else list(MODELS.keys())
    failed = False
    for name in targets:
        print(f"==> Téléchargement du modèle « {name} » ({MODELS[name]['repo']})…")
        result = download_model(args.data_dir, name)
        if result.get("ok"):
            print(f"    OK — {MODELS[name]['label']} prêt dans {args.data_dir}/models/{name}/")
        else:
            failed = True
            print(f"    ERREUR : {result.get('error')}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
