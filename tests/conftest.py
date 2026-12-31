import base64
import datetime
import os
import tempfile

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID

from app import create_app, pki
from app.auth import get_user_cabinet, register_user


@pytest.fixture()
def app(tmp_path):
    application = create_app(data_dir=str(tmp_path / "data"))
    application.config["TESTING"] = True
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


# --- Helpers d'authentification par certificat (aucun mot de passe) ---

_CERT_KEYS: dict = {}


def gen_cert(username: str, serial: str = "01"):
    """Génère côté « client » une paire RSA-2048 + un certificat auto-signé."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    spki = base64.b64encode(key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, username)])
    cert = (x509.CertificateBuilder()
            .subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(int(serial, 16))
            .not_valid_before(datetime.datetime.now(datetime.timezone.utc))
            .not_valid_after(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=365))
            .sign(key, hashes.SHA256()))
    cert_der = base64.b64encode(cert.public_bytes(serialization.Encoding.DER)).decode()
    return key, spki, cert_der


def ensure_cert_user(client, username, role="comptable", serial=None, allow_superadmin=False,
                     join_session_cabinet=True, client_id=None):
    """Crée l'utilisateur si besoin et enregistre son certificat côté serveur.
    Aucun mot de passe n'est fixé : l'identification se fera par certificat.
    join_session_cabinet=False → l'utilisateur fonde son propre cabinet."""
    import hashlib
    if serial is None:
        serial = hashlib.sha1(username.encode()).hexdigest()[:16].upper()
    data_dir = client.application.config["DATA_DIR"]
    cab = get_user_cabinet(data_dir, username)
    if not cab:
        # si une session est active, créer l'utilisateur dans le même cabinet
        cabinet_id = None
        if join_session_cabinet and not allow_superadmin:
            me = client.get("/api/me").get_json()
            if me.get("ok") and me.get("cabinet"):
                cabinet_id = me["cabinet"]["id"]
        register_user(data_dir, username, role=role, cabinet_id=cabinet_id,
                      client_id=client_id, allow_superadmin=allow_superadmin)
        cab = get_user_cabinet(data_dir, username)
    cache_key = (data_dir, username)
    if cache_key not in _CERT_KEYS:
        key, spki, cert_der = gen_cert(username, serial)
        cab_id = cab["id"] if cab else 0  # super-admin : cabinet_id 0
        ok, err = pki.register_cert(data_dir, cab_id, username, serial, spki, cert_der, "2030-01-01")
        assert ok, err
        _CERT_KEYS[cache_key] = (key, serial)
    return cab


def cert_login(client, username, role="comptable", serial=None, allow_superadmin=False,
               join_session_cabinet=True, client_id=None):
    """Login par certificat (challenge-response RSA-PSS) — remplace l'ancien login par mot de passe."""
    ensure_cert_user(client, username, role=role, serial=serial, allow_superadmin=allow_superadmin,
                     join_session_cabinet=join_session_cabinet, client_id=client_id)
    key, ser = _CERT_KEYS[(client.application.config["DATA_DIR"], username)]
    headers = {}
    tok = client.get("/api/csrf-token").get_json()
    if tok.get("token"):
        headers["X-CSRF-Token"] = tok["token"]
    ch = client.get(f"/api/auth/challenge?username={username}&serial={ser}").get_json()
    assert ch.get("ok"), ch
    sig = key.sign(
        ch["challenge"].encode(),
        padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
        hashes.SHA256(),
    )
    r = client.post("/api/auth/cert-login", json={
        "username": username, "serial": ser,
        "signature": base64.b64encode(sig).decode(),
    }, headers=headers)
    assert r.get_json().get("ok"), r.get_json()


@pytest.fixture()
def auth_client(client, app):
    cert_login(client, "jui@example.com")
    client.post(
        "/api/exercices/creer",
        json={"date_debut": "2026-01-01", "date_fin": "2026-12-31"},
    )
    return client
