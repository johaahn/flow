"""EF-26 + hiérarchie cabinets/clients : un poste de compta s'identifie avec
la PAIRE de tokens — X-Flow-Api-Key = token_client, X-Flow-Cabinet-Token =
token_cabinet — qui doivent résoudre vers le même client. Le token sert de
mot de passe. La rotation du token_client révoque l'ancien.

La création des cabinets/clients se fait en CLI locale (tools/admin.py), pas en HTTP.
"""

from app import auth


def test_gestion_cabinets_en_cli_clients_en_http(tmp_path, app):
    """Séparation des responsabilités : cabinet = CLI locale serveur (tools/admin.py),
    client = HTTP depuis l'IHM (scopé au cabinet)."""
    import subprocess
    import sys
    import os
    data_dir = str(tmp_path / "data")
    root = os.path.join(os.path.dirname(__file__), "..")
    env = {"PATH": "/usr/bin:/bin", "FLOW_DATA_DIR": data_dir}
    # 1. cabinet via CLI serveur
    r = subprocess.run([sys.executable, "tools/admin.py", "cabinets", "create", "Cabinet CLI"],
                       capture_output=True, text=True, env=env, cwd=root)
    assert r.returncode == 0, r.stderr
    assert "token_cabinet" in r.stdout
    cab = auth.list_cabinets(data_dir)[0]
    # 2. pas de route HTTP pour créer un cabinet
    c = app.test_client()
    assert c.post("/api/cabinets", json={"nom": "HTTP"}).status_code in (404, 405)
    # 3. client via HTTP (IHM) : admin du cabinet connecté
    auth.register_user(data_dir, "admin@b.co", "supersecret", role="administrateur", cabinet_id=cab["id"])
    c = app.test_client()
    c.post("/login", json={"username": "admin@b.co", "password": "supersecret"})
    r = c.post(f"/api/cabinets/{cab['id']}/clients",
               json={"societe": "Client IHM", "siren": "123456789"})
    assert r.status_code == 200
    assert r.get_json()["token_client"]
    cl = auth.list_clients(data_dir, cab["id"])[0]
    assert cl["societe"] == "Client IHM"


def test_data_exige_la_paire_de_tokens(client_ctx):
    c, H, _cid, _clid, token_client, _tcab = client_ctx
    assert c.get("/api/db").status_code == 401
    assert c.get("/api/db", headers={"X-Flow-Api-Key": token_client}).status_code == 401
    assert c.get("/api/db", headers={"X-Flow-Cabinet-Token": H["X-Flow-Cabinet-Token"]}).status_code == 401
    assert c.get("/api/db", headers=H).status_code == 200


def test_mauvais_token_cabinet_refuse(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    bad = dict(H)
    bad["X-Flow-Cabinet-Token"] = "faux-token-cabinet"
    assert c.get("/api/db", headers=bad).status_code == 401
    assert c.post("/api/sync", json={"blob": "B", "schema_version": 1}, headers=bad).status_code == 401


def test_nouveau_poste_se_connecte_avec_la_paire(client_ctx):
    """Un nouveau client (test_client vierge) s'identifie avec la paire et synchro."""
    app = client_ctx[0].application
    H = client_ctx[1]
    fresh = app.test_client()
    r = fresh.post("/api/sync", json={"blob": "BLOB-NOUVEAU-POSTE🔒", "head": "h1", "schema_version": 1}, headers=H)
    assert r.status_code == 200
    assert fresh.get("/api/sync/pull", headers=H).get_json()["blob"] == "BLOB-NOUVEAU-POSTE🔒"


def test_regeneration_token_client_revoque(client_ctx):
    """La rotation du token_client (CLI locale) révoque l'ancien."""
    c, H, _cid, client_id, old_token, _tcab = client_ctx
    data_dir = c.application.config["DATA_DIR"]
    fresh = c.application.test_client()
    assert fresh.get("/api/db", headers=H).status_code == 200
    _ok, _e, new_token = auth.regenerate_client_token(data_dir, client_id)
    assert new_token and new_token != old_token
    newH = {"X-Flow-Api-Key": new_token, "X-Flow-Cabinet-Token": H["X-Flow-Cabinet-Token"]}
    assert fresh.get("/api/db", headers=H).status_code == 401
    assert fresh.get("/api/db", headers=newH).status_code == 200


def test_token_utilisateur_pour_annuaire(client_ctx):
    """X-Flow-User-Token (token = mot de passe) ouvre l'annuaire selon le rôle,
    mais ne donne pas accès aux données compta (vault)."""
    c = client_ctx[0]
    c.post("/login", json={"username": "admin@b.co", "password": "supersecret"})
    new = c.post("/api/users/admin@b.co/token/regenerate").get_json()
    H = {"X-Flow-User-Token": new["token"]}
    assert c.get("/api/users", headers=H).status_code == 200
    assert c.get("/api/cabinets", headers=H).status_code == 200
    assert c.get("/api/db", headers=H).status_code == 401
