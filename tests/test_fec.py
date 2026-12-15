"""FEC : import du Fichier des Écritures Comptables 100 % côté client
(app/static/js/fec.js, parseFec) — le serveur n'expose aucune route /api/fec/*
et ne voit jamais le contenu en clair.
"""

import os
import sqlite3

ROOT = os.path.join(os.path.dirname(__file__), "..")


def test_aucune_route_fec_serveur(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    assert c.get("/api/fec/import", headers=H).status_code == 404
    assert c.post("/api/fec/import", json={}, headers=H).status_code == 404
    assert c.get("/api/db/download", headers=H).status_code == 404


def test_parser_fec_client_existe():
    with open(os.path.join(ROOT, "app/static/js/fec.js"), encoding="utf-8") as f:
        src = f.read()
    assert "export function parseFec" in src
    assert "export function parseFecFlat" in src  # format à plat 18 champs
    assert "parseFecXml" in src                   # format XML XSD
    assert "fecKey" in src                       # dédup journal+écriture+compte+montant+libellé


def test_blob_fec_reste_chiffre(client_ctx):
    """Un blob contenant des écritures importées FEC reste illisible côté serveur."""
    c, H = client_ctx[0], client_ctx[1]
    data_dir = c.application.config["DATA_DIR"]
    blob = "AESGCM-FEC-🔒-ILLISIBLE"
    c.post("/api/sync", json={"blob": blob, "head": "h1", "schema_version": 1}, headers=H)
    conn = sqlite3.connect(os.path.join(data_dir, "vault.db"))
    row = conn.execute("SELECT blob FROM vault").fetchone()
    conn.close()
    assert row[0] == blob
    assert "JournalCode" not in row[0]
