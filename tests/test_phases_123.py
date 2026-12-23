"""Tests phases 1–3 : exercices par client (expert-comptable), vault par exercice,
login par certificat (challenge-response), middleware d'autorisation (403 révocation)."""

import base64

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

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


def _make_user(client, username, role):
    r = client.post("/api/users", json={"username": username, "password": "password123", "role": role})
    assert r.get_json()["ok"], r.get_json()


def _make_client(client, societe="Sté A"):
    return client.post("/api/clients", json={
        "societe": societe, "siren": "123456789", "type_societe": "SAS_IS",
    }).get_json()["id"]


def _gen_key_spki():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    from cryptography.hazmat.primitives import serialization
    spki = base64.b64encode(key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    return key, spki


def _register_cert(client, username, serial, key_spki=None):
    key, spki = key_spki or _gen_key_spki()
    r = client.post("/api/pki/register", json={
        "username": username, "serial": serial, "spki_b64": spki, "cert_der_b64": "Y2VydA==",
        "not_after": "2030-01-01",
    })
    assert r.get_json()["ok"], r.get_json()
    return key, spki


def _cert_login(client, username, serial, key):
    ch = client.get(f"/api/auth/challenge?username={username}&serial={serial}").get_json()
    assert ch["ok"]
    sig = base64.b64encode(key.sign(
        ch["challenge"].encode(),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )).decode()
    r = client.post("/api/auth/cert-login", json={"username": username, "serial": serial, "signature": sig})
    return r


# --- Phase 1 : exercices par client ---


def test_exercice_creation_expert_only(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "expert@cabinet.fr", "expert-comptable")
    cid = _make_client(client)

    # l'admin ne doit PAS pouvoir créer d'exercice
    r = client.post("/api/exercices/creer", json={"client_id": cid, "exercice": "2026"})
    assert r.status_code == 403

    _login(client, "expert@cabinet.fr")
    r = client.post("/api/exercices/creer", json={"client_id": cid, "exercice": "2026"})
    assert r.get_json()["ok"] is True
    # doublon refusé
    r = client.post("/api/exercices/creer", json={"client_id": cid, "exercice": "2026"})
    assert r.status_code == 400
    exs = client.get(f"/api/exercices/registre?client_id={cid}").get_json()["exercices"]
    assert [e["exercice"] for e in exs] == ["2026"]


def test_vault_par_exercice(client):
    _register(client, "admin@cabinet.fr")
    cid = _make_client(client)
    client.post("/api/sync", json={"blob": "BLOB-GLOBAL", "client": cid})
    client.post("/api/sync", json={"blob": "BLOB-2026", "client": cid, "exercice": "2026"})
    assert client.get(f"/api/db?client={cid}").get_json()["blob"] == "BLOB-GLOBAL"
    assert client.get(f"/api/db?client={cid}&exercice=2026").get_json()["blob"] == "BLOB-2026"


# --- Phase 2 : login par certificat ---


def test_cert_login_ok_et_mauvaise_signature(client):
    _register(client, "admin@cabinet.fr")
    key, spki = _register_cert(client, "admin@cabinet.fr", "0A")

    r = _cert_login(client, "admin@cabinet.fr", "0A", key)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert client.get("/api/me").get_json()["user"] == "admin@cabinet.fr"

    # mauvaise signature → 401
    key2, _ = _gen_key_spki()
    r = _cert_login(client, "admin@cabinet.fr", "0A", key2)
    assert r.status_code == 401


def test_cert_login_refuse_si_revoque(client):
    _register(client, "admin@cabinet.fr")
    key, spki = _register_cert(client, "admin@cabinet.fr", "0B")
    assert client.post("/api/pki/revoke", json={"serial": "0B"}).get_json()["ok"]
    r = _cert_login(client, "admin@cabinet.fr", "0B", key)
    assert r.status_code == 403


# --- Phase 3 : middleware d'autorisation ---


def test_revoquer_droit_bloque_toutes_les_routes(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "expert@cabinet.fr", "expert-comptable")
    _make_user(client, "compta@cabinet.fr", "comptable")
    cid = _make_client(client)

    _login(client, "expert@cabinet.fr")
    client.put("/api/rights", json={"username": "compta@cabinet.fr", "client_id": cid, "actif": True})

    _login(client, "compta@cabinet.fr")
    assert client.post("/api/sync", json={"blob": "B1", "client": cid}).get_json()["ok"]
    assert client.get(f"/api/db?client={cid}").get_json()["blob"] == "B1"
    assert client.get(f"/api/sync/pull?client={cid}").get_json()["blob"] == "B1"
    assert client.get(f"/api/history?client={cid}").get_json()["ok"]

    # l'expert désactive l'accès → 403 partout pour ce client
    _login(client, "expert@cabinet.fr")
    client.put("/api/rights", json={"username": "compta@cabinet.fr", "client_id": cid, "actif": False})
    _login(client, "compta@cabinet.fr")

    assert client.post("/api/sync", json={"blob": "B2", "client": cid}).status_code == 403
    assert client.get(f"/api/db?client={cid}").status_code == 403
    assert client.get(f"/api/sync/pull?client={cid}").status_code == 403
    assert client.get(f"/api/history?client={cid}").status_code == 403
    hist = client.get(f"/api/db?client={cid}").get_json()
    assert hist["code"] == "access_disabled"


def test_sans_droits_enregistres_acces_legacy_autorise(client):
    """ Tant qu'aucun droit n'est enregistré pour l'utilisateur, l'accès reste
    autorisé (migration progressive)."""
    _register(client, "admin@cabinet.fr")
    cid = _make_client(client)
    r = client.post("/api/sync", json={"blob": "B1", "client": cid})
    assert r.get_json()["ok"] is True


def test_cert_revoque_bloque_session_cert(client):
    _register(client, "admin@cabinet.fr")
    key, spki = _register_cert(client, "admin@cabinet.fr", "0C")
    assert _cert_login(client, "admin@cabinet.fr", "0C", key).get_json()["ok"]
    client.post("/api/pki/revoke", json={"serial": "0C"})
    r = client.get("/api/db")
    assert r.status_code == 403
    assert r.get_json()["code"] == "cert_revoked"
