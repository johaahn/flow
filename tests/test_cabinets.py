"""Tests EF-48 — modèle multi-cabinets (V-CAB-1 à V-CAB-7) :
plusieurs cabinets par serveur, clients et utilisateurs scoping cabinet,
un fichier de base chiffrée par client et par cabinet, droits par rôle."""

import json
import os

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
    return client


def _register_admin(app, username, password="password123"):
    """Inscrit un administrateur (hors 1er compte) directement via le modèle."""
    from app.auth import register_user
    ok, err = register_user(app.config["DATA_DIR"], username, password, role="administrateur")
    assert ok, err


def _login(client, username, password="password123"):
    r = client.post("/login", json={"username": username, "password": password})
    assert r.get_json()["ok"] is True
    return client


def _cabinet_of(client):
    return client.get("/api/me").get_json()["cabinet"]


def _create_client(client, societe="Société A", siren="123456789", type_societe="SAS_IS"):
    r = client.post("/api/clients", json={
        "societe": societe, "siren": siren, "type_societe": type_societe,
    })
    assert r.status_code == 200, r.get_json()
    return r.get_json()["id"]


# --- V-CAB-1 / V-CAB-4 : plusieurs cabinets, token = (cabinet, utilisateur) ---


def test_plusieurs_cabinets_par_serveur(client):
    _register(client, "admin@cabinet-a.fr")
    cab_a = _cabinet_of(client)
    assert cab_a and cab_a["id"]

    _register(client, "admin@cabinet-b.fr")
    cab_b = _cabinet_of(client)
    assert cab_b["id"] != cab_a["id"]


def test_cabinet_dans_la_session_et_me(client):
    _register(client, "admin@cabinet-a.fr")
    body = client.get("/api/me").get_json()
    assert body["ok"] is True
    assert body["cabinet"]["id"] >= 1
    assert body["user"] == "admin@cabinet-a.fr"


# --- V-CAB-3 : plusieurs utilisateurs de types différents dans un même cabinet ---


def test_utilisateurs_de_types_differents_dans_le_cabinet(client):
    _register(client, "admin@cabinet-a.fr")  # premier inscrit = administrateur
    for username, role in (
        ("expert@cabinet-a.fr", "expert-comptable"),
        ("compta@cabinet-a.fr", "comptable"),
    ):
        r = client.post("/api/users", json={
            "username": username, "password": "password123", "role": role,
        })
        assert r.status_code == 200, r.get_json()
    users = client.get("/api/users").get_json()["users"]
    assert {u["username"]: u["role"] for u in users} == {
        "admin@cabinet-a.fr": "administrateur",
        "expert@cabinet-a.fr": "expert-comptable",
        "compta@cabinet-a.fr": "comptable",
    }
    # chaque utilisateur retombe dans le même cabinet
    for username in ("expert@cabinet-a.fr", "compta@cabinet-a.fr"):
        _login(client, username)
        assert _cabinet_of(client)["id"] == 1
        client.post("/logout")


# --- V-CAB-5 : scoping cabinet sur les clients ---


def test_clients_scopes_par_cabinet(client):
    _register(client, "admin@cabinet-a.fr")
    cid_a = _create_client(client, societe="Client du cabinet A")
    clients_a = client.get("/api/me/clients").get_json()["clients"]
    assert [c["id"] for c in clients_a] == [cid_a]

    _register(client, "admin@cabinet-b.fr")
    clients_b = client.get("/api/me/clients").get_json()["clients"]
    assert clients_b == []  # le cabinet B ne voit pas le client du cabinet A

    # le cabinet B ne peut ni modifier ni supprimer le client du cabinet A
    r = client.post(f"/api/clients/{cid_a}/update", json={"societe": "Piraté"})
    assert r.status_code in (400, 403)
    r = client.post(f"/api/clients/{cid_a}/delete")
    assert r.status_code in (400, 403)
    # et la base du client A reste scoping cabinet A
    r = client.get(f"/api/sync/pull?client={cid_a}")
    assert r.get_json()["blob"] is None

    # vérifié du côté du cabinet A : le client est intact
    _login(client, "admin@cabinet-a.fr")
    clients_a = client.get("/api/me/clients").get_json()["clients"]
    assert clients_a[0]["societe"] == "Client du cabinet A"


def test_get_clients_admin_expert_scoping_cabinet(client):
    _register(client, "admin@cabinet-a.fr")
    cid = _create_client(client, societe="Client A")
    client.post("/api/users", json={
        "username": "compta@cabinet-a.fr", "password": "password123", "role": "comptable",
    })
    body = client.get("/api/clients").get_json()
    assert [c["id"] for c in body["clients"]] == [cid]
    assert body["clients"][0]["societe"] == "Client A"

    _login(client, "compta@cabinet-a.fr")
    assert client.get("/api/clients").status_code == 403
    # mais le comptable voit la liste pour le sélecteur de client (V-CAB-8)
    r = client.get("/api/me/clients")
    assert r.status_code == 200 and [c["id"] for c in r.get_json()["clients"]] == [cid]


# --- V-CAB-6 : création / modification / suppression selon le type ---


def test_droits_clients_selon_le_role(client):
    _register(client, "admin@cabinet-a.fr")
    client.post("/api/users", json={
        "username": "expert@cabinet-a.fr", "password": "password123", "role": "expert-comptable",
    })
    client.post("/api/users", json={
        "username": "compta@cabinet-a.fr", "password": "password123", "role": "comptable",
    })

    # comptable : aucun droit de création/modification/suppression
    _login(client, "compta@cabinet-a.fr")
    assert client.post("/api/clients", json={"societe": "X"}).status_code == 403
    assert client.post("/api/clients/zzz/update", json={"societe": "X"}).status_code == 403
    assert client.post("/api/clients/zzz/delete").status_code == 403
    client.post("/logout")

    # expert-comptable : crée et modifie, mais ne supprime pas
    _login(client, "expert@cabinet-a.fr")
    cid = _create_client(client, societe="Client Expert")
    r = client.post(f"/api/clients/{cid}/update", json={"societe": "Client Expert 2", "siren": "999"})
    assert r.status_code == 200
    assert client.post(f"/api/clients/{cid}/delete").status_code == 403
    client.post("/logout")

    # administrateur : crée, modifie, supprime
    _login(client, "admin@cabinet-a.fr")
    r = client.post(f"/api/clients/{cid}/update", json={"societe": "Client Admin"})
    assert r.status_code == 200
    assert client.post(f"/api/clients/{cid}/delete").status_code == 200
    assert client.get("/api/me/clients").get_json()["clients"] == []


def test_update_client_type_societe_invalide(client):
    _register(client, "admin@cabinet-a.fr")
    cid = _create_client(client)
    r = client.post(f"/api/clients/{cid}/update", json={"type_societe": "SCI_GTFO"})
    assert r.status_code == 400


# --- V-CAB-7 : un fichier par client et par cabinet ---


def test_un_fichier_vault_par_client_et_par_cabinet(client, tmp_path):
    _register(client, "admin@cabinet-a.fr")
    cid1 = _create_client(client, societe="Client 1")
    cid2 = _create_client(client, societe="Client 2")

    r = client.post("/api/sync", json={
        "blob": "BLOB-CLIENT-1-🔒", "head": "h1", "schema_version": 1, "client": cid1,
    })
    assert r.get_json()["ok"] is True
    r = client.post("/api/sync", json={
        "blob": "BLOB-CLIENT-2-🔒", "head": "h2", "schema_version": 1, "client": cid2,
    })
    assert r.get_json()["ok"] is True

    cab_dir = tmp_path / "data" / "cabinets" / "1" / "clients"
    f1 = cab_dir / cid1 / "vault.json"
    f2 = cab_dir / cid2 / "vault.json"
    assert f1.exists() and f2.exists()  # deux fichiers distincts
    assert json.loads(f1.read_text())["blob"] == "BLOB-CLIENT-1-🔒"
    assert json.loads(f2.read_text())["blob"] == "BLOB-CLIENT-2-🔒"

    # le pull est scoping client : chaque client ne tire que son propre blob
    r = client.get(f"/api/sync/pull?client={cid1}")
    assert r.get_json()["blob"] == "BLOB-CLIENT-1-🔒"
    r = client.get(f"/api/sync/pull?client={cid2}")
    assert r.get_json()["blob"] == "BLOB-CLIENT-2-🔒"

    # historique scoping client également
    client.post("/api/sync", json={
        "blob": "BLOB-CLIENT-1-V2", "head": "h1b", "schema_version": 1, "client": cid1,
    })
    hist1 = client.get(f"/api/history?client={cid1}").get_json()["history"]
    hist2 = client.get(f"/api/history?client={cid2}").get_json()["history"]
    assert len(hist1) == 1 and hist2 == []


def test_deux_cabinets_fichiers_separes(client, app, tmp_path):
    _register(client, "admin@cabinet-a.fr")
    cid_a = _create_client(client, societe="Client A")
    client.post("/api/sync", json={
        "blob": "BLOB-A", "head": "h", "schema_version": 1, "client": cid_a,
    })
    client.post("/logout")
    _register_admin(app, "admin@cabinet-b.fr")
    _login(client, "admin@cabinet-b.fr")
    cid_b = _create_client(client, societe="Client B")
    client.post("/api/sync", json={
        "blob": "BLOB-B", "head": "h", "schema_version": 1, "client": cid_b,
    })

    assert (tmp_path / "data" / "cabinets" / "1" / "clients" / cid_a / "vault.json").exists()
    assert (tmp_path / "data" / "cabinets" / "2" / "clients" / cid_b / "vault.json").exists()

    # le cabinet B ne peut pas lire le blob du client du cabinet A
    r = client.get(f"/api/sync/pull?client={cid_a}")
    assert r.get_json()["blob"] is None
    r = client.get(f"/api/sync/pull?client={cid_b}")
    assert r.get_json()["blob"] == "BLOB-B"


def test_client_param_sanitise_pas_de_traversee(client, tmp_path):
    _register(client, "admin@cabinet-a.fr")
    client.post("/api/sync", json={
        "blob": "BLOB", "head": "h", "schema_version": 1, "client": "../../etc/evil",
    })
    clients_root = tmp_path / "data" / "cabinets" / "1" / "clients"
    entries = os.listdir(clients_root)
    assert len(entries) == 1
    assert "/" not in entries[0] and entries[0] == ".._.._etc_evil"  # aplati, sans séparateur
    assert (clients_root / entries[0] / "vault.json").exists()
    # rien n'a été écrit en dehors de data/cabinets/
    assert not (tmp_path / "data" / "etc").exists()


def test_conflit_et_restore_scoping_client(client):
    _register(client, "admin@cabinet-a.fr")
    cid = _create_client(client)
    client.post("/api/sync", json={"blob": "V1", "head": "h1", "schema_version": 1, "client": cid})
    client.post("/api/sync", json={"blob": "V2", "head": "h2", "schema_version": 1, "client": cid})
    # conflit sur mauvais expected_hash
    r = client.post("/api/sync", json={
        "blob": "V3", "head": "h3", "schema_version": 1, "client": cid, "expected_hash": "faux",
    })
    assert r.status_code == 409 and r.get_json()["conflict"] is True
    # restore à l'aveugle scoping client
    hist = client.get(f"/api/history?client={cid}").get_json()["history"]
    assert len(hist) == 1
    r = client.post(f"/api/restore/{hist[0]['id']}?client={cid}")
    assert r.get_json()["ok"] is True
    assert client.get(f"/api/sync/pull?client={cid}").get_json()["blob"] == "V1"
