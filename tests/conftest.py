import os
import tempfile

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
    client.post(
        "/register",
        json={"username": "jui@example.com", "password": "supersecret"},
    )
    return client
