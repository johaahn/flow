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


# --- Restauration nominale sur une instance neuve (extract complet du cabinet) ---


def _gen_rsa_cert(serial):
    import base64
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    spki = base64.b64encode(key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    return key, spki, serial


def _cert_login(client, key, username, serial):
    r = client.get(f"/api/auth/challenge?username={username}&serial={serial}")
    challenge = r.get_json()["challenge"]
    import base64
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    sig = base64.b64encode(key.sign(
        challenge.encode(),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )).decode()
    r = client.post("/api/auth/cert-login", json={"username": username, "serial": serial, "signature": sig})
    assert r.get_json()["ok"] is True
    me = client.get("/api/me").get_json()
    assert me["ok"] and me["user"] == username
    return me


def test_backup_restore_nominal_instance_neuve(app, client, tmp_path):
    """Extract complet du cabinet puis restore sur une instance neuve :
    utilisateurs, clients, métadonnées publiques, blobs chiffrés (vaults global +
    exercice + historiques), accusés EDI — et login par certificat fonctionnel."""
    import os
    from app import pki, vault

    cid = _setup_cabinet(client)
    # certificat RSA réel pour admin@cabinet.fr (login par certificat vérifiable)
    key, spki, serial = _gen_rsa_cert("BB")
    client.post("/api/pki/register", json={
        "username": "admin@cabinet.fr", "serial": serial, "spki_b64": spki, "cert_der_b64": "Yw==",
    })
    # accusé EDI + historique global du vault client
    data_dir = app.config["DATA_DIR"]
    vconn = vault._conn(data_dir)
    vconn.execute(
        "INSERT INTO transmissions (user, cerfa, id_transmission, statut, created_at) VALUES (?,?,?,?,?)",
        ("admin@cabinet.fr", "2065", "T1", "OK", "2026-01-01 00:00:00"),
    )
    vconn.commit()
    vconn.close()
    hdir = os.path.join(vault.client_vault_dir(data_dir, 1, cid), "history")
    os.makedirs(hdir, exist_ok=True)
    vault._write_json_atomic(os.path.join(hdir, "1.json"), {
        "id": 1, "label": "snap-avant", "blob": "BLOB-HIST-🔒", "hash": "h1", "created_at": "2026-01-01T00:00:00Z",
    })

    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))
    assert payload["vaults"][0]["history"], "l'export doit contenir l'historique global du vault"

    # instance neuve + restore
    app2 = create_app(data_dir=str(tmp_path / "data-neuve"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    _register(client2, "root@instance2.fr")
    r = client2.post("/api/admin/backup/import", json=payload)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    new_cid = r.get_json()["cabinet_id"]
    data2 = app2.config["DATA_DIR"]

    # utilisateurs et clients restaurés
    from app.auth import _init_users_db, _users_conn
    _init_users_db(data2)
    conn = _users_conn(data2)
    users = [r[0] for r in conn.execute("SELECT username FROM users WHERE cabinet_id = ?", (new_cid,)).fetchall()]
    clients = [r[0] for r in conn.execute("SELECT societe FROM clients WHERE cabinet_id = ?", (new_cid,)).fetchall()]
    conn.close()
    assert set(users) >= {"admin@cabinet.fr", "expert@cabinet.fr"}
    assert clients == ["Sté A"]

    # métadonnées publiques (certificats, droits, exercices) + blob utilisateur
    assert any(c["serial"] == "BB" for c in pki.export_meta(data2, new_cid)["certs"])
    blob = pki.get_user_blob(data2, new_cid, "admin@cabinet.fr")
    assert blob and blob["wrap_b64"] == "WRAP-USER-🔒"
    # vaults : global + exercice + historique global restauré
    v = vault.get_vault(data2, new_cid, cid, "2026")
    assert v and v["blob"] == "BLOB-EX2026-🔒"
    vg = vault.get_vault(data2, new_cid, cid)
    assert vg and vg["blob"] == "BLOB-CHIFFRE-🔒"
    hist = vault.list_history(data2, new_cid, cid)
    assert any(h.get("id") == 1 and h.get("label") == "snap-avant" for h in hist), "historique global du vault restauré"
    with open(os.path.join(vault.client_vault_dir(data2, new_cid, cid), "history", "1.json"), encoding="utf-8") as fh:
        assert json.load(fh)["blob"] == "BLOB-HIST-🔒"
    # accusés EDI
    vconn2 = vault._conn(data2)
    t = vconn2.execute("SELECT cerfa, statut FROM transmissions WHERE user = ?", ("admin@cabinet.fr",)).fetchall()
    vconn2.close()
    assert any(r[0] == "2065" and r[1] == "OK" for r in t)

    # login par certificat de l'utilisateur restauré, sur l'instance neuve
    me = _cert_login(client2, key, "admin@cabinet.fr", "BB")
    assert me["role"] == "administrateur"
    assert me["cabinet"]["id"] == new_cid


# --- Chemin canonique hors-ligne : CLI local + push vers serveur vierge (modèle git) ---


def test_cli_export_import_local_sans_serveur(app, client, tmp_path):
    """`tools/flow_backup.py export/import` : aucun serveur requis, round-trip local."""
    import subprocess
    import sys
    from pathlib import Path
    cid = _setup_cabinet(client)
    repo = Path(__file__).resolve().parent.parent
    out = tmp_path / "cabinet.json"
    r = subprocess.run(
        [sys.executable, str(repo / "tools" / "flow_backup.py"), "export",
         "--data-dir", app.config["DATA_DIR"], "--cabinet-id", "1", "-o", str(out)],
        capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert out.exists()
    data2 = str(tmp_path / "data-neuve")
    r = subprocess.run(
        [sys.executable, str(repo / "tools" / "flow_backup.py"), "import",
         "--data-dir", data2, str(out)],
        capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    from app import vault as _vault
    v = _vault.get_vault(data2, 1, cid, "2026")
    assert v and v["blob"] == "BLOB-EX2026-🔒"


def _push(client, payload):
    return client.post("/api/sync/backup-push", json=payload)


def test_backup_push_apres_onboard_superadmin(app, client, tmp_path, monkeypatch):
    """Flux git-like : export -> nouveau serveur -> super-admin onboard manuellement
    la clé publique de l'admin -> login cert -> push remplit le cabinet pré-créé."""
    cid = _setup_cabinet(client)
    key, spki, serial = _gen_rsa_cert("BB")
    client.post("/api/pki/register", json={
        "username": "admin@cabinet.fr", "serial": serial, "spki_b64": spki, "cert_der_b64": "Yw==",
    })
    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))

    # nouvelle instance + super-admin d'installation
    monkeypatch.setenv("FLOW_SUPERADMIN_EMAIL", "root@flow.local")
    monkeypatch.setenv("FLOW_SUPERADMIN_PASSWORD", "install-password-1")
    app2 = create_app(data_dir=str(tmp_path / "data-neuve"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    assert client2.post("/login", json={"username": "root@flow.local", "password": "install-password-1"}).get_json()["ok"]

    # le super-admin enregistre manuellement la clé publique de l'admin du cabinet
    r = client2.post("/api/superadmin/cabinets/onboard", json={
        "name": "Sté A restaurée", "admin_username": "admin@cabinet.fr",
        "serial": serial, "spki_b64": spki, "cert_der_b64": "Yw==",
    })
    assert r.get_json()["ok"] is True
    new_cid = r.get_json()["cabinet_id"]

    # l'admin se connecte avec son PKCS#12 (clé privée) puis pousse la sauvegarde
    me = _cert_login(client2, key, "admin@cabinet.fr", serial)
    assert me["role"] == "administrateur" and me["cabinet"]["id"] == new_cid
    r = _push(client2, payload)
    assert r.status_code == 200 and r.get_json()["cabinet_id"] == new_cid

    from app import pki, vault
    data2 = app2.config["DATA_DIR"]
    assert vault.get_vault(data2, new_cid, cid, "2026")["blob"] == "BLOB-EX2026-🔒"
    assert any(c["serial"] == "AA" for c in pki.export_meta(data2, new_cid)["certs"])
    # deuxième push : cabinet plus vierge -> 409 (aucun écrasement)
    assert _push(client2, payload).status_code == 409


def test_backup_push_refuse_non_privilegie(app, client, tmp_path, monkeypatch):
    """Un comptable du cabinet ne peut pas pousser (403)."""
    cid = _setup_cabinet(client)
    key, spki, serial = _gen_rsa_cert("BB")
    client.post("/api/pki/register", json={
        "username": "admin@cabinet.fr", "serial": serial, "spki_b64": spki, "cert_der_b64": "Yw==",
    })
    payload = json.loads(client.get("/api/admin/backup").get_data(as_text=True))

    monkeypatch.setenv("FLOW_SUPERADMIN_EMAIL", "root@flow.local")
    monkeypatch.setenv("FLOW_SUPERADMIN_PASSWORD", "install-password-1")
    app2 = create_app(data_dir=str(tmp_path / "data-neuve"))
    app2.config["TESTING"] = True
    client2 = app2.test_client()
    client2.post("/login", json={"username": "root@flow.local", "password": "install-password-1"})
    client2.post("/api/superadmin/cabinets/onboard", json={
        "name": "Sté A restaurée", "admin_username": "admin@cabinet.fr",
        "serial": serial, "spki_b64": spki, "cert_der_b64": "Yw==",
    })
    me = _cert_login(client2, key, "admin@cabinet.fr", serial)
    new_cid = me["cabinet"]["id"]
    # l'admin crée un comptable dans le cabinet pré-créé
    client2.post("/api/users", json={"username": "compta@cabinet.fr", "password": "password123", "role": "comptable"})
    _login(client2, "compta@cabinet.fr")
    assert _push(client2, payload).status_code == 403
