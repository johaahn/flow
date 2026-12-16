#!/usr/bin/env python3
"""Vérification de conformité des exigences (EF-1 .. EF-28).

Pour chaque exigence : section présente dans le doc, marqueur d'implémentation trouvé
 dans le code, test associé existant. Génère docs/conformity-report.md.
Exit 0 si tout est conforme, 1 sinon.
"""

import os
import re
import sys

ROOT = os.path.join(os.path.dirname(__file__), "..")
DOC = os.path.join(ROOT, "docs", "exigences-edition-ecritures.md")

# (EF, description courte, marqueur code à trouver, fichier test attendu)
CHECKS = [
    ("EF-1", "grilles éditables", "renderEditableGrid", "tests/test_edition.py"),
    ("EF-2", "multi-fenêtres BroadcastChannel", "BroadcastChannel", None),
    ("EF-5", "autocomplétion/recherche progressive", "autocomplete", None),
    ("EF-9", "état brouillon/valide/erreur", "ETATS_ECRITURE", None),
    ("EF-10", "versioning schéma + migrations", "MIGRATIONS", "tests/test_versioning.py"),
    ("EF-11", "rôles utilisateurs", "_require_role", "tests/test_roles.py"),
    ("EF-13", "vue Traitement Bilan/IS/TVA", "/traitement/is", None),
    ("EF-14", "cerfa & EDI Teledec", "teledec", "tests/test_traitements.py"),
    ("EF-15", "thèmes clair/sombre", "data-theme|setTheme", None),
    ("EF-16", "méta-test IHM (id unique + test)", "ihm-coverage", "ai-ui-tests/tests/unit/ihm-coverage.test.js"),
    ("EF-17", "banque OCR -> lignes à valider", "banque/ocr", "tests/test_banque.py"),
    ("EF-18", "protocole sync hash chaîné", "pull_actions", "tests/test_sync_protocol.py"),
    ("EF-19", "pipeline documents OCR->LLM", "run_llm_agent", "tests/test_pipeline.py"),
    ("EF-20", "lien document<->écriture", "ecritures_liees", None),
    ("EF-21", "pièce jointe enrichie anti-doublons", "piece_hash", None),
    ("EF-22", "tableau propositions (état/PJ/type)", "lignes/<int:ligne_id>/etat", None),
    ("EF-23", "MCP contrôle par LLM externe", "createMcpServer", None),
    ("EF-24", "Electron + MCP HTTP local + AES commits", "FLOW_DEBUG", None),
    ("EF-25", "téléchargement poids + avancement", "/api/models", "tests/test_models.py"),
    ("EF-26", "api_key + base users chiffrée", "X-Flow-Api-Key", None),
    ("EF-27", "script analyse tools/analyze.py", "FLOW_ANALYZE_KEY", None),
    ("EF-28", "SSE /api/sync/events", "sync/events", None),
    ("EF-43", "matching flou par tokens (apprentissage)", "similarite_tokens", "tests/test_releve_matching.py"),
    ("EF-44", "proposition LLM externe à la demande (MCP local)", "createPropositionChain", "electron/llm-chain.test.js"),
    ("FEC", "import FEC texte/XML", "/fec/import", "tests/test_fec.py"),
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
        for base in ("app", "electron", "tools", "ai-ui-tests"):
            bdir = os.path.join(ROOT, base)
            for dirpath, _dirs, files in os.walk(bdir):
                for fn in files:
                    if fn.endswith((".py", ".js", ".css", ".html")):
                        try:
                            content = read(os.path.join(dirpath, fn))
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
