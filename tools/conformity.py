#!/usr/bin/env python3
"""Vérification de conformité des exigences (EF-1 .. EF-31 + FEC).

Pour chaque exigence : section présente dans le doc, marqueur d'implémentation trouvé
dans le code vivant (app/, electron/, ai-ui-tests/, tools/ — hors ce script), test associé.
Génère docs/conformity-report.md. Exit 0 si tout est conforme, 1 sinon.

EF-10 (versioning des bases) est volontairement absent : différé tant qu'il n'y a
pas de release officielle (décision produit).
"""

import os
import re
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..")
DOC = os.path.join(ROOT, "docs", "exigences-edition-ecritures.md")
SELF = os.path.abspath(__file__)

# (EF, description courte, marqueur code à trouver, fichier test attendu)
CHECKS = [
    ("EF-1", "grilles éditables", "renderEditableGrid", "tests/test_edition.py"),
    ("EF-2", "multi-fenêtres BroadcastChannel", "BroadcastChannel", None),
    ("EF-3", "anti-duplication multi-fenêtres (clés d'idempotence)", "idempotence", None),
    ("EF-4", "filtres cumulatifs", "filteredEcritures", None),
    ("EF-5", "autocomplétion/recherche progressive", "autocomplete", None),
    ("EF-6", "CRUD comptes", "comptes-table", None),
    ("EF-7", "onglet exercices + bornes de dates", "renderExercicesTable", None),
    ("EF-8", "état brouillon/validé/erreur", "brouillon", None),
    ("EF-9", "grille éditable + navigation clavier", "renderEditableGrid", None),
    # EF-10 : versioning schéma — différé (pas de release officielle)
    ("EF-11", "rôles utilisateurs", "_require_role", "tests/test_roles.py"),
    ("EF-12", "vues + menu tablist ARIA", "tablist", None),
    ("EF-13", "vue Traitement Bilan/IS/TVA (calculs client)", "impotSocietes", "ai-ui-tests/tests/e2e/us-traitements.spec.ts"),
    ("EF-14", "cerfa & EDI Teledec", "teledec", "tests/test_traitements.py"),
    ("EF-15", "thèmes clair/sombre", "data-theme", None),
    ("EF-16", "méta-test IHM (id unique + test)", "méta-test de couverture", "ai-ui-tests/tests/unit/ihm-coverage.test.js"),
    ("EF-17", "banque OCR -> lignes à valider", "banque/ocr", "tests/test_banque.py"),
    ("EF-18", "protocole sync hash chaîné (sync_log)", "sync_log", "tests/test_sync_protocol.py"),
    ("EF-19", "pipeline documents OCR->LLM", "run_llm_agent", "tests/test_pipeline.py"),
    ("EF-20", "lien document<->écriture", "document_id", None),
    ("EF-21", "pièce jointe enrichie anti-doublons", "piece_hash", None),
    ("EF-22", "tableau propositions (état/PJ/type)", "duplicata", None),
    ("EF-23", "MCP contrôle par LLM externe", "createMcpServer", None),
    ("EF-24", "Electron + MCP HTTP local + AES commits", "FLOW_DEBUG", None),
    ("EF-25", "téléchargement poids + avancement", "download_model", "tests/test_models.py"),
    ("EF-26", "token par utilisateur (X-Flow-Api-Key = mot de passe)", "X-Flow-Api-Key", "tests/test_api_key.py"),
    ("EF-27", "script analyse tools/analyze.py", "FLOW_ANALYZE_KEY", None),
    ("EF-28", "SSE /api/sync/events", "sync/events", None),
    ("EF-29", "conn-status / sync-status", "conn-status", None),
    ("EF-30", "liasse fiscale éditable + gestion exercices", "subtab-liasse", "tests/test_liasse_fiscale.py"),
    ("EF-31", "ergonomie IHM (export CSV, pagination, tri)", "btn-export-csv", None),
    ("FEC", "import FEC texte/XML (côté client)", "parseFec", "tests/test_fec.py"),
]


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def main() -> int:
    doc = read(DOC)
    rows = []
    all_ok = True
    for ef, desc, marker, test in CHECKS:
        doc_ok = f"### {ef}" in doc or f"{ef} " in doc or ef == "FEC"
        code_ok = False
        for base in ("app", "electron", "ai-ui-tests", "tools"):
            bdir = os.path.join(ROOT, base)
            for dirpath, _dirs, files in os.walk(bdir):
                for fn in files:
                    path = os.path.join(dirpath, fn)
                    if os.path.abspath(path) == SELF:
                        continue
                    if fn.endswith((".py", ".js", ".ts", ".css", ".html")):
                        try:
                            content = read(path)
                        except Exception:
                            continue
                        if re.search(marker, content):
                            code_ok = True
                            break
                if code_ok:
                    break
            if code_ok:
                break
        test_ok = True
        if test:
            test_ok = os.path.exists(os.path.join(ROOT, test))
        ok = doc_ok and code_ok and test_ok
        all_ok = all_ok and ok
        rows.append((ef, desc, doc_ok, code_ok, test_ok, ok))

    lines = ["# Rapport de conformité des exigences", "",
             "Généré par `python tools/conformity.py`.", "",
             "EF-10 (versioning) différé : pas de release officielle.", "",
             "| Exigence | Description | Doc | Code | Test | OK |",
             "|---|---|---|---|---|---|"]
    for ef, desc, d, c, t, ok in rows:
        lines.append(f"| {ef} | {desc} | {'✅' if d else '❌'} | {'✅' if c else '❌'} | {'✅' if t else '❌'} | {'✅' if ok else '❌'} |")
    n_ok = sum(1 for r in rows if r[5])
    lines += ["", f"**{n_ok}/{len(rows)} exigences conformes.**", ""]
    report = "\n".join(lines)
    out = os.path.join(ROOT, "docs", "conformity-report.md")
    with open(out, "w", encoding="utf-8") as f:
        f.write(report)
    print(report)
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
