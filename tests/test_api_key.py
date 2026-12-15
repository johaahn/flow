"""EF-26 : identification par flow_api_key (header X-Flow-Api-Key) + api_keys.json.

V-API-1 : requête sans clé valide -> 401. V-API-2 : feature manquante -> 403.
V-API-5 : révocation = retirer la clé du fichier JSON -> 401 à la prochaine requête.
"""

import json

import pytest

from app import create_app


@pytest.fixture()
def env(tmp_path):
    data_dir = str(tmp_path / "data")
    app = create_app(data_dir)
    app.config["TESTING"] = True
    # enregistre l'utilisateur (session), puis client vierge pour tester la api_key seule
    boot = app.test_client()
    boot.post("/register", json={"username": "jui@example.com", "password": "supersecret"})
    client = app.test_client()
    keys = {
        "key-sync": {"user": "jui@example.com", "features": ["sync"]},
        "key-edi": {"user": "jui@example.com", "features": ["sync", "edi"]},
    }
    with open(f"{data_dir}/api_keys.json", "w", encoding="utf-8") as f:
        json.dump(keys, f)
    return client, data_dir


def test_sans_api_key_401(env):
    client, _ = env
    assert client.get("/api/db").status_code == 401


def test_api_key_invalide_401(env):
    client, _ = env
    r = client.get("/api/db", headers={"X-Flow-Api-Key": "fausse-cle"})
    assert r.status_code == 401


def test_api_key_valide_acces_sync(env):
    client, _ = env
    r = client.get("/api/db", headers={"X-Flow-Api-Key": "key-sync"})
    assert r.status_code == 200 and r.get_json()["ok"] is True
    r = client.post("/api/sync", headers={"X-Flow-Api-Key": "key-sync"},
                    json={"blob": "BLOB🔒", "head": "h1", "schema_version": 1})
    assert r.status_code == 200


def test_feature_edi_manquante_403(env):
    client, _ = env
    r = client.post("/api/cerfa/is/transmettre",
                    headers={"X-Flow-Api-Key": "key-sync"}, json={"xml": "<x/>"})
    assert r.status_code == 403
    assert "edi" in r.get_json()["error"]


def test_feature_edi_presente_passe_le_garde_502_teledec(env):
    """La clé avec la feature edi passe le contrôle -> 502 car Teledec non configuré."""
    client, _ = env
    r = client.post("/api/cerfa/is/transmettre",
                    headers={"X-Flow-Api-Key": "key-edi"}, json={"xml": "<x/>"})
    assert r.status_code == 502
    assert r.get_json()["teledec_configured"] is False


def test_revocation_immediate_401(env):
    client, data_dir = env
    assert client.get("/api/db", headers={"X-Flow-Api-Key": "key-sync"}).status_code == 200
    with open(f"{data_dir}/api_keys.json", "w", encoding="utf-8") as f:
        json.dump({}, f)
    assert client.get("/api/db", headers={"X-Flow-Api-Key": "key-sync"}).status_code == 401
