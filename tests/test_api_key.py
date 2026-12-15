"""EF-26 : token par utilisateur sur le serveur (users.db) — le token sert de mot
de passe. Un nouveau client s'identifie avec (username, token) via /login ou via
le header X-Flow-Api-Key. La rotation du token révoque l'ancien immédiatement.
"""

import pytest

from app import create_app
from app.auth import get_user_by_token


@pytest.fixture()
def env(tmp_path):
    app = create_app(str(tmp_path / "data"))
    app.config["TESTING"] = True
    boot = app.test_client()
    r = boot.post("/register", json={"username": "admin@b.co", "password": "supersecret"})
    admin_token = r.get_json()["token"]
    assert admin_token
    return app, boot, admin_token


def test_register_renvoie_un_token(env):
    _app, boot, admin_token = env
    assert get_user_by_token(str(env[0].config["DATA_DIR"]), admin_token)["username"] == "admin@b.co"


def test_login_avec_token_comme_mot_de_passe(env):
    """Un nouveau client s'identifie avec (username, token) et récupère le sel."""
    app, _boot, admin_token = env
    c = app.test_client()
    r = c.post("/login", json={"username": "admin@b.co", "token": admin_token})
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True and body["role"] == "administrateur"
    assert body["salt"]  # pour la dérivation de la clé AES côté client
    assert c.get("/api/me").get_json()["user"] == "admin@b.co"


def test_header_x_flow_api_key_authentifie(env):
    app, _boot, admin_token = env
    c = app.test_client()
    r = c.get("/api/db", headers={"X-Flow-Api-Key": admin_token})
    assert r.status_code == 200 and r.get_json()["ok"] is True
    # le token d'admin ouvre aussi les routes admin (rôle pris sur users.db)
    assert c.get("/api/users", headers={"X-Flow-Api-Key": admin_token}).status_code == 200


def test_token_invalide_401(env):
    app, _boot, _tok = env
    c = app.test_client()
    assert c.get("/api/db", headers={"X-Flow-Api-Key": "faux-token"}).status_code == 401
    assert c.get("/api/db").status_code == 401


def test_admin_cree_utilisateur_avec_token(env):
    app, boot, admin_token = env
    r = boot.post("/api/users", json={
        "username": "compta@b.co", "password": "password123", "role": "comptable",
    })
    assert r.status_code == 200
    user_token = r.get_json()["token"]
    assert user_token and user_token != admin_token
    # nouveau client : login avec le token, puis accès compta mais pas admin
    c = app.test_client()
    assert c.post("/login", json={"username": "compta@b.co", "token": user_token}).status_code == 200
    assert c.get("/api/db").status_code == 200
    assert c.get("/api/users").status_code == 403
    # et via header directement
    c2 = app.test_client()
    assert c2.get("/api/db", headers={"X-Flow-Api-Key": user_token}).status_code == 200
    assert c2.get("/api/users", headers={"X-Flow-Api-Key": user_token}).status_code == 403


def test_regeneration_revoque_ancien_token(env):
    app, boot, _admin_token = env
    r = boot.post("/api/users", json={
        "username": "compta@b.co", "password": "password123", "role": "comptable",
    })
    old_token = r.get_json()["token"]
    c_old = app.test_client()
    assert c_old.get("/api/db", headers={"X-Flow-Api-Key": old_token}).status_code == 200
    r = boot.post("/api/users/compta@b.co/token/regenerate")
    assert r.status_code == 200
    new_token = r.get_json()["token"]
    assert new_token and new_token != old_token
    assert c_old.get("/api/db", headers={"X-Flow-Api-Key": old_token}).status_code == 401
    assert app.test_client().get("/api/db", headers={"X-Flow-Api-Key": new_token}).status_code == 200
