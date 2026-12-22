"""Tests de la sauvegarde/restauration d'un cabinet complet (réservé à
l'administrateur) : export du cabinet (utilisateurs, clients, blobs chiffrés,
historique, accusés EDI) et import sur une autre instance (vierge)."""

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
    r = client.post("/register", json={"username": username, "password": password})
    assert r.get_json()["ok"] is True


def _login(client, username, password="password123"):
    r = client.post("/login", json={"username": username, "password": password})
    assert r.get_json()["ok"] is True


def _cabinet_id(client):
    return client.get("/api/me").get_json()["cabinet"]["id"]


def _make_cabinet_data(client):
    """Premier inscrit = administrateur de son cabinet ; on ajoute un client,
    un blob chiffré (avec un snapshot d'historique) et un 2e utilisateur."""
    _register(client, "admin@cabinet.fr")
    cid = client.post("/api/clients", json={
        "societe": "Société A", "siren": "123456789", "type_societe": "SAS_IS",
    }).get_json()["id"]
    client.post("/api/sync", json={"blob": "BLOB-A-🔒", "head": "h1", "schema_version": 1, "client": cid})
    client.post("/api/sync", json={"blob": "BLOB-B-🔒", "head": "h2", "schema_version": 1, "client": cid})
    client.post("/api/users", json={
        "username": "compta@cabinet.fr", "password": "password123", "role": "comptable",
    })
    return cid


def test_export_refuse_sans_authentification(client):
    r = client.get("/api/admin/backup")
    assert r.status_code == 401


def test_export_refuse_non_admin(client):
    _register(client, "admin@cabinet.fr")
    client.post("/api/users", json={
        "username": "compta@cabinet.fr", "password": "password123", "role": "comptable",
    })
    _login(client, "compta@cabinet.fr")
    r = client.get("/api/admin/backup")
    assert r.status_code == 403
    assert "administrateur" in r.get_json()["error"]


def test_export_contient_tout_le_cabinet(client):
    client_id = _make_cabinet_data(client)
    r = client.get("/api/admin/backup")
    assert r.status_code == 200
    assert "attachment" in r.headers.get("Content-Disposition", "")
    payload = json.loads(r.get_data(as_text=True))
    assert payload["format"] == "flow-cabinet-backup"
    assert payload["version"] == 1
    usernames = {u["username"] for u in payload["users"]}
    assert usernames == {"admin@cabinet.fr", "compta@cabinet.fr"}
    # hash + sel conservés : le mot de passe d'origine fonctionnera après restauration
    admin = next(u for u in payload["users"] if u["username"] == "admin@cabinet.fr")
    assert admin["password_hash"] and admin["salt"]
    assert [c["id"] for c in payload["clients"]] == [client_id]
    vault_entry = next(v for v in payload["vaults"] if v["client_id"] == client_id)
    assert vault_entry["current"]["blob"] == "BLOB-B-🔒"
    assert len(vault_entry["history"]) == 1
    assert vault_entry["history"][0]["blob"] == "BLOB-A-🔒"
    # les données comptables restent chiffrées dans l'export
    assert "BLOB" in r.get_data(as_text=True)


def test_import_refuse_non_admin(client):
    _register(client, "admin@cabinet.fr")
    client.post("/api/users", json={
        "username": "compta@cabinet.fr", "password": "password123", "role": "comptable",
    })
    _login(client, "compta@cabinet.fr")
    r = client.post("/api/admin/backup/import", json={"format": "flow-cabinet-backup"})
    assert r.status_code == 403


def test_import_format_invalide(client):
    _register(client, "admin@cabinet.fr")
    r = client.post("/api/admin/backup/import", json={"format": "autre", "version": 1})
    assert r.status_code == 400
    assert "Format" in r.get_json()["error"]


def test_import_restaure_cabinet_sur_instance_vierge(tmp_path, client):
    # Instance source : un cabinet complet
    client_id = _make_cabinet_data(client)
    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))

    # Instance vierge : nouvelle appli, nouveau répertoire de données
    app2 = create_app(data_dir=str(tmp_path / "data2"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    _register(client2, "root@instance2.fr")  # premier compte = admin de l'instance vierge

    r = client2.post("/api/admin/backup/import", json=payload)
    assert r.status_code == 200, r.get_json()
    new_cabinet_id = r.get_json()["cabinet_id"]
    assert new_cabinet_id != _cabinet_id(client)

    # Les comptes restaurés fonctionnent avec leur mot de passe d'origine
    client2.post("/logout")
    _login(client2, "admin@cabinet.fr")
    me = client2.get("/api/me").get_json()
    assert me["cabinet"]["id"] == new_cabinet_id

    # Le client et son blob chiffré (avec historique) sont restaurés à l'aveugle
    clients = client2.get("/api/clients").get_json()["clients"]
    assert [c["id"] for c in clients] == [client_id]
    assert clients[0]["db"]["size_bytes"] > 0
    r = client2.get("/api/db", query_string={"client": client_id})
    assert r.get_json()["blob"] == "BLOB-B-🔒"
    hist = client2.get("/api/history", query_string={"client": client_id}).get_json()["history"]
    assert len(hist) == 1

    # Le 2e utilisateur restauré existe aussi dans le nouveau cabinet
    users = client2.get("/api/users").get_json()["users"]
    assert {u["username"] for u in users} == {"admin@cabinet.fr", "compta@cabinet.fr"}


def test_import_refuse_username_deja_existant(client):
    _make_cabinet_data(client)
    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))
    r = client.post("/api/admin/backup/import", json=payload)
    assert r.status_code == 400
    assert "existe déjà" in r.get_json()["error"]
