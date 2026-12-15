"""FEC : import du Fichier des Écritures Comptables 100 % côté client
(app/static/js/fec.js, parseFec) — le serveur n'expose aucune route /api/fec/*
et ne voit jamais le contenu en clair.
"""

import os

ROOT = os.path.join(os.path.dirname(__file__), "..")


def test_aucune_route_fec_serveur(auth_client):
    assert auth_client.get("/api/fec/import").status_code == 404
    assert auth_client.post("/api/fec/import", json={}).status_code == 404
    assert auth_client.get("/api/db/download").status_code == 404


def test_parser_fec_client_existe():
    with open(os.path.join(ROOT, "app/static/js/fec.js"), encoding="utf-8") as f:
        src = f.read()
    assert "export function parseFec" in src
    assert "export function parseFecFlat" in src  # format à plat 18 champs
    assert "parseFecXml" in src                   # format XML XSD
    assert "fecKey" in src                       # dédup journal+écriture+compte+montant+libellé


def test_blob_fec_reste_chiffre(auth_client, tmp_path):
    """Un blob contenant des écritures importées FEC reste illisible côté serveur."""
    blob = "AESGCM-FEC-🔒-ILLISIBLE"
    auth_client.post("/api/sync", json={"blob": blob, "head": "h1", "schema_version": 1})
    import sqlite3
    conn = sqlite3.connect(str(tmp_path / "data" / "vault.db"))
    row = conn.execute("SELECT blob FROM vault").fetchone()
    conn.close()
    assert row[0] == blob
    assert "JournalCode" not in row[0]
