"""EF-32 : tests du journal d'audit immuable (users.db + base client, triggers, routes)."""

import sqlite3

import pytest

from app.audit import ensure_audit_table, log, list_audit
from app.auth import _users_db_path
from app.db_manager import apply_change_blocks, get_client_db, SCHEMA_VERSION


# --- Niveau 1 : users.db (auth) ---


def test_users_db_audit_table_created(app):
    from app.auth import _init_users_db
    _init_users_db(app.config["DATA_DIR"])
    conn = sqlite3.connect(_users_db_path(app.config["DATA_DIR"]))
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "audit_log" in tables
    conn.close()


def test_login_is_audited(client, app):
    client.post("/register", json={"username": "audit@example.com", "password": "supersecret"})
    client.post("/login", json={"username": "audit@example.com", "password": "supersecret"})
    conn = sqlite3.connect(_users_db_path(app.config["DATA_DIR"]))
    rows = list_audit(conn, action="login")
    conn.close()
    assert any(r["user"] == "audit@example.com" for r in rows)


def test_login_failed_is_audited(client, app):
    client.post("/login", json={"username": "nobody@example.com", "password": "wrongpass1"})
    conn = sqlite3.connect(_users_db_path(app.config["DATA_DIR"]))
    rows = list_audit(conn, action="login_failed")
    conn.close()
    assert len(rows) >= 1


def test_users_audit_log_is_immutable(app):
    conn = sqlite3.connect(_users_db_path(app.config["DATA_DIR"]))
    ensure_audit_table(conn)
    log(conn, "login", user="x@example.com")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("UPDATE audit_log SET user='hacker' WHERE id=1")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM audit_log WHERE id=1")
    conn.close()


# --- Niveau 2 : base client ---


def test_client_db_has_audit_log_schema_v11(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION == 11
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "audit_log" in tables
    triggers = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='trigger'")}
    assert "audit_log_immutable_update" in triggers
    assert "audit_log_immutable_delete" in triggers
    conn.close()


def test_client_audit_log_is_immutable(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    log(conn, "insert_ecriture", user="jui@example.com", entity="ecriture", entity_id=1)
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("UPDATE audit_log SET action='hack'")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM audit_log")
    conn.close()


def test_sync_ops_are_audited(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [
        {"op": "insert_journal", "key": "a:j", "data": {"code": "BQ", "libelle": "Banque"}},
        {"op": "insert_compte", "key": "a:c", "data": {"numero": "512", "libelle": "Banque"}},
        {"op": "insert_ecriture", "key": "a:e1",
         "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 1, "libelle": "Test",
                  "debit": 10.0, "credit": 0.0, "etat": "brouillon"}},
        {"op": "lettrer", "key": "a:ltr",
         "data": {"lettrage_code": "LTR-2026-001", "lettrage_date": "2026-01-02", "ecriture_ids": [1]}},
    ], audit_user="jui@example.com")
    conn = sqlite3.connect(path)
    rows = list_audit(conn, limit=100)
    conn.close()
    actions = {r["action"] for r in rows}
    assert {"insert_journal", "insert_compte", "insert_ecriture", "lettrer"} <= actions
    assert all(r["user"] == "jui@example.com" for r in rows)


def test_audit_filters(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    apply_change_blocks(path, [
        {"op": "insert_journal", "key": "b:j", "data": {"code": "VTE", "libelle": "Ventes"}},
        {"op": "insert_compte", "key": "b:c", "data": {"numero": "707", "libelle": "Ventes"}},
    ], audit_user="jui@example.com")
    conn = sqlite3.connect(path)
    assert len(list_audit(conn, action="insert_journal")) == 1
    assert len(list_audit(conn, user="autre")) == 0
    assert len(list_audit(conn, action="inexistant")) == 0
    conn.close()


# --- Routes API ---


def test_audit_routes_require_role(client):
    assert client.get("/api/audit").status_code == 401
    assert client.get("/api/audit/export").status_code == 401
    assert client.get("/api/admin/audit").status_code == 401


def test_audit_route_forbidden_for_comptable(client, app):
    client.post("/register", json={"username": "admin@example.com", "password": "supersecret"})
    # le premier user est admin ; on crée un comptable via l'admin
    client.post("/api/users", json={"username": "compta@example.com", "password": "supersecret", "role": "comptable"})
    client.post("/logout")
    client.post("/login", json={"username": "compta@example.com", "password": "supersecret"})
    res = client.get("/api/audit")
    assert res.status_code == 403


def test_audit_route_ok_for_admin(auth_client):
    auth_client.post("/api/sync", json={
        "schema_version": SCHEMA_VERSION,
        "blocks": [{"op": "insert_journal", "key": "c:j", "data": {"code": "BQ", "libelle": "Banque"}}],
    })
    res = auth_client.get("/api/audit")
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert any(e["action"] == "insert_journal" for e in body["entries"])


def test_audit_export_csv(auth_client):
    auth_client.post("/api/sync", json={
        "schema_version": SCHEMA_VERSION,
        "blocks": [{"op": "insert_journal", "key": "d:j", "data": {"code": "BQ", "libelle": "Banque"}}],
    })
    res = auth_client.get("/api/audit/export")
    assert res.status_code == 200
    text = res.data.decode("utf-8")
    assert text.startswith("id;ts;user;action")
    assert "insert_journal" in text


def test_audit_entity_history(auth_client):
    auth_client.post("/api/sync", json={
        "schema_version": SCHEMA_VERSION,
        "blocks": [
            {"op": "insert_journal", "key": "e:j", "data": {"code": "BQ", "libelle": "Banque"}},
            {"op": "insert_compte", "key": "e:c", "data": {"numero": "512", "libelle": "Banque"}},
            {"op": "insert_ecriture", "key": "e:e1",
             "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 1, "libelle": "X",
                      "debit": 5.0, "credit": 0.0, "etat": "brouillon"}},
        ],
    })
    res = auth_client.get("/api/audit/entity/ecriture/1")
    assert res.status_code == 200
    entries = res.get_json()["entries"]
    assert any(e["action"] == "insert_ecriture" for e in entries)


def test_admin_audit_route(auth_client):
    res = auth_client.get("/api/admin/audit?action=login")
    assert res.status_code == 200
    assert res.get_json()["ok"]
