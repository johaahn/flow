"""Tests d'authentification : aucun mot de passe — identification par certificat
client ou clé de sécurité (WebAuthn) uniquement."""

from app.auth import get_user_cabinet, register_user

from conftest import cert_login, ensure_cert_user


def test_register_user_sans_mot_de_passe(tmp_path):
    data = str(tmp_path)
    ok, err = register_user(data, "jui@example.com")
    assert ok, err
    # premier utilisateur non super-admin = administrateur
    assert get_user_cabinet(data, "jui@example.com") is not None


def test_register_duplicate(tmp_path):
    data = str(tmp_path)
    register_user(data, "jui@example.com")
    ok, err = register_user(data, "jui@example.com")
    assert not ok
    assert "existe" in err


def test_register_validation(tmp_path):
    data = str(tmp_path)
    ok, _ = register_user(data, "pas-un-email")
    assert not ok
    ok, _ = register_user(data, "ab")
    assert not ok


def test_role_validation(tmp_path):
    data = str(tmp_path)
    register_user(data, "admin@example.com")
    ok, err = register_user(data, "salarie@example.com", role="salarie")
    assert ok, err
    ok, err = register_user(data, "bad@example.com", role="inconnu")
    assert not ok and "Rôle invalide" in err


def test_login_mot_de_passe_desactive(client):
    """L'authentification par mot de passe est supprimée : POST /login renvoie 410."""
    res = client.post("/login", json={"username": "jui@example.com", "password": "supersecret"})
    assert res.status_code == 410
    assert res.get_json()["ok"] is False


def test_register_endpoint_supprime(client):
    res = client.post("/register", json={"username": "jui@example.com", "password": "supersecret"})
    assert res.status_code == 404


def test_login_page_ok(client):
    res = client.get("/login")
    assert res.status_code == 200


def test_cert_login_flow(client, app):
    cert_login(client, "jui@example.com")
    res = client.get("/api/me")
    body = res.get_json()
    assert body["ok"] is True
    assert body["user"] == "jui@example.com"
    assert "salt" not in body  # plus de sel PBKDF2 : plus de dérivation par mot de passe
    client.post("/logout")
    assert client.get("/api/me").status_code == 401


def test_cert_login_mauvaise_signature(client, app):
    from conftest import _CERT_KEYS
    ensure_cert_user(client, "jui@example.com")
    ser = _CERT_KEYS[(app.config["DATA_DIR"], "jui@example.com")][1]
    ch = client.get(f"/api/auth/challenge?username=jui@example.com&serial={ser}").get_json()
    assert ch["ok"]
    res = client.post("/api/auth/cert-login", json={
        "username": "jui@example.com", "serial": ser,
        "signature": "AAAA",  # signature invalide
    })
    assert res.status_code == 401
