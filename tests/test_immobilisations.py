"""EF-33 : tests du module immobilisations (schéma v10, ops sync, routes API)."""

import sqlite3

from app.db_manager import apply_change_blocks, get_client_db, SCHEMA_VERSION


def _seed_compte_journal(auth_client):
    auth_client.post("/api/sync", json={
        "schema_version": SCHEMA_VERSION,
        "blocks": [
            {"op": "insert_journal", "key": "immo:j1", "data": {"code": "OD", "libelle": "Opérations diverses"}},
            {"op": "insert_compte", "key": "immo:c1", "data": {"numero": "215", "libelle": "Installations"}},
            {"op": "insert_compte", "key": "immo:c2", "data": {"numero": "601", "libelle": "Achats"}},
        ],
    })


# --- Tests unitaires apply_change_blocks ---


def test_insert_immo_ok(auth_client, app):
    _seed_compte_journal(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    result = apply_change_blocks(path, [{
        "op": "insert_immo",
        "key": "t:immo1",
        "data": {
            "compte_id": 1, "libelle": "Machine outils",
            "date_mise_service": "2026-01-01", "valeur_origine": 50000.0, "duree_mois": 60,
        },
    }])
    assert result["errors"] == []
    assert result["applied"] == 1
    conn = sqlite3.connect(path)
    row = conn.execute("SELECT * FROM immobilisations").fetchone()
    conn.close()
    assert row[2] == "Machine outils"  # libelle
    assert row[4] == 50000.0  # valeur_origine
    assert row[7] == "active"  # statut


def test_update_immo(auth_client, app):
    _seed_compte_journal(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [{
        "op": "insert_immo", "key": "t:immo2",
        "data": {"compte_id": 1, "libelle": "Véhicule", "date_mise_service": "2026-01-01",
                 "valeur_origine": 20000.0, "duree_mois": 48},
    }])
    result = apply_change_blocks(path, [{
        "op": "update_immo", "key": "t:immo2u",
        "data": {"id": 1, "statut": "cedee", "libelle": "Véhicule cédé"},
    }])
    assert result["errors"] == []
    conn = sqlite3.connect(path)
    row = conn.execute("SELECT libelle, statut FROM immobilisations WHERE id = 1").fetchone()
    conn.close()
    assert row[0] == "Véhicule cédé"
    assert row[1] == "cedee"


def test_delete_immo(auth_client, app):
    _seed_compte_journal(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [{
        "op": "insert_immo", "key": "t:immo3",
        "data": {"compte_id": 1, "libelle": "X", "date_mise_service": "2026-01-01",
                 "valeur_origine": 1000.0, "duree_mois": 12},
    }])
    result = apply_change_blocks(path, [{"op": "delete_immo", "key": "t:immo3d", "data": {"id": 1}}])
    assert result["applied"] == 1
    conn = sqlite3.connect(path)
    assert conn.execute("SELECT COUNT(*) FROM immobilisations").fetchone()[0] == 0
    conn.close()


def test_schema_version_is_11(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION == 11
    cols = {r[1] for r in conn.execute("PRAGMA table_info(ecritures)")}
    assert "lettrage_code" in cols
    assert "lettrage_date" in cols
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "immobilisations" in tables
    assert "audit_log" in tables
    conn.close()


# --- Tests routes API ---


def test_immo_route_requires_auth(client):
    assert client.get("/api/immobilisations").status_code == 401
    assert client.post("/api/immobilisations", json={}).status_code == 401


def test_immo_create_compte_classe2_only(auth_client):
    _seed_compte_journal(auth_client)
    res = auth_client.post("/api/immobilisations", json={
        "compte_id": 2, "libelle": "Test", "date_mise_service": "2026-01-01",
        "valeur_origine": 100.0, "duree_mois": 12,
    })
    assert res.status_code == 400
    assert "classe 2" in res.get_json()["error"]


def test_immo_create_and_list(auth_client):
    _seed_compte_journal(auth_client)
    res = auth_client.post("/api/immobilisations", json={
        "compte_id": 1, "libelle": "Machine", "date_mise_service": "2026-01-01",
        "valeur_origine": 50000.0, "duree_mois": 60,
    })
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert len(body["immobilisations"]) == 1
    assert body["immobilisations"][0]["libelle"] == "Machine"
    res = auth_client.get("/api/immobilisations")
    assert res.get_json()["immobilisations"][0]["valeur_origine"] == 50000.0


def test_immo_update_route(auth_client):
    _seed_compte_journal(auth_client)
    auth_client.post("/api/immobilisations", json={
        "compte_id": 1, "libelle": "Machine", "date_mise_service": "2026-01-01",
        "valeur_origine": 50000.0, "duree_mois": 60,
    })
    res = auth_client.post("/api/immobilisations/1", json={"statut": "cedee"})
    assert res.status_code == 200
    assert res.get_json()["immobilisations"][0]["statut"] == "cedee"


def test_immo_delete_admin_only(auth_client):
    _seed_compte_journal(auth_client)
    auth_client.post("/api/immobilisations", json={
        "compte_id": 1, "libelle": "Machine", "date_mise_service": "2026-01-01",
        "valeur_origine": 50000.0, "duree_mois": 60,
    })
    # le user de test est admin (premier inscrit), donc OK
    res = auth_client.post("/api/immobilisations/1/delete")
    assert res.status_code == 200
    assert res.get_json()["immobilisations"] == []


def test_amortir_generates_ecritures(auth_client):
    _seed_compte_journal(auth_client)
    auth_client.post("/api/immobilisations", json={
        "compte_id": 1, "libelle": "Machine", "date_mise_service": "2026-01-01",
        "valeur_origine": 6000.0, "duree_mois": 60,
    })
    res = auth_client.post("/api/immobilisations/amortir", json={"date": "2026-02-01"})
    assert res.status_code == 200
    assert res.get_json()["nb_immos"] == 1
    data = auth_client.get("/api/db").get_json()["data"]
    amort_ecritures = [e for e in data["ecritures"] if "Amort." in (e.get("libelle") or "")]
    assert len(amort_ecritures) == 2  # débit 681 + crédit 28x
    assert all(e["debit"] == 100.0 or e["credit"] == 100.0 for e in amort_ecritures)
