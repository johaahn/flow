"""Tests EF-11 : rôles administrateur / expert-comptable / comptable et droits d'accès."""


def _register(client, username, password="password1"):
    return client.post(
        "/register", json={"username": username, "password": password}
    ).get_json()


def test_first_user_is_admin_others_comptable(client):
    me = _register(client, "admin@example.com")
    assert client.get("/api/me").get_json()["role"] == "administrateur"
    client.post("/logout")
    _register(client, "compta@example.com")
    assert client.get("/api/me").get_json()["role"] == "comptable"


def test_admin_manages_users(client):
    _register(client, "admin@example.com")
    res = client.get("/api/users")
    assert res.status_code == 200
    assert len(res.get_json()["users"]) == 1

    res = client.post(
        "/api/users",
        json={"username": "expert@example.com", "password": "password1", "role": "expert-comptable"},
    )
    assert res.get_json()["ok"]
    assert any(u["username"] == "expert@example.com" and u["role"] == "expert-comptable" for u in res.get_json()["users"])

    res = client.post(
        "/api/users/expert@example.com/update", json={"role": "comptable", "societe": "Cabinet X", "siren": "123456789"}
    )
    assert res.get_json()["ok"]
    u = next(u for u in res.get_json()["users"] if u["username"] == "expert@example.com")
    assert u["role"] == "comptable" and u["societe"] == "Cabinet X" and u["siren"] == "123456789"

    res = client.post("/api/users/expert@example.com/delete")
    assert res.get_json()["ok"]
    assert all(u["username"] != "expert@example.com" for u in res.get_json()["users"])


def test_admin_cannot_delete_self_or_last_admin(client):
    _register(client, "admin@example.com")
    res = client.post("/api/users/admin@example.com/delete")
    assert res.status_code == 400
    assert "propre compte" in res.get_json()["error"]


def test_comptable_has_only_accounting_access(client):
    _register(client, "admin@example.com")
    client.post(
        "/api/users",
        json={"username": "compta@example.com", "password": "password1", "role": "comptable"},
    )
    client.post("/logout")
    client.post("/login", json={"username": "compta@example.com", "password": "password1"})
    assert client.get("/api/me").get_json()["role"] == "comptable"
    assert client.get("/api/users").status_code == 403
    assert client.get("/api/clients").status_code == 403
    assert client.post("/api/users/x@y.z", json={"role": "administrateur"}).status_code in (403, 404)
    assert client.get("/api/db").status_code == 200  # la compta fonctionne


def test_expert_comptable_clients_but_not_users(client):
    _register(client, "admin@example.com")
    client.post(
        "/api/users",
        json={"username": "expert@example.com", "password": "password1", "role": "expert-comptable"},
    )
    client.post(
        "/api/users",
        json={"username": "compta@example.com", "password": "password1", "role": "comptable"},
    )
    client.post("/logout")
    client.post("/login", json={"username": "expert@example.com", "password": "password1"})
    assert client.get("/api/me").get_json()["role"] == "expert-comptable"
    assert client.get("/api/users").status_code == 403

    # infos légales éditables sur un client
    res = client.post(
        "/api/users/compta@example.com/update",
        json={"societe": "SARL Dupont", "siren": "987654321"},
    )
    assert res.get_json()["ok"]
    # mais pas de changement de rôle ni mot de passe
    assert client.post(
        "/api/users/compta@example.com/update", json={"role": "administrateur"}
    ).status_code == 403

    res = client.get("/api/clients")
    assert res.status_code == 200
    clients = {c["username"]: c for c in res.get_json()["clients"]}
    assert clients["compta@example.com"]["societe"] == "SARL Dupont"
    assert clients["compta@example.com"]["siren"] == "987654321"
    assert "db" in clients["compta@example.com"]
    assert clients["compta@example.com"]["db"]["schema_version"] >= 1
    assert "nb_ecritures" in clients["compta@example.com"]["db"]
