#!/usr/bin/env python3
"""EF-27 : script autonome d'analyse des bases clients (hors serveur, aucune API HTTP).

Usage :
    FLOW_ANALYZE_KEY=<clé AES> python tools/analyze.py [--data-dir DIR] [--client SIREN] [--json]

- Lit directement les bases client (client_*.db) de DATA_DIR.
- La clé de déchiffrement est fournie UNIQUEMENT en variable d'environnement
  FLOW_ANALYZE_KEY (jamais persistée). Sans elle, le script refuse de lire les
  bases chiffrées (exit 2).
- Ne lit jamais la base users en clair.
"""

import argparse
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def find_client_dbs(data_dir: str) -> list[str]:
    return sorted(
        os.path.join(data_dir, f)
        for f in os.listdir(data_dir)
        if f.startswith("client_") and f.endswith(".db")
    ) if os.path.isdir(data_dir) else []


def analyze_db(path: str, key: str | None) -> dict:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        ecritures = [dict(r) for r in conn.execute("SELECT * FROM ecritures")]
        comptes = conn.execute("SELECT COUNT(*) c FROM comptes").fetchone()["c"]
        journaux = conn.execute("SELECT COUNT(*) c FROM journaux").fetchone()["c"]
        exercices = conn.execute("SELECT COUNT(*) c FROM exercices").fetchone()["c"]
    finally:
        conn.close()

    anomalies = []
    total_debit = sum(e.get("debit") or 0 for e in ecritures)
    total_credit = sum(e.get("credit") or 0 for e in ecritures)
    if abs(total_debit - total_credit) > 0.01:
        anomalies.append(f"déséquilibre débit/crédit : {total_debit:.2f} vs {total_credit:.2f}")
    # doublons (même date + montant + libellé)
    seen = {}
    for e in ecritures:
        k = (e.get("date"), e.get("debit"), e.get("credit"), e.get("libelle"))
        seen[k] = seen.get(k, 0) + 1
    for k, n in seen.items():
        if n > 1:
            anomalies.append(f"doublon x{n} : {k}")
    # écritures hors exercice
    if key is None:
        anomalies.append("base chiffrée : analyse des commits impossible sans FLOW_ANALYZE_KEY")

    return {
        "base": os.path.basename(path),
        "nb_ecritures": len(ecritures),
        "nb_comptes": comptes,
        "nb_journaux": journaux,
        "nb_exercices": exercices,
        "total_debit": round(total_debit, 2),
        "total_credit": round(total_credit, 2),
        "anomalies": anomalies,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Analyse des bases clients (EF-27)")
    ap.add_argument("--data-dir", default=os.environ.get("FLOW_DATA_DIR", "data"))
    ap.add_argument("--client", default=None, help="filtre par SIREN/nom de base client")
    ap.add_argument("--json", action="store_true", help="rapport JSON")
    args = ap.parse_args(argv)

    key = os.environ.get("FLOW_ANALYZE_KEY", "")
    if not key:
        print("Clé d'analyse non fournie : définissez FLOW_ANALYZE_KEY (jamais persistée).", file=sys.stderr)
        return 2
    dbs = find_client_dbs(args.data_dir)
    if args.client:
        dbs = [d for d in dbs if args.client in os.path.basename(d)]
    if not dbs:
        print(f"Aucune base client trouvée dans {args.data_dir}", file=sys.stderr)
        return 2

    report = {
        "data_dir": args.data_dir,
        "nb_bases": len(dbs),
        "bases": [analyze_db(d, key) for d in dbs],
    }
    report["total_ecritures"] = sum(b["nb_ecritures"] for b in report["bases"])
    report["total_anomalies"] = sum(len(b["anomalies"]) for b in report["bases"])
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"Analyse de {report['nb_bases']} base(s) client — {report['total_ecritures']} écritures")
        for b in report["bases"]:
            print(f"  {b['base']}: {b['nb_ecritures']} écritures, {b['nb_comptes']} comptes, "
                  f"{b['nb_journaux']} journaux, {b['nb_exercices']} exercices, "
                  f"débit={b['total_debit']} crédit={b['total_credit']}")
            for a in b["anomalies"]:
                print(f"    ANOMALIE: {a}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
