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
    """Contexte client complet : cabinet + client créés localement (comme la CLI
    tools/admin.py), plus la paire de tokens. Retourne (http_client, data_headers, ...)."""
    from app import auth
    data_dir = app.config["DATA_DIR"]
    auth.register_user(data_dir, "admin@b.co", "supersecret")
    _ok, _e, cabinet_id, token_cabinet = auth.create_cabinet(data_dir, "Cabinet Test")
    _ok, _e, client_id, token_client = auth.create_client(
        data_dir, cabinet_id, societe="Ma Societe", siren="123456789", type_societe="SAS_IS"
    )
    c = app.test_client()
    data_headers = {"X-Flow-Api-Key": token_client, "X-Flow-Cabinet-Token": token_cabinet}
    return c, data_headers, cabinet_id, client_id, token_client, token_cabinet
