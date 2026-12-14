"""Tests EF-10 : versionnage du schéma des bases client, négociation synchrone
client/serveur, refus des incréments d'ancienne version, migration d'anciennes bases."""

import os
import sqlite3

from app.db_manager import SCHEMA_VERSION, client_db_path


def _block(op, data, key=None):
    b = {"op": op, "data": data}
    if key:
        b["key"] = key
    return b


def _journal_block():
    return _block("insert_journal", {"code": "VTE", "libelle": "Ventes"}, "ins:j:1")


def test_schema_endpoint(auth_client):
    res = auth_client.get("/api/schema")
    body = res.get_json()
    assert res.status_code == 200
    assert body["ok"]
    assert body["schema_version"] == SCHEMA_VERSION
    assert body["min_supported_version"] == 1
    assert any(m["version"] == 2 for m in body["migrations"])
    mig2 = next(m for m in body["migrations"] if m["version"] == 2)
    assert "ecritures.etat" in mig2["fields"]


def test_sync_refuses_old_client_version(auth_client):
    res = auth_client.post(
        "/api/sync",
        json={"schema_version": 1, "blocks": [_journal_block()]},
    )
    assert res.status_code == 409
    body = res.get_json()
    assert body["upgrade_required"] is True
    assert body["client_version"] == 1
    assert body["server_version"] == SCHEMA_VERSION
    # aucun bloc appliqué
    data = auth_client.get("/api/db").get_json()["data"]
    assert data["journaux"] == []


def test_sync_refuses_missing_version_treated_as_v1(auth_client):
    res = auth_client.post("/api/sync", json={"blocks": [_journal_block()]})
    assert res.status_code == 409
    assert res.get_json()["upgrade_required"] is True


def test_sync_refuses_newer_client(auth_client):
    res = auth_client.post(
        "/api/sync",
        json={"schema_version": SCHEMA_VERSION + 1, "blocks": [_journal_block()]},
    )
    assert res.status_code == 409
    assert res.get_json()["upgrade_required"] is False


def test_sync_accepts_current_version(auth_client):
    res = auth_client.post(
        "/api/sync",
        json={"schema_version": SCHEMA_VERSION, "blocks": [_journal_block()]},
    )
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["applied"] == 1
    assert body["data"]["schema_version"] == SCHEMA_VERSION


def test_legacy_db_is_migrated_and_stamped(app, auth_client, tmp_path):
    # Base "v1" : schéma d'avant EF-7/EF-8, sans user_version, avec une écriture.
    path = client_db_path(str(tmp_path / "data"), "jui@example.com")
    if os.path.exists(path):
        os.remove(path)
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE comptes (id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT NOT NULL UNIQUE, libelle TEXT NOT NULL);
        CREATE TABLE journaux (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, libelle TEXT NOT NULL);
        CREATE TABLE ecritures (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, journal_id INTEGER NOT NULL, compte_id INTEGER NOT NULL, libelle TEXT NOT NULL, debit REAL NOT NULL DEFAULT 0, credit REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, snapshot BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        INSERT INTO journaux (code, libelle) VALUES ('VTE', 'Ventes');
        INSERT INTO comptes (numero, libelle) VALUES ('707', 'Ventes');
        INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit) VALUES ('2025-01-15', 1, 1, 'E1', 10, 0);
        """
    )
    conn.commit()
    conn.close()

    data = auth_client.get("/api/db").get_json()["data"]
    assert data["schema_version"] == SCHEMA_VERSION
    # règle de migration : etat construit à 'brouillon', exercice_id à NULL
    e = data["ecritures"][0]
    assert e["etat"] == "brouillon"
    assert e["exercice_id"] is None
    assert data["exercices"] == []

    conn = sqlite3.connect(path)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    conn.close()
