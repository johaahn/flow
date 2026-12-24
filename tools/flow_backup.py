#!/usr/bin/env python3
"""Export/import LOCAL d'un cabinet Flow — chemin canonique, aucun serveur requis.

Usage (modèle git : clone = export, checkout = import, sur de simples fichiers) :
    python tools/flow_backup.py export --data-dir /data --cabinet-id 1 -o cabinet.json
    python tools/flow_backup.py import --data-dir /data-neuf cabinet.json

L'export ne contient aucune clé privée ni hash de mot de passe : métadonnées
publiques + blobs chiffrés (zéro-connaissance préservé, le fichier reste
illisible sans les clés PKCS#12 des utilisateurs).
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import backup  # noqa: E402


def main(argv=None):
    parser = argparse.ArgumentParser(description="Export/import local d'un cabinet Flow (hors-ligne)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_exp = sub.add_parser("export", help="Exporte un cabinet du data_dir vers un fichier JSON")
    p_exp.add_argument("--data-dir", required=True)
    p_exp.add_argument("--cabinet-id", type=int, default=1)
    p_exp.add_argument("-o", "--output", required=True)

    p_imp = sub.add_parser("import", help="Restaure un fichier de sauvegarde dans un data_dir (vierge de préférence)")
    p_imp.add_argument("--data-dir", required=True)
    p_imp.add_argument("file")

    args = parser.parse_args(argv)

    if args.cmd == "export":
        payload = backup.export_cabinet(args.data_dir, args.cabinet_id)
        if not payload:
            print(f"ERREUR: cabinet {args.cabinet_id} introuvable dans {args.data_dir}", file=sys.stderr)
            return 1
        with open(args.output, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        print(f"Export OK: cabinet {args.cabinet_id} -> {args.output} "
              f"({len(payload.get('users', []))} utilisateurs, {len(payload.get('vaults', []))} vaults)")
        return 0

    with open(args.file, "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    ok, error, new_cabinet_id = backup.import_cabinet(args.data_dir, payload)
    if not ok:
        print(f"ERREUR: {error}", file=sys.stderr)
        return 1
    print(f"Import OK: nouveau cabinet_id={new_cabinet_id} dans {args.data_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
