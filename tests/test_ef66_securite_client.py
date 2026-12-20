"""EF-66 — protection serveur du rôle « client » (V-SEC-1..3).

- V-SEC-1 : un utilisateur client n'accède qu'à son propre dossier (client_id lié),
  jamais à un autre client du cabinet, même en forgeant le paramètre `client`.
- V-SEC-2 : les routes comptables/EDI (cerfa, teledec) et l'administration
  (users, clients) sont interdites au rôle client (403).
- V-SEC-3 : /api/me/clients ne liste que le propre dossier du client.
"""

ADMIN = ("admin-ef66@example.com", "admin-password-1")
CLIENT_USER = ("client-a@example.com", "mot-de-passe-client-1")


def _login(client, username, password):
    r = client.post("/login", json={"username": username, "password": password})
    assert r.status_code == 200 and r.get_json()["ok"]


def _setup(client):
    """Admin + 2 dossiers (id générés par l'API) + un utilisateur client lié au dossier A.

    Retourne {"dossier-a": id, "dossier-b": id}.
    """
    r = client.post("/register", json={"username": ADMIN[0], "password": ADMIN[1]})
    assert r.status_code == 200 and r.get_json()["ok"]  # premier inscrit = administrateur
    _login(client, *ADMIN)
    ids = {}
    for name in ("dossier-a", "dossier-b"):
        r = client.post("/api/clients", json={"societe": f"Societe {name}"})
        assert r.status_code == 200, r.get_json()
        ids[name] = r.get_json()["id"]
    r = client.post("/api/users", json={
        "username": CLIENT_USER[0], "password": CLIENT_USER[1],
        "role": "client", "client_id": ids["dossier-a"],
    })
    assert r.status_code == 200, r.get_json()
    client.get("/logout")
    _login(client, *CLIENT_USER)
    return ids


def test_vsec1_client_ne_peut_pas_lire_autre_dossier(app, client):
    ids = _setup(client)
    A, B = ids["dossier-a"], ids["dossier-b"]
    # propre dossier : OK
    r = client.get(f"/api/sync/pull?client={A}")
    assert r.status_code == 200 and r.get_json()["ok"]
    # autre client du même cabinet : 403, même en forgeant le paramètre client
    for path in (
        f"/api/sync/pull?client={B}",
        f"/api/db?client={B}",
        f"/api/history?client={B}",
        f"/api/sync/events?client={B}",
    ):
        r = client.get(path)
        assert r.status_code == 403, path
    r = client.post("/api/sync", json={
        "client": B, "schema_version": 1, "blob": "AAAA", "head": "h",
    })
    assert r.status_code == 403


def test_vsec2_routes_compta_et_admin_interdites_au_role_client(app, client):
    _setup(client)
    for method, path in (
        ("get", "/api/users"),
        ("get", "/api/clients"),
        ("post", "/api/cerfa/2065/transmettre"),
        ("post", "/api/teledec/token"),
        ("get", "/api/cerfa/transmissions"),
    ):
        r = client.open(path, method=method, json={"xml": "<x/>"} if method == "post" else None)
        assert r.status_code == 403, (method, path, r.status_code)


def test_vsec3_me_clients_filtre_pour_role_client(app, client):
    ids = _setup(client)
    r = client.get("/api/me/clients")
    assert r.status_code == 200
    got = [c["id"] for c in r.get_json()["clients"]]
    assert got == [ids["dossier-a"]]
    # l'admin voit bien les deux dossiers
    client.get("/logout")
    _login(client, *ADMIN)
    r = client.get("/api/me/clients")
    got = {c["id"] for c in r.get_json()["clients"]}
    assert set(ids.values()) <= got


def test_role_client_sans_liaison_utilise_default(app, client):
    """Rétrocompatibilité : un rôle client sans client_id lié retombe sur 'default'."""
    r = client.post("/register", json={"username": ADMIN[0], "password": ADMIN[1]})
    assert r.get_json()["ok"]
    _login(client, *ADMIN)
    r = client.post("/api/users", json={
        "username": "client-sans-lien@example.com",
        "password": "mot-de-passe-client-2",
        "role": "client",
    })
    assert r.status_code == 200
    r = client.post("/api/clients", json={"societe": "Societe dossier-a"})
    other = r.get_json()["id"]
    client.get("/logout")
    _login(client, "client-sans-lien@example.com", "mot-de-passe-client-2")
    r = client.get("/api/sync/pull?client=default")
    assert r.status_code == 200
    r = client.get(f"/api/sync/pull?client={other}")
    assert r.status_code == 403


def test_role_salarie_meme_protection_que_client(app, client):
    """EF-67/V-SEC : le rôle « salarié » est protégé comme le rôle « client » :
    propre dossier uniquement, routes compta interdites (403)."""
    r = client.post("/register", json={"username": ADMIN[0], "password": ADMIN[1]})
    assert r.get_json()["ok"]
    _login(client, *ADMIN)
    ids = {}
    for name in ("dossier-a", "dossier-b"):
        r = client.post("/api/clients", json={"societe": f"Societe {name}"})
        ids[name] = r.get_json()["id"]
    r = client.post("/api/users", json={
        "username": "salarie-a@example.com", "password": "mot-de-passe-salarie-1",
        "role": "salarie", "client_id": ids["dossier-a"],
    })
    assert r.status_code == 200, r.get_json()
    client.get("/logout")
    _login(client, "salarie-a@example.com", "mot-de-passe-salarie-1")
    # propre dossier : OK ; autre dossier : 403
    r = client.get(f"/api/sync/pull?client={ids['dossier-a']}")
    assert r.status_code == 200
    r = client.get(f"/api/sync/pull?client={ids['dossier-b']}")
    assert r.status_code == 403
    # routes compta/admin : 403
    for method, path in (
        ("get", "/api/users"),
        ("get", "/api/clients"),
        ("post", "/api/cerfa/2065/transmettre"),
        ("get", "/api/cerfa/transmissions"),
    ):
        r = client.open(path, method=method, json={"xml": "<x/>"} if method == "post" else None)
        assert r.status_code == 403, (method, path, r.status_code)
    # /api/me/clients filtré sur le propre dossier
    r = client.get("/api/me/clients")
    assert [c["id"] for c in r.get_json()["clients"]] == [ids["dossier-a"]]
