"""EF-1 / EF-9 : côté serveur, l'édition des écritures est 100 % client-side.

Le serveur ne transporte que le blob chiffré contenant les écritures modifiées.
Ces tests vérifient le roundtrip chiffré qui porte les éditions (sync push/pull),
la détection de conflit par hash et le refus de version de schéma inconnue.
"""

import hashlib


def test_sync_sans_auth_401(client):
    r = client.post("/api/sync", json={"blob": "BLOB", "schema_version": 1})
    assert r.status_code == 401


def test_push_pull_roundtrip_chiffre(auth_client):
    blob = "AESGCM-BLOB-A🔒"
    r = auth_client.post("/api/sync", json={"blob": blob, "head": "h1", "schema_version": 1})
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["hash"] == hashlib.sha256(blob.encode()).hexdigest()
    assert body["head"] == "h1"

    r = auth_client.get("/api/sync/pull")
    assert r.get_json()["blob"] == blob
    r = auth_client.get("/api/db")
    assert r.get_json()["blob"] == blob


def test_conflit_hash_409(auth_client):
    auth_client.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1})
    r = auth_client.post("/api/sync", json={
        "blob": "BLOB2", "head": "h2", "schema_version": 1, "expected_hash": "mauvais",
    })
    assert r.status_code == 409
    assert r.get_json()["conflict"] is True
    # le blob courant n'a pas changé
    assert auth_client.get("/api/sync/pull").get_json()["blob"] == "BLOB1"


def test_schema_version_inconnue_409(auth_client):
    r = auth_client.post("/api/sync", json={"blob": "BLOB", "schema_version": 99})
    assert r.status_code == 409


def test_blob_manquant_400(auth_client):
    r = auth_client.post("/api/sync", json={"schema_version": 1})
    assert r.status_code == 400
