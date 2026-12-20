"""EF-51 : provisioning des connecteurs en mode 'flow' — proxy zéro rétention.

Le serveur construit l'URL d'autorisation et échange le code côté serveur (secret
d'app en variables d'environnement, jamais exposé), puis renvoie les tokens UNE fois
au navigateur. Aucun credential n'est stocké côté serveur.
"""

import json
import urllib.request


def test_authorize_url_requiert_auth(client):
    r = client.get("/api/connecteurs/superpdp/authorize-url")
    assert r.status_code == 401


def test_powens_user_requiert_auth(client):
    r = client.post("/api/connecteurs/powens/user")
    assert r.status_code == 401


def test_authorize_url_sans_env(auth_client, monkeypatch):
    for k in ("SUPERPDP_CLIENT_ID", "SUPERPDP_REDIRECT_URI", "SUPERPDP_CLIENT_SECRET", "SUPERPDP_BASE_URL"):
        monkeypatch.delenv(k, raising=False)
    r = auth_client.get("/api/connecteurs/superpdp/authorize-url?login_hint=a@b.co")
    assert r.status_code == 502


def test_authorize_url_construit_avec_login_hint(auth_client, monkeypatch):
    monkeypatch.setenv("SUPERPDP_CLIENT_ID", "flow-app")
    monkeypatch.setenv("SUPERPDP_REDIRECT_URI", "https://flow.example/cb")
    r = auth_client.get("/api/connecteurs/superpdp/authorize-url?login_hint=a@b.co")
    assert r.status_code == 200
    url = r.get_json()["authorize_url"]
    assert url.startswith("https://api.superpdp.tech/oauth2/authorize?")
    assert "client_id=flow-app" in url
    assert "redirect_uri=https%3A%2F%2Fflow.example%2Fcb" in url
    assert "login_hint=a%40b.co" in url
    assert "secret" not in url.lower()


def test_token_sans_code(auth_client):
    r = auth_client.post("/api/connecteurs/superpdp/token", json={})
    assert r.status_code == 400


def test_token_echange_zero_retention(auth_client, monkeypatch, tmp_path):
    monkeypatch.setenv("SUPERPDP_CLIENT_ID", "flow-app")
    monkeypatch.setenv("SUPERPDP_CLIENT_SECRET", "flow-secret")
    monkeypatch.setenv("SUPERPDP_REDIRECT_URI", "https://flow.example/cb")

    captured = {}

    class FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"access_token": "at", "refresh_token": "rt", "expires_in": 3600}).encode()

    def fake_urlopen(req, timeout=15):
        captured["url"] = req.full_url
        captured["body"] = req.data.decode()
        return FakeResp()

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    r = auth_client.post("/api/connecteurs/superpdp/token", json={"code": "code123"})
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["tokens"]["access_token"] == "at"
    assert body["app_client_id"] == "flow-app"
    # le secret part vers SuperPDP dans l'échange, mais n'est jamais renvoyé au client
    assert "flow-secret" in captured["body"]
    assert "grant_type=authorization_code" in captured["body"]
    assert "flow-secret" not in json.dumps(body)
    # zéro rétention : aucun fichier de credential créé dans le répertoire data
    data_dir = tmp_path / "data"
    if data_dir.exists():
        creds = [p for p in data_dir.rglob("*") if p.is_file() and "cred" in p.name.lower()]
        assert creds == []


def test_powens_user_sans_env(auth_client, monkeypatch):
    monkeypatch.delenv("POWENS_CLIENT_ID", raising=False)
    monkeypatch.delenv("POWENS_CLIENT_SECRET", raising=False)
    r = auth_client.post("/api/connecteurs/powens/user")
    assert r.status_code == 502


def test_powens_user_renvoie_token_une_fois(auth_client, monkeypatch):
    monkeypatch.setenv("POWENS_CLIENT_ID", "flow-app")
    monkeypatch.setenv("POWENS_CLIENT_SECRET", "flow-secret")

    class FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"access_token": "powens-user-token"}).encode()

    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=15: FakeResp())
    r = auth_client.post("/api/connecteurs/powens/user")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["access_token"] == "powens-user-token"


def test_csp_desactive_par_defaut(client):
    """Par défaut aucun CSP connect-src n'est posé (ne bloque pas les connecteurs)."""
    r = client.get("/login")
    assert "connect-src" not in r.headers.get("Content-Security-Policy", "")


def test_csp_connect_src_restreint_les_domaines(tmp_path, monkeypatch):
    """Sécurité cross-domain opt-in (FLOW_CSP=1) : le CSP connect-src n'autorise que
    'self' + les API connues (cours BCE/Frankfurter, SuperPDP, Teledec)."""
    from app import create_app
    monkeypatch.setenv("FLOW_CSP", "1")
    application = create_app(data_dir=str(tmp_path / "data"))
    application.config["TESTING"] = True
    r = application.test_client().get("/login")
    csp = r.headers.get("Content-Security-Policy", "")
    assert "connect-src" in csp
    assert "'self'" in csp
    assert "https://api.frankfurter.app" in csp
    assert "https://data-api.ecb.europa.eu" in csp
    assert "https://api.superpdp.tech" in csp


def test_csp_connect_src_origines_supp_via_env(tmp_path, monkeypatch):
    from app import create_app
    monkeypatch.setenv("FLOW_CSP", "1")
    monkeypatch.setenv("FLOW_CONNECT_SRC", "https://api.example Perso")
    application = create_app(data_dir=str(tmp_path / "data"))
    application.config["TESTING"] = True
    r = application.test_client().get("/login")
    csp = r.headers.get("Content-Security-Policy", "")
    assert "https://api.example" in csp
