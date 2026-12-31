"""Tests WebAuthn (clé de sécurité type YubiKey) : enregistrement d'un credential
ES256 et connexion par assertion signée, côté serveur."""

import base64
import hashlib
import json

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from conftest import cert_login

RP_ID = "localhost"


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64u_dec(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# --- Encodeur CBOR minimal (pour fabriquer l'attestationObject de test) ---

def _cbor(item) -> bytes:
    if isinstance(item, int):
        if item >= 0:
            return _cbor_head(0, item)
        return _cbor_head(1, -1 - item)
    if isinstance(item, bytes):
        return _cbor_head(2, len(item)) + item
    if isinstance(item, str):
        b = item.encode()
        return _cbor_head(3, len(b)) + b
    if isinstance(item, list):
        return _cbor_head(4, len(item)) + b"".join(_cbor(i) for i in item)
    if isinstance(item, dict):
        out = _cbor_head(5, len(item))
        for k, v in item.items():
            out += _cbor(k) + _cbor(v)
        return out
    raise TypeError(item)


def _cbor_head(major: int, val: int) -> bytes:
    if val < 24:
        return bytes([(major << 5) | val])
    if val < 256:
        return bytes([(major << 5) | 24, val])
    if val < 65536:
        return bytes([(major << 5) | 25]) + val.to_bytes(2, "big")
    return bytes([(major << 5) | 26]) + val.to_bytes(4, "big")


def _make_credential():
    """Génère une paire ES256 et fabrique authData + attestationObject (fmt none)."""
    key = ec.generate_private_key(ec.SECP256R1())
    pub = key.public_key().public_numbers()
    x = pub.x.to_bytes(32, "big")
    y = pub.y.to_bytes(32, "big")
    cose = {1: 2, 3: -7, -1: 1, -2: x, -3: y}
    cred_id = b"test-cred-id-0001"
    rp_hash = hashlib.sha256(RP_ID.encode()).digest()
    flags = 0x01 | 0x40  # UP | AT
    sign_count = 1
    auth_data = rp_hash + bytes([flags]) + sign_count.to_bytes(4, "big")
    auth_data += b"\x00" * 16  # aaguid
    auth_data += len(cred_id).to_bytes(2, "big") + cred_id
    auth_data += _cbor(cose)
    att_obj = _cbor({"fmt": "none", "attStmt": {}, "authData": auth_data})
    return key, cred_id, att_obj


def _client_data(challenge: str, typ: str) -> str:
    return _b64u(json.dumps({
        "type": typ, "challenge": challenge,
        "origin": "http://localhost", "crossOrigin": False,
    }).encode())


def _setup_user(client):
    cert_login(client, "admin@cabinet.fr")
    from app.auth import register_user, get_user_cabinet
    data_dir = client.application.config["DATA_DIR"]
    cab = get_user_cabinet(data_dir, "admin@cabinet.fr")
    register_user(data_dir, "compta@cabinet.fr", role="comptable", cabinet_id=cab["id"])


def test_webauthn_register_et_login(client):
    _setup_user(client)
    # enregistrement du credential pour compta@cabinet.fr (par l'admin connecté)
    r = client.post("/api/webauthn/register/options", json={"username": "compta@cabinet.fr"})
    assert r.status_code == 200, r.get_json()
    opts = r.get_json()
    assert opts["ok"] and opts["challenge"]

    key, cred_id, att_obj = _make_credential()
    r = client.post("/api/webauthn/register", json={
        "clientDataJSON": _client_data(opts["challenge"], "webauthn.create"),
        "attestationObject": _b64u(att_obj),
    })
    assert r.status_code == 200 and r.get_json()["ok"], r.get_json()
    assert r.get_json()["cred_id"] == _b64u(cred_id)

    # connexion par clé de sécurité (nouveau client = nouvelle session)
    c2 = client.application.test_client()
    r = c2.get("/api/webauthn/login/options?username=compta@cabinet.fr")
    assert r.status_code == 200, r.get_json()
    lopts = r.get_json()
    assert lopts["ok"] and lopts["challenge"]

    rp_hash = hashlib.sha256(RP_ID.encode()).digest()
    auth_data = rp_hash + bytes([0x01]) + (2).to_bytes(4, "big")  # UP, signCount=2
    cd = _client_data(lopts["challenge"], "webauthn.get")
    signed = auth_data + hashlib.sha256(_b64u_dec(cd)).digest()
    sig = key.sign(signed, ec.ECDSA(hashes.SHA256()))
    r = c2.post("/api/webauthn/login", json={
        "username": "compta@cabinet.fr", "credId": _b64u(cred_id),
        "clientDataJSON": cd,
        "authenticatorData": _b64u(auth_data),
        "signature": _b64u(sig),
    })
    assert r.status_code == 200 and r.get_json()["ok"], r.get_json()
    assert r.get_json()["user"] == "compta@cabinet.fr"
    me = c2.get("/api/me").get_json()
    assert me["ok"] and me["user"] == "compta@cabinet.fr"


def test_webauthn_login_signature_invalide(client):
    _setup_user(client)
    r = client.post("/api/webauthn/register/options", json={"username": "compta@cabinet.fr"})
    opts = r.get_json()
    key, cred_id, att_obj = _make_credential()
    client.post("/api/webauthn/register", json={
        "clientDataJSON": _client_data(opts["challenge"], "webauthn.create"),
        "attestationObject": _b64u(att_obj),
    })
    c2 = client.application.test_client()
    lopts = c2.get("/api/webauthn/login/options?username=compta@cabinet.fr").get_json()
    rp_hash = hashlib.sha256(RP_ID.encode()).digest()
    auth_data = rp_hash + bytes([0x01]) + (2).to_bytes(4, "big")
    cd = _client_data(lopts["challenge"], "webauthn.get")
    other_key = ec.generate_private_key(ec.SECP256R1())  # mauvaise clé
    signed = auth_data + hashlib.sha256(_b64u_dec(cd)).digest()
    sig = other_key.sign(signed, ec.ECDSA(hashes.SHA256()))
    r = c2.post("/api/webauthn/login", json={
        "username": "compta@cabinet.fr", "credId": _b64u(cred_id),
        "clientDataJSON": cd, "authenticatorData": _b64u(auth_data), "signature": _b64u(sig),
    })
    assert r.status_code == 401


def test_webauthn_login_challenge_invalide(client):
    _setup_user(client)
    r = client.post("/api/webauthn/register/options", json={"username": "compta@cabinet.fr"})
    opts = r.get_json()
    key, cred_id, att_obj = _make_credential()
    client.post("/api/webauthn/register", json={
        "clientDataJSON": _client_data(opts["challenge"], "webauthn.create"),
        "attestationObject": _b64u(att_obj),
    })
    c2 = client.application.test_client()
    c2.get("/api/webauthn/login/options?username=compta@cabinet.fr")
    # mauvais challenge dans le clientDataJSON
    rp_hash = hashlib.sha256(RP_ID.encode()).digest()
    auth_data = rp_hash + bytes([0x01]) + (2).to_bytes(4, "big")
    cd = _client_data(_b64u(b"mauvais-challenge"), "webauthn.get")
    signed = auth_data + hashlib.sha256(_b64u_dec(cd)).digest()
    sig = key.sign(signed, ec.ECDSA(hashes.SHA256()))
    r = c2.post("/api/webauthn/login", json={
        "username": "compta@cabinet.fr", "credId": _b64u(cred_id),
        "clientDataJSON": cd, "authenticatorData": _b64u(auth_data), "signature": _b64u(sig),
    })
    assert r.status_code == 400


def test_webauthn_replay_sign_count_refuse(client):
    _setup_user(client)
    r = client.post("/api/webauthn/register/options", json={"username": "compta@cabinet.fr"})
    opts = r.get_json()
    key, cred_id, att_obj = _make_credential()
    client.post("/api/webauthn/register", json={
        "clientDataJSON": _client_data(opts["challenge"], "webauthn.create"),
        "attestationObject": _b64u(att_obj),
    })
    c2 = client.application.test_client()
    lopts = c2.get("/api/webauthn/login/options?username=compta@cabinet.fr").get_json()
    rp_hash = hashlib.sha256(RP_ID.encode()).digest()
    auth_data = rp_hash + bytes([0x01]) + (1).to_bytes(4, "big")  # signCount=1 <= enregistré
    cd = _client_data(lopts["challenge"], "webauthn.get")
    signed = auth_data + hashlib.sha256(_b64u_dec(cd)).digest()
    sig = key.sign(signed, ec.ECDSA(hashes.SHA256()))
    r = c2.post("/api/webauthn/login", json={
        "username": "compta@cabinet.fr", "credId": _b64u(cred_id),
        "clientDataJSON": cd, "authenticatorData": _b64u(auth_data), "signature": _b64u(sig),
    })
    assert r.status_code == 401
    assert "Compteur" in r.get_json()["error"]
