"""EF-34 : tests du lettrage (colonnes schéma v10, ops lettrer/delettrer, routes API)."""

import sqlite3

from app.db_manager import apply_change_blocks, get_client_db, SCHEMA_VERSION


def _seed_ecritures(auth_client, n=4):
    """Crée journal BQ + compte 512 + n écritures (2 au débit, 2 au crédit)."""
    blocks = [
        {"op": "insert_journal", "key": "ltr:j", "data": {"code": "BQ", "libelle": "Banque"}},
        {"op": "insert_compte", "key": "ltr:c", "data": {"numero": "512", "libelle": "Banque"}},
    ]
    for i in range(1, n + 1):
        debit = 100.0 if i % 2 == 1 else 0.0
        credit = 0.0 if i % 2 == 1 else 100.0
        blocks.append({
            "op": "insert_ecriture", "key": f"ltr:e{i}",
            "data": {"date": f"2026-01-{i:02d}", "journal_id": 1, "compte_id": 1,
                     "libelle": f"Op {i}", "debit": debit, "credit": credit, "etat": "valide"},
        })
    auth_client.post("/api/sync", json={"schema_version": SCHEMA_VERSION, "blocks": blocks})


# --- Tests unitaires ops sync ---


def test_lettrer_op_sets_code_and_etat(auth_client, app):
    _seed_ecritures(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    result = apply_change_blocks(path, [{
        "op": "lettrer", "key": "ltr:1",
        "data": {"lettrage_code": "LTR-2026-001", "lettrage_date": "2026-02-01",
                 "ecriture_ids": [1, 2]},
    }])
    assert result["errors"] == []
    conn = sqlite3.connect(path)
    rows = conn.execute("SELECT id, lettrage_code, etat FROM ecritures WHERE id IN (1,2)").fetchall()
    conn.close()
    assert all(r[1] == "LTR-2026-001" and r[2] == "lettree" for r in rows)


def test_lettrer_requires_code_and_ids(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    result = apply_change_blocks(path, [{"op": "lettrer", "key": "ltr:bad", "data": {}}])
    assert result["errors"]


def test_delettrer_op_clears(auth_client, app):
    _seed_ecritures(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [{
        "op": "lettrer", "key": "ltr:2",
        "data": {"lettrage_code": "LTR-2026-002", "lettrage_date": "2026-02-01",
                 "ecriture_ids": [1, 2]},
    }])
    result = apply_change_blocks(path, [{
        "op": "delettrer", "key": "ltr:2d", "data": {"ecriture_ids": [1, 2]},
    }])
    assert result["errors"] == []
    conn = sqlite3.connect(path)
    rows = conn.execute("SELECT lettrage_code, etat FROM ecritures WHERE id IN (1,2)").fetchall()
    conn.close()
    assert all(r[0] is None and r[1] == "valide" for r in rows)


# --- Tests routes API ---


def test_lettrer_route_requires_auth(client):
    assert client.post("/api/ecritures/lettrer", json={}).status_code == 401


def test_lettrer_route_needs_2_ids(auth_client):
    res = auth_client.post("/api/ecritures/lettrer", json={"ecriture_ids": [1]})
    assert res.status_code == 400


def test_lettrer_route_generates_code(auth_client):
    _seed_ecritures(auth_client)
    res = auth_client.post("/api/ecritures/lettrer", json={"ecriture_ids": [1, 2]})
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert body["lettrage_code"].startswith("LTR-")
    ecritures = {e["id"]: e for e in body["data"]["ecritures"]}
    assert ecritures[1]["etat"] == "lettree"
    assert ecritures[1]["lettrage_code"] == body["lettrage_code"]
    assert ecritures[2]["etat"] == "lettree"


def test_delettrer_route_admin(auth_client):
    _seed_ecritures(auth_client)
    auth_client.post("/api/ecritures/lettrer", json={"ecriture_ids": [1, 2]})
    res = auth_client.post("/api/ecritures/delettrer", json={"ecriture_ids": [1, 2]})
    assert res.status_code == 200
    ecritures = {e["id"]: e for e in res.get_json()["data"]["ecritures"]}
    assert ecritures[1]["lettrage_code"] is None
    assert ecritures[1]["etat"] == "valide"


def test_rapprochement_proposes_offsetting(auth_client):
    _seed_ecritures(auth_client, n=4)
    # écritures 1,3 au débit de 100 ; 2,4 au crédit de 100
    res = auth_client.get("/api/ecritures/rapprochement?ids=1&ids=3")
    body = res.get_json()
    assert body["ok"]
    assert body["solde"] == 200.0
    prop_ids = {p["id"] for p in body["propositions"]}
    assert 2 in prop_ids and 4 in prop_ids  # montants opposés


def test_lettrage_merge_lww(auth_client, app):
    """Deux blocs lettrer concurrents : le second (ts plus récent) gagne sur les mêmes écritures."""
    _seed_ecritures(auth_client)
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [
        {"op": "lettrer", "key": "ltr:A", "ts": "2026-01-01T10:00:00Z",
         "data": {"lettrage_code": "LTR-2026-A", "lettrage_date": "2026-01-01", "ecriture_ids": [1, 2]}},
        {"op": "lettrer", "key": "ltr:B", "ts": "2026-01-01T11:00:00Z",
         "data": {"lettrage_code": "LTR-2026-B", "lettrage_date": "2026-01-02", "ecriture_ids": [1, 2]}},
    ])
    conn = sqlite3.connect(path)
    codes = [r[0] for r in conn.execute("SELECT DISTINCT lettrage_code FROM ecritures WHERE id IN (1,2)")]
    conn.close()
    assert codes == ["LTR-2026-B"]
