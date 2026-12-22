"""Tests de la couche sécurité HTTP hors mode TESTING : CSRF, headers,
rate limiting, cookies de session."""

import os

import pytest

from app import create_app


@pytest.fixture()
def prod_app(tmp_path, monkeypatch):
    monkeypatch.setenv("FLASK_SECRET_KEY", "test-secret-key-0123456789")
    app = create_app(data_dir=str(tmp_path / "data"))
    # PAS de TESTING=True : les gardes de sécurité sont actives
    return app


@pytest.fixture()
def prod_client(prod_app):
    return prod_app.test_client()


def test_csrf_requis_sur_post(prod_client):
    prod_client.post("/register", json={"username": "a@b.co", "password": "password123"})
    r = prod_client.post("/api/sync", json={"blob": "X", "head": "h", "schema_version": 1})
    assert r.status_code == 403
    with prod_client.session_transaction() as s:
        token = s["csrf_token"]
    r = prod_client.post("/api/sync", json={"blob": "X", "head": "h", "schema_version": 1},
                         headers={"X-CSRF-Token": token})
    assert r.status_code == 200 and r.get_json()["ok"]
    r = prod_client.post("/api/sync", json={"blob": "X", "head": "h", "schema_version": 1},
                         headers={"X-CSRF-Token": "mauvais"})
    assert r.status_code == 403


def test_csrf_token_endpoint(prod_client):
    r = prod_client.get("/api/csrf-token")
    assert r.status_code == 200 and r.get_json()["token"]


def test_security_headers(prod_client):
    r = prod_client.get("/login")
    assert r.headers["X-Frame-Options"] == "DENY"
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["Referrer-Policy"] == "no-referrer"


def test_cookies_session_flags(prod_app, prod_client, monkeypatch):
    monkeypatch.delenv("FLOW_PRODUCTION", raising=False)
    monkeypatch.delenv("FLASK_ENV", raising=False)
    r = prod_client.post("/register", json={"username": "a@b.co", "password": "password123"})
    cookie = r.headers.get("Set-Cookie", "")
    assert "HttpOnly" in cookie
    assert "SameSite=Lax" in cookie
    assert "Secure" not in cookie  # pas en production


def test_rate_limit_login(prod_client):
    from app.rate_limit import _attempts
    _attempts.clear()
    codes = [prod_client.post("/login", json={
        "username": "x@y.zz", "password": "mauvais-mdp",
    }).status_code for _ in range(12)]
    assert codes[:10] == [401] * 10
    assert codes[10] == 429


def test_secret_key_failfast_production(tmp_path, monkeypatch):
    monkeypatch.setenv("FLOW_PRODUCTION", "1")
    monkeypatch.delenv("FLASK_SECRET_KEY", raising=False)
    with pytest.raises(RuntimeError):
        create_app(data_dir=str(tmp_path / "data"))
