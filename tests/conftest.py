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


@pytest.fixture()
def auth_client(client):
    """Client de test avec un utilisateur admin enregistré (session IHM)."""
    client.post(
        "/register",
        json={"username": "jui@example.com", "password": "supersecret"},
    )
    return client


@pytest.fixture()
def client_ctx(app):
    """Contexte client complet : cabinet + client + paire de tokens (token_client,
    token_cabinet). Retourne (http_client, data_headers, ids...)."""
    c = app.test_client()
    r = c.post("/register", json={"username": "admin@b.co", "password": "supersecret"})
    user_token = r.get_json()["token"]
    H = {"X-Flow-User-Token": user_token}
    cab = c.post("/api/cabinets", json={"nom": "Cabinet Test"}, headers=H).get_json()
    cabinet_id, token_cabinet = cab["cabinet_id"], cab["token_cabinet"]
    cl = c.post(
        f"/api/cabinets/{cabinet_id}/clients",
        json={"societe": "Ma Societe", "siren": "123456789", "type_societe": "SAS_IS"},
        headers=H,
    ).get_json()
    client_id, token_client = cl["client_id"], cl["token_client"]
    data_headers = {"X-Flow-Api-Key": token_client, "X-Flow-Cabinet-Token": token_cabinet}
    return c, data_headers, cabinet_id, client_id, token_client, token_cabinet
