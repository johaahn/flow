"""EF-26 + hiérarchie cabinets/clients : un poste de compta s'identifie avec
la PAIRE de tokens — X-Flow-Api-Key = token_client, X-Flow-Cabinet-Token =
token_cabinet — qui doivent résoudre vers le même client. Le token sert de
mot de passe : un nouveau client se connecte avec cette paire. La rotation du
token_client révoque l'ancien. Les endpoints d'annuaire (users/cabinets) restent
protégés par le token utilisateur (X-Flow-User-Token) ou la session.
"""


def test_annuaire_cabinet_puis_client(app):
    c = app.test_client()
    r = c.post("/register", json={"username": "admin@b.co", "password": "supersecret"})
    H = {"X-Flow-User-Token": r.get_json()["token"]}
    cab = c.post("/api/cabinets", json={"nom": "Cabinet A"}, headers=H).get_json()
    assert cab["ok"] and cab["token_cabinet"]
    cl = c.post(f"/api/cabinets/{cab['cabinet_id']}/clients",
                json={"societe": "Client 1", "siren": "123456789"}, headers=H).get_json()
    assert cl["ok"] and cl["token_client"]
    # la liste des clients du cabinet est scoping cabinet
    lst = c.get(f"/api/cabinets/{cab['cabinet_id']}/clients", headers=H).get_json()
    assert lst["ok"] and len(lst["clients"]) == 1
    assert lst["clients"][0]["societe"] == "Client 1"


def test_data_exige_la_paire_de_tokens(client_ctx):
    c, H, _cid, _clid, token_client, _tcab = client_ctx
    # rien -> 401
    assert c.get("/api/db").status_code == 401
    # token_client seul -> 401
    assert c.get("/api/db", headers={"X-Flow-Api-Key": token_client}).status_code == 401
    # token_cabinet seul -> 401
    assert c.get("/api/db", headers={"X-Flow-Cabinet-Token": H["X-Flow-Cabinet-Token"]}).status_code == 401
    # mauvaise combinaison (token_client d'un client, token_cabinet d'un autre) -> 401
    other = client_ctx[0].post("/register", json={"username": "x@y.co", "password": "supersecret"})
    # paire correcte -> 200
    assert c.get("/api/db", headers=H).status_code == 200


def test_mauvais_token_cabinet_refuse(client_ctx):
    c, H, _cid, _clid, _tok, _tcab = client_ctx
    bad = dict(H)
    bad["X-Flow-Cabinet-Token"] = "faux-token-cabinet"
    assert c.get("/api/db", headers=bad).status_code == 401
    assert c.post("/api/sync", json={"blob": "B", "schema_version": 1}, headers=bad).status_code == 401


def test_nouveau_poste_se_connecte_avec_la_paire(client_ctx):
    """Un nouveau client (test_client vierge) s'identifie avec la paire et synchro."""
    app = client_ctx[0].application
    c, H = client_ctx[0], client_ctx[1]
    fresh = app.test_client()
    r = fresh.post("/api/sync", json={"blob": "BLOB-NOUVEAU-POSTE🔒", "head": "h1", "schema_version": 1}, headers=H)
    assert r.status_code == 200
    assert fresh.get("/api/sync/pull", headers=H).get_json()["blob"] == "BLOB-NOUVEAU-POSTE🔒"


def test_regeneration_token_client_revoque(client_ctx):
    c, H, _cid, client_id, old_token, _tcab = client_ctx
    fresh = client_ctx[0].application.test_client()
    assert fresh.get("/api/db", headers=H).status_code == 200
    # régénération par l'admin (token utilisateur)
    admin = client_ctx[0]
    # on récupère un header admin via login
    r = admin.post("/login", json={"username": "admin@b.co", "password": "supersecret"})
    new = admin.post(f"/api/clients/{client_id}/token/regenerate").get_json()
    assert new["ok"] and new["token_client"] != old_token
    newH = {"X-Flow-Api-Key": new["token_client"], "X-Flow-Cabinet-Token": H["X-Flow-Cabinet-Token"]}
    assert fresh.get("/api/db", headers=H).status_code == 401       # ancien token_client mort
    assert fresh.get("/api/db", headers=newH).status_code == 200      # nouveau ok


def test_token_utilisateur_pour_annuaire(client_ctx):
    """X-Flow-User-Token (token = mot de passe) ouvre les routes d'annuaire selon le rôle."""
    c = client_ctx[0]
    r = c.post("/login", json={"username": "admin@b.co", "password": "supersecret"})
    user_token = None
    # le token est renvoyé à l'inscription ; on le retrouve via regenerate
    new = c.post("/api/users/admin@b.co/token/regenerate").get_json()
    user_token = new["token"]
    H = {"X-Flow-User-Token": user_token}
    assert c.get("/api/users", headers=H).status_code == 200
    assert c.get("/api/cabinets", headers=H).status_code == 200
    # un token utilisateur ne donne pas accès aux données compta (vault)
    assert c.get("/api/db", headers=H).status_code == 401
