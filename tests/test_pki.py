"""Tests phase 0 — PKI serveur : enregistrement des parties publiques de certificats,
renouvellement/révocation (CRL), droits user↔client (expert-comptable), blob de clés
par utilisateur (avec contrôle de version), vérification de signature."""

import base64
import datetime

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID

from app import create_app, pki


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


def _make_user(client, username, role="comptable"):
    r = client.post("/api/users", json={
        "username": username, "password": "password123", "role": role,
    })
    assert r.get_json()["ok"] is True


def _gen_cert(username: str, serial: str):
    """Génère côté « client » une paire RSA-2048 + un certificat auto-signé."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    spki = base64.b64encode(
        key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    ).decode()
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, username)])
    cert = (
        x509.CertificateBuilder()
        .subject_name(name).issuer_name(name)
        .public_key(key.public_key())
        .serial_number(int(serial, 16) if serial.isdigit() is False else int(serial))
        .not_valid_before(datetime.datetime.now(datetime.timezone.utc))
        .not_valid_after(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=365))
        .sign(key, hashes.SHA256())
    )
    cert_der = base64.b64encode(cert.public_bytes(serialization.Encoding.DER)).decode()
    return key, spki, cert_der


def _register_cert(client, username, serial):
    _, spki, cert_der = _gen_cert(username, serial)
    r = client.post("/api/pki/register", json={
        "username": username, "serial": serial, "spki_b64": spki, "cert_der_b64": cert_der,
        "not_after": "2030-01-01",
    })
    assert r.get_json()["ok"] is True, r.get_json()
    return spki


# --- Enregistrement des certificats ---


def test_register_cert_admin_only(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr")
    _login(client, "compta@cabinet.fr")
    _, spki, cert_der = _gen_cert("compta@cabinet.fr", "01")
    r = client.post("/api/pki/register", json={
        "username": "compta@cabinet.fr", "serial": "01", "spki_b64": spki, "cert_der_b64": cert_der,
    })
    assert r.status_code == 403


def test_register_cert_et_serial_unique(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr")
    _register_cert(client, "compta@cabinet.fr", "01")
    # même serial → refusé
    _, spki2, cert2 = _gen_cert("compta@cabinet.fr", "01")
    r = client.post("/api/pki/register", json={
        "username": "compta@cabinet.fr", "serial": "01", "spki_b64": spki2, "cert_der_b64": cert2,
    })
    assert r.status_code == 400
    assert "Serial" in r.get_json()["error"]


def test_register_cert_autre_cabinet_refuse(client, app):
    _register(client, "admin@cabinet.fr")
    _register(client, "admin@autre.fr")  # autre cabinet
    r = client.post("/api/pki/register", json={
        "username": "admin@cabinet.fr", "serial": "02",
        "spki_b64": "eA==", "cert_der_b64": "eA==",
    })
    assert r.status_code == 403


# --- Renouvellement / révocation / CRL ---


def test_renew_revoque_ancien_certificat(client, app):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr")
    _register_cert(client, "compta@cabinet.fr", "01")
    _register_cert(client, "compta@cabinet.fr", "02")  # deuxième serial actif

    r = client.post("/api/pki/renew", json={
        "username": "compta@cabinet.fr", "serial": "03",
        **{k: v for k, v in zip(("spki_b64", "cert_der_b64"), _gen_cert("compta@cabinet.fr", "03")[1:])},
        "not_after": "2031-01-01",
    })
    assert r.get_json()["ok"] is True

    app_dir = app.config["DATA_DIR"]
    cab = client.get("/api/me").get_json()["cabinet"]["id"]
    assert pki.cert_is_active(app_dir, cab, "compta@cabinet.fr", "03") is True
    assert pki.cert_is_active(app_dir, cab, "compta@cabinet.fr", "01") is False
    assert pki.cert_is_active(app_dir, cab, "compta@cabinet.fr", "02") is False
    crl = pki.list_crl(app_dir, cab)
    assert {c["serial"] for c in crl} == {"01", "02"}


def test_revoke_et_crl_endpoint(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr")
    _register_cert(client, "compta@cabinet.fr", "01")
    r = client.post("/api/pki/revoke", json={"username": "compta@cabinet.fr", "serial": "01"})
    assert r.get_json()["ok"] is True
    crl = client.get("/api/pki/crl").get_json()["crl"]
    assert any(c["serial"] == "01" for c in crl)


# --- Vérification de signature (challenge-response) ---


def test_verify_signature(app):
    key, spki, _ = _gen_cert("u@cabinet.fr", "0A")
    msg = "challenge-123"
    sig = base64.b64encode(key.sign(
        msg.encode(),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )).decode()
    assert pki.verify_signature(spki, msg, sig) is True
    assert pki.verify_signature(spki, "autre", sig) is False
    assert pki.verify_signature("pas-une-cle", msg, sig) is False


# --- Droits user↔client (expert-comptable) ---


def test_rights_expert_comptable_only(client, app):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr", role="comptable")
    _make_user(client, "expert@cabinet.fr", role="expert-comptable")
    cid = client.post("/api/clients", json={
        "societe": "Sté A", "siren": "123456789", "type_societe": "SAS_IS",
    }).get_json()["id"]

    _login(client, "compta@cabinet.fr")
    r = client.put("/api/rights", json={"username": "compta@cabinet.fr", "client_id": cid, "actif": True})
    assert r.status_code == 403

    _login(client, "expert@cabinet.fr")
    r = client.put("/api/rights", json={"username": "compta@cabinet.fr", "client_id": cid, "actif": True})
    assert r.get_json()["ok"] is True
    rights = client.get("/api/rights", query_string={"username": "compta@cabinet.fr"}).get_json()["rights"]
    assert rights and rights[0]["client_id"] == cid and rights[0]["actif"] == 1

    # désactivation
    client.put("/api/rights", json={"username": "compta@cabinet.fr", "client_id": cid, "actif": False})
    cab = client.get("/api/me").get_json()["cabinet"]["id"]
    assert pki.get_right(app.config["DATA_DIR"], cab, "compta@cabinet.fr", cid) is False


# --- Blob de clés par utilisateur (versioning anti-conflit) ---


def test_user_blob_versioning(client, app):
    _register(client, "admin@cabinet.fr")
    r = client.put("/api/keys/blob", json={"wrap_b64": "WRAP-1"})
    assert r.get_json()["ok"] is True and r.get_json()["version"] == 1
    r = client.get("/api/keys/blob")
    assert r.get_json()["wrap_b64"] == "WRAP-1"

    # conflit de version
    r = client.put("/api/keys/blob", json={"wrap_b64": "WRAP-2", "expected_version": 99})
    assert r.status_code == 409
    # version attendue correcte → OK
    r = client.put("/api/keys/blob", json={"wrap_b64": "WRAP-2", "expected_version": 1})
    assert r.get_json()["ok"] is True and r.get_json()["version"] == 2


def test_blob_autre_utilisateur_admin_only(client):
    _register(client, "admin@cabinet.fr")
    _make_user(client, "compta@cabinet.fr")
    # le comptable ne peut pas écrire le blob d'un autre
    _login(client, "compta@cabinet.fr")
    r = client.put("/api/keys/blob", json={"username": "admin@cabinet.fr", "wrap_b64": "X"})
    assert r.status_code == 403
    # l'admin oui
    _login(client, "admin@cabinet.fr")
    r = client.put("/api/keys/blob", json={"username": "compta@cabinet.fr", "wrap_b64": "X"})
    assert r.get_json()["ok"] is True
