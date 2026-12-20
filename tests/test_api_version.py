"""Version de l'API vault/sync côté serveur : exposée publiquement pour que les
clients puissent refuser un serveur d'api_version inférieure AVANT de se connecter
(la fonction vault — blob chiffré poussé/tiré tel quel — est inchangée tant que
l'api_version ne change pas, indépendamment de la version du logiciel)."""

import pytest

from app import create_app
from app.routes import API_VERSION, MIN_API_VERSION


@pytest.fixture()
def client(tmp_path):
    app = create_app(str(tmp_path / "data"))
    app.config["TESTING"] = True
    c = app.test_client()
    c.post("/register", json={"username": "a@b.co", "password": "password123"})
    return c


def test_api_version_publique_sans_authentification(tmp_path):
    """GET /api/version est public (pas de session) : un client peut vérifier la
    version de l'API avant même de s'authentifier."""
    app = create_app(str(tmp_path / "data"))
    app.config["TESTING"] = True
    c = app.test_client()
    r = c.get("/api/version")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["version"]  # version du logiciel (peut évoluer indépendamment)
    assert body["api_version"] == API_VERSION
    assert body["min_api_version"] == MIN_API_VERSION
    assert body["api_version"] >= body["min_api_version"]


def test_api_version_dans_schema_authentifie(client):
    r = client.get("/api/schema")
    assert r.status_code == 200
    body = r.get_json()
    assert body["api_version"] == API_VERSION
    assert body["min_api_version"] == MIN_API_VERSION
    assert body["schema_version"] >= body["min_supported_version"]


def test_sync_refuse_schema_version_inferieure_au_minimum(client, monkeypatch):
    """Si le serveur relève son minimum (ex. MIN_VAULT_VERSION=2), un client en
    schema_version 1 est refusé : on ne peut pas pousser vers un schéma plus ancien."""
    import app.routes as routes
    monkeypatch.setattr(routes, "MIN_VAULT_VERSION", 2)
    r = client.post("/api/sync", json={"blob": "BLOB", "head": "h", "schema_version": 1})
    assert r.status_code == 409
    assert r.get_json()["ok"] is False


def test_sync_refuse_schema_version_superieure_a_celle_du_serveur(client):
    from app.routes import VAULT_SCHEMA_VERSION
    r = client.post("/api/sync", json={"blob": "BLOB", "head": "h", "schema_version": VAULT_SCHEMA_VERSION + 1})
    assert r.status_code == 409


def test_sync_accepte_schema_version_courante(client):
    from app.routes import VAULT_SCHEMA_VERSION
    r = client.post("/api/sync", json={"blob": "BLOB", "head": "h", "schema_version": VAULT_SCHEMA_VERSION})
    assert r.status_code == 200
    assert r.get_json()["ok"] is True
