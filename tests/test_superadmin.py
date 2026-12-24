"""Tests du rôle super-admin : administration multi-cabinets, métadonnées
uniquement (jamais de déchiffrement des vaults)."""

import json
import os

import pytest

from app import create_app
from app.auth import register_user, get_user_cabinet


@pytest.fixture()
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("FLOW_SUPERADMIN_EMAIL", "root@flow.local")
    monkeypatch.setenv("FLOW_SUPERADMIN_PASSWORD", "install-password-1")
    application = create_app(data_dir=str(tmp_path / "data"))
    application.config["TESTING"] = True
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


def _login(client, username, password):
    r = client.post("/login", json={"username": username, "password": password})
    assert r.status_code == 200 and r.get_json()["ok"]


def _setup_cabinet(client, email="admin@cabinet-a.fr"):
    client.post("/register", json={"username": email, "password": "password123"})
    r = client.post("/api/clients", json={"societe": "Societe A", "siren": "123456789"})
    cid = r.get_json()["id"]
    client.post("/api/sync", json={"blob": "BLOB-CHIFFRE-🔒", "head": "h1",
                                   "schema_version": 1, "client": cid})
    return client


def test_superadmin_cree_via_env(app):
    from app.auth import verify_user
    assert verify_user(app.config["DATA_DIR"], "root@flow.local", "install-password-1") == "super-admin"
    # le super-admin n'a pas de cabinet
    assert get_user_cabinet(app.config["DATA_DIR"], "root@flow.local") is None


def test_superadmin_ne_peut_pas_etre_cree_via_api(client):
    _setup_cabinet(client, "admin@cabinet-a.fr")
    r = client.post("/api/users", json={
        "username": "pirate@x.fr", "password": "password123", "role": "super-admin",
    })
    assert r.status_code == 400


def test_acces_refuse_sans_role_superadmin(client):
    _setup_cabinet(client)
    for path in ("/api/superadmin/cabinets", "/api/superadmin/cabinets/1"):
        r = client.get(path)
        assert r.status_code == 403, path


def test_superadmin_liste_cabinets_avec_tailles(client, app):
    _setup_cabinet(client)
    client.get("/logout")
    _login(client, "root@flow.local", "install-password-1")
    r = client.get("/api/superadmin/cabinets")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] and len(body["cabinets"]) == 1
    cab = body["cabinets"][0]
    assert cab["users"] == 1 and cab["clients"] == 1
    assert cab["size_bytes"] > 0  # le blob chiffré est compté
    assert body["total_size_bytes"] >= cab["size_bytes"]


def test_superadmin_detail_cabinet_metadonnees_seulement(client, app, tmp_path):
    _setup_cabinet(client)
    client.get("/logout")
    _login(client, "root@flow.local", "install-password-1")
    r = client.get("/api/superadmin/cabinets/1")
    assert r.status_code == 200
    body = r.get_json()
    assert body["users"][0]["username"] == "admin@cabinet-a.fr"
    assert body["users"][0]["role"] == "administrateur"
    assert body["clients"][0]["societe"] == "Societe A"
    assert body["clients"][0]["size_bytes"] > 0
    # zero-knowledge : le blob reste illisible dans les métadonnées
    raw = json.dumps(body)
    assert "BLOB-CHIFFRE" not in raw


def test_superadmin_logs_filtres_par_cabinet(client, app):
    _setup_cabinet(client)
    client.get("/logout")
    _login(client, "admin@cabinet-a.fr", "password123")
    client.get("/logout")
    _login(client, "root@flow.local", "install-password-1")
    r = client.get("/api/superadmin/cabinets/1/logs")
    assert r.status_code == 200
    events = r.get_json()["events"]
    assert any(e["action"] == "login_ok" and e["cabinet_id"] == 1 for e in events)


def test_superadmin_cree_et_supprime_cabinet(client, app):
    _login(client, "root@flow.local", "install-password-1")
    r = client.post("/api/superadmin/cabinets", json={"name": "Cabinet Test"})
    assert r.status_code == 200 and r.get_json()["ok"]
    cid = r.get_json()["id"]
    r = client.get("/api/superadmin/cabinets")
    assert cid in [c["id"] for c in r.get_json()["cabinets"]]
    r = client.post(f"/api/superadmin/cabinets/{cid}/delete")
    assert r.status_code == 200 and r.get_json()["ok"]
    r = client.get("/api/superadmin/cabinets")
    assert cid not in [c["id"] for c in r.get_json()["cabinets"]]


def test_superadmin_backup_ne_dechiffre_pas(client, app, tmp_path):
    _setup_cabinet(client)
    client.get("/logout")
    _login(client, "root@flow.local", "install-password-1")
    r = client.post("/api/superadmin/cabinets/1/backup")
    assert r.status_code == 200 and r.get_json()["ok"]
    fname = r.get_json()["file"]
    r = client.get(f"/api/superadmin/backups/{fname}")
    assert r.status_code == 200
    # le zip contient le vault chiffré, copié tel quel (jamais déchiffré)
    import zipfile, io
    with zipfile.ZipFile(io.BytesIO(r.data)) as z:
        names = z.namelist()
        assert any("vault.json" in n for n in names)
        vault_name = next(n for n in names if n.endswith("vault.json"))
        content = z.read(vault_name).decode("utf-8")
    assert "BLOB-CHIFFRE" in content


def test_superadmin_ne_voit_pas_les_routes_compta(client, app):
    """Le super-admin n'a pas de cabinet : les routes vault/compta → 404."""
    _login(client, "root@flow.local", "install-password-1")
    r = client.get("/api/db")
    assert r.status_code == 404
    r = client.get("/api/sync/pull")
    assert r.status_code == 404


def test_superadmin_page_et_restore_si_vierge(app, client, tmp_path, monkeypatch):
    """Page /superadmin réservée au rôle super-admin ; restore autorisé seulement
    si le cabinet est vierge (409 sinon)."""
    import json
    from app import create_app
    # utilisateur normal : /superadmin redirige vers /
    client.post("/register", json={"username": "user@cabinet.fr", "password": "password123"})
    r = client.get("/superadmin")
    assert r.status_code in (301, 302)

    # super-admin d'installation
    assert client.post("/login", json={"username": "root@flow.local", "password": "install-password-1"}).get_json()["ok"]
    assert client.get("/superadmin").status_code == 200

    # onboard d'un cabinet
    r = client.post("/api/superadmin/cabinets/onboard", json={
        "name": "Sté A", "admin_username": "admin@ste-a.fr",
        "serial": "01", "spki_b64": "c3BraQ==", "cert_der_b64": "Yw==",
    })
    assert r.get_json()["ok"] is True
    cid = r.get_json()["cabinet_id"]
    assert client.get(f"/api/superadmin/cabinets/{cid}/empty").get_json()["empty"] is True

    # restauration d'une sauvegarde dans le cabinet vierge
    payload = {
        "format": "flow-cabinet-backup-cert", "version": 1,
        "cabinet": {"name": "Sté A"}, "users": [], "clients": [{"id": "c1", "societe": "Sté A", "siren": "123456789", "type_societe": "SAS_IS"}], "meta": {"format": "flow-cabinet-meta", "certs": [], "rights": [], "exercices": []},
        "user_blobs": [], "vaults": [], "transmissions": [],
    }
    r = client.post(f"/api/superadmin/cabinets/{cid}/restore", json=payload)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    # le cabinet n'est plus vierge : deuxième restore -> 409
    assert client.get(f"/api/superadmin/cabinets/{cid}/empty").get_json()["empty"] is False
    assert client.post(f"/api/superadmin/cabinets/{cid}/restore", json=payload).status_code == 409
