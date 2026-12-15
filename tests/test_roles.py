"""EF-11 : rôles utilisateurs (administrateur / expert-comptable / comptable).

Le premier inscrit est administrateur. Les routes /api/users sont réservées à
l'administrateur, /api/clients à administrateur + expert-comptable, la compta
(blob chiffré) à tous les rôles connectés.
"""


def _login(client, username, password):
    return client.post("/login", json={"username": username, "password": password})


def test_premier_inscrit_est_admin(auth_client):
    me = auth_client.get("/api/me").get_json()
    assert me["role"] == "administrateur"
    assert auth_client.get("/api/users").status_code == 200


def test_admin_cree_utilisateurs(auth_client):
    r = auth_client.post("/api/users", json={
        "username": "compta@b.co", "password": "password123", "role": "comptable",
    })
    assert r.status_code == 200 and r.get_json()["ok"] is True
    r = auth_client.post("/api/users", json={
        "username": "expert@b.co", "password": "password123", "role": "expert-comptable",
    })
    assert r.status_code == 200


def test_comptable_acces_compta_mais_pas_users_clients(app, auth_client):
    auth_client.post("/api/users", json={
        "username": "compta@b.co", "password": "password123", "role": "comptable",
    })
    c2 = app.test_client()
    assert _login(c2, "compta@b.co", "password123").get_json()["role"] == "comptable"
    assert c2.get("/api/me").status_code == 200          # session compta : oui
    assert c2.get("/api/db").status_code == 401          # données : il faut la paire de tokens client
    assert c2.get("/api/users").status_code == 403      # utilisateurs : non
    assert c2.get("/api/clients").status_code == 403     # clients : non


def test_expert_comptable_clients_mais_pas_users(app, auth_client):
    auth_client.post("/api/users", json={
        "username": "expert@b.co", "password": "password123", "role": "expert-comptable",
    })
    c2 = app.test_client()
    _login(c2, "expert@b.co", "password123")
    r = c2.get("/api/clients")
    assert r.status_code == 200
    body = r.get_json()
    assert all("db" in c and "size_bytes" in c["db"] for c in body["clients"])
    assert c2.get("/api/users").status_code == 403


def test_admin_ne_supprime_pas_son_propre_compte(auth_client):
    r = auth_client.post("/api/users/jui@example.com/delete")
    assert r.status_code == 400
    assert "propre compte" in r.get_json()["error"]


def test_dernier_admin_non_retrograde(auth_client):
    r = auth_client.post("/api/users/jui@example.com/update", json={"role": "comptable"})
    assert r.status_code == 400
    assert "dernier administrateur" in r.get_json()["error"]


def test_role_invalide_refuse(auth_client):
    r = auth_client.post("/api/users", json={
        "username": "x@b.co", "password": "password123", "role": "superadmin",
    })
    assert r.status_code == 400
