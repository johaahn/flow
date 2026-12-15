"""EF-1 / EF-9 : côté serveur, l'édition des écritures est 100 % client-side.

Le serveur ne transporte que le blob chiffré du client (accès par paire
token_client + token_cabinet). Ces tests vérifient le roundtrip chiffré,
la détection de conflit par hash et le refus de version de schéma inconnue.
"""

import hashlib


def test_sync_sans_auth_401(client):
    r = client.post("/api/sync", json={"blob": "BLOB", "schema_version": 1})
    assert r.status_code == 401


def test_push_pull_roundtrip_chiffre(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    blob = "AESGCM-BLOB-A🔒"
    r = c.post("/api/sync", json={"blob": blob, "head": "h1", "schema_version": 1}, headers=H)
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["hash"] == hashlib.sha256(blob.encode()).hexdigest()
    assert body["head"] == "h1"

    assert c.get("/api/sync/pull", headers=H).get_json()["blob"] == blob
    assert c.get("/api/db", headers=H).get_json()["blob"] == blob


def test_conflit_hash_409(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    c.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1}, headers=H)
    r = c.post("/api/sync", json={
        "blob": "BLOB2", "head": "h2", "schema_version": 1, "expected_hash": "mauvais",
    }, headers=H)
    assert r.status_code == 409
    assert r.get_json()["conflict"] is True
    assert c.get("/api/sync/pull", headers=H).get_json()["blob"] == "BLOB1"


def test_schema_version_inconnue_409(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/sync", json={"blob": "BLOB", "schema_version": 99}, headers=H)
    assert r.status_code == 409


def test_blob_manquant_400(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/sync", json={"schema_version": 1}, headers=H)
    assert r.status_code == 400
