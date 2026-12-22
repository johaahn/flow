"""Tests phases 5–6 : réplication des métadonnées entre serveurs (admin) et
sauvegarde/restauration du cabinet en modèle certificats (blobs enveloppés uniquement)."""

import json

import pytest

from app import create_app


@pytest.fixture()
def app(tmp_path):
    application = create_app(data_dir=str(tmp_path / "data"))
    application.config["TESTING"] = True
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


def _register(client, username, password="password123"):
    assert client.post("/register", json={"username": username, "password": password}).get_json()["ok"]


def _login(client, username, password="password123"):
    assert client.post("/login", json={"username": username, "password": password}).get_json()["ok"]


def _setup_cabinet(client):
    _register(client, "admin@cabinet.fr")
    client.post("/api/users", json={"username": "expert@cabinet.fr", "password": "password123", "role": "expert-comptable"})
    cid = client.post("/api/clients", json={
        "societe": "Sté A", "siren": "123456789", "type_societe": "SAS_IS",
    }).get_json()["id"]
    client.post("/api/pki/register", json={
        "username": "admin@cabinet.fr", "serial": "AA", "spki_b64": "c3BraQ==", "cert_der_b64": "Yw==",
    })
    _login(client, "expert@cabinet.fr")
    client.post("/api/exercices/creer", json={"client_id": cid, "exercice": "2026"})
    client.put("/api/rights", json={"username": "admin@cabinet.fr", "client_id": cid, "actif": True})
    _login(client, "admin@cabinet.fr")
    client.post("/api/sync", json={"blob": "BLOB-CHIFFRE-🔒", "client": cid})
    client.post("/api/sync", json={"blob": "BLOB-EX2026-🔒", "client": cid, "exercice": "2026"})
    client.put("/api/keys/blob", json={"wrap_b64": "WRAP-USER-🔒"})
    return cid


# --- Phase 5 : réplication des métadonnées ---


def test_replication_export_import(app, client):
    cid = _setup_cabinet(client)

    meta = client.get("/api/admin/replication/export").get_json()
    assert meta["ok"] and meta["format"] == "flow-cabinet-meta"
    assert any(c["serial"] == "AA" for c in meta["certs"])
    assert any(r["client_id"] == cid for r in meta["rights"])
    assert any(e["exercice"] == "2026" for e in meta["exercices"])
    # aucune clé privée / aucun blob chiffré dans les métadonnées
    assert "wrap_b64" not in json.dumps(meta)

    # import sur une deuxième instance (vierge)
    app2 = create_app(data_dir=str(app.config["DATA_DIR"] + "-2"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    _register(client2, "root@instance2.fr")
    r = client2.post("/api/admin/replication/import", json=meta)
    assert r.get_json()["ok"] is True


# --- Phase 6 : sauvegarde / restauration ---


def test_backup_export_ne_contient_ni_cle_privee_ni_hash_mot_de_passe(client):
    _setup_cabinet(client)
    r = client.get("/api/admin/backup")
    assert r.status_code == 200
    payload = json.loads(r.get_data(as_text=True))
    assert payload["format"] == "flow-cabinet-backup-cert"
    texte = r.get_data(as_text=True)
    assert "password_hash" not in texte
    assert "WRAP-USER-🔒" in texte          # blob utilisateur enveloppé présent
    assert "BLOB-EX2026-🔒" in texte        # blob d'exercice présent
    assert payload["vaults"][0]["exercices"]["2026"]["current"]["blob"] == "BLOB-EX2026-🔒"


def test_backup_import_sur_instance_vierge(app, client, tmp_path):
    cid = _setup_cabinet(client)
    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))

    app2 = create_app(data_dir=str(tmp_path / "data2"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    _register(client2, "root@instance2.fr")

    r = client2.post("/api/admin/backup/import", json=payload)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    new_cid = r.get_json()["cabinet_id"]

    # le blob chiffré est recopié à l'aveugle, lisible via la nouvelle instance
    _login(client2, "root@instance2.fr")
    # root n'est pas dans le cabinet restauré ; on vérifie via la couche modèle
    from app import vault
    v = vault.get_vault(app2.config["DATA_DIR"], new_cid, cid, "2026")
    assert v and v["blob"] == "BLOB-EX2026-🔒"


def test_backup_refuse_non_admin(client):
    _register(client, "admin@cabinet.fr")
    client.post("/api/users", json={"username": "compta@cabinet.fr", "password": "password123", "role": "comptable"})
    _login(client, "compta@cabinet.fr")
    assert client.get("/api/admin/backup").status_code == 403
    assert client.get("/api/admin/replication/export").status_code == 403
