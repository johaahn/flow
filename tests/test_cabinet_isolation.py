"""Isolation entre cabinets : un utilisateur de cabinet n'a accès ni à
l'annuaire ni aux données (vault) des autres cabinets.

- Annuaire : scoping par cabinet_id de l'appelant (403 ou liste filtrée).
- Données : la paire de tokens ne résout que si token_client et token_cabinet
  appartiennent au même client (sinon 401).
"""

import pytest

from app import auth, create_app


@pytest.fixture()
def two_cabinets(tmp_path):
    data_dir = str(tmp_path / "data")
    app = create_app(data_dir)
    app.config["TESTING"] = True
    # admin serveur (bootstrap, sans cabinet)
    auth.register_user(data_dir, "root@server.co", "supersecret")
    # cabinet A + client A + utilisateur comptable du cabinet A
    _o, _e, cabA, tok_cabA = auth.create_cabinet(data_dir, "Cabinet A")
    _o, _e, clA, tok_clA = auth.create_client(data_dir, cabA, societe="Client A", siren="111111111")
    auth.register_user(data_dir, "comptaA@a.co", "password123", role="comptable", cabinet_id=cabA)
    # cabinet B + client B
    _o, _e, cabB, tok_cabB = auth.create_cabinet(data_dir, "Cabinet B")
    _o, _e, clB, tok_clB = auth.create_client(data_dir, cabB, societe="Client B", siren="222222222")
    return {
        "app": app, "data_dir": data_dir,
        "cabA": cabA, "cabB": cabB, "clA": clA, "clB": clB,
        "tok_cabA": tok_cabA, "tok_cabB": tok_cabB,
        "tok_clA": tok_clA, "tok_clB": tok_clB,
    }


def _login_user(env, username, password):
    c = env["app"].test_client()
    r = c.post("/login", json={"username": username, "password": password})
    assert r.status_code == 200
    return c


def test_annuaire_scope_par_cabinet(two_cabinets):
    env = two_cabinets
    c = _login_user(env, "comptaA@a.co", "password123")
    # la liste des cabinets ne montre que le sien (ici compta n'a pas le droit, 403)
    assert c.get("/api/cabinets").status_code == 403
    # un admin du cabinet A ne voit que son cabinet
    auth.register_user(env["data_dir"], "adminA@a.co", "password123", role="administrateur", cabinet_id=env["cabA"])
    ca = _login_user(env, "adminA@a.co", "password123")
    cabinets = ca.get("/api/cabinets").get_json()["cabinets"]
    assert [x["id"] for x in cabinets] == [env["cabA"]]
    clients = ca.get("/api/clients").get_json()["clients"]
    assert [x["id"] for x in clients] == [env["clA"]]
    # accès à l'annuaire du cabinet B -> 403
    assert ca.get(f"/api/cabinets/{env['cabB']}/clients").status_code == 403


def test_donnees_inter_cabinets_refusees(two_cabinets):
    env = two_cabinets
    c = env["app"].test_client()
    # token_client du cabinet B + token_cabinet du cabinet A -> 401
    cross1 = {"X-Flow-Api-Key": env["tok_clB"], "X-Flow-Cabinet-Token": env["tok_cabA"]}
    assert c.get("/api/db", headers=cross1).status_code == 401
    # token_client A + token_cabinet B -> 401
    cross2 = {"X-Flow-Api-Key": env["tok_clA"], "X-Flow-Cabinet-Token": env["tok_cabB"]}
    assert c.get("/api/db", headers=cross2).status_code == 401
    assert c.post("/api/sync", json={"blob": "X", "schema_version": 1}, headers=cross1).status_code == 401
    # la bonne paire du cabinet A fonctionne
    goodA = {"X-Flow-Api-Key": env["tok_clA"], "X-Flow-Cabinet-Token": env["tok_cabA"]}
    assert c.get("/api/db", headers=goodA).status_code == 200
    # et le vault du client B reste inaccessible même avec sa propre paire si on n'est pas du cabinet :
    # (la paire B est par définition du cabinet B — un poste du cabinet A ne la possède pas)
