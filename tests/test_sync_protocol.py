"""Tests EF-18 : protocole client/serveur façon git — hash chaîné, pull since, merge."""

import hashlib
import json
import sqlite3

from app.db_manager import SCHEMA_VERSION, client_db_path, pull_actions


def _sync(client, blocks):
    return client.post(
        "/api/sync", json={"schema_version": SCHEMA_VERSION, "blocks": blocks}
    ).get_json()


def _insert(libelle, ts, key=None, debit=10):
    data = {
        "date": "2026-03-15", "journal_id": 1, "compte_id": 1,
        "libelle": libelle, "debit": debit, "credit": 0, "ts": ts,
    }
    b = {"op": "insert_ecriture", "data": data, "ts": ts}
    if key:
        b["key"] = key
    return b


def _seed_journal_compte(client):
    _sync(
        client,
        [
            {"op": "insert_journal", "data": {"code": "VTE", "libelle": "Ventes"}},
            {"op": "insert_compte", "data": {"numero": "707", "libelle": "Ventes"}},
        ],
    )


def test_hash_chain_and_head(auth_client, tmp_path):
    _seed_journal_compte(auth_client)
    body = _sync(auth_client, [_insert("E1", "2026-12-13T10:00:00+00:00")])
    head = body["result"]["head"]
    assert len(head) == 40

    path = client_db_path(str(tmp_path / "data"), "jui@example.com")
    conn = sqlite3.connect(path)
    rows = conn.execute("SELECT ts, op, ecriture_id, data, hash FROM sync_log ORDER BY id").fetchall()
    conn.close()
    prev = ""
    for ts, op, eid, data, h in rows:
        expected = hashlib.sha1(f"{prev}|{op}|{eid}|{data}|{ts}".encode()).hexdigest()
        assert h == expected
        prev = h
    assert prev == head  # le head = dernier hash de la chaîne


def test_pull_since_hash(auth_client):
    _seed_journal_compte(auth_client)
    _sync(auth_client, [_insert("E1", "2026-12-13T10:00:00+00:00", key="k1")])
    r1 = auth_client.get("/api/sync/pull").get_json()
    head1 = r1["head"]
    assert len(r1["actions"]) >= 1
    _sync(auth_client, [_insert("E2", "2026-12-13T11:00:00+00:00", key="k2")])
    r2 = auth_client.get(f"/api/sync/pull?since={head1}").get_json()
    ops = [a["op"] for a in r2["actions"]]
    assert "insert_ecriture" in ops
    assert all(a["hash"] != head1 for a in r2["actions"])
    # pull depuis le head courant = rien de nouveau
    r3 = auth_client.get(f"/api/sync/pull?since={r2['head']}").get_json()
    assert r3["actions"] == []


def test_merge_lww_update(auth_client):
    _seed_journal_compte(auth_client)
    _sync(auth_client, [_insert("E1", "2026-12-13T10:00:00+00:00", key="k1")])
    eid = _sync(auth_client, [])["data"]["ecritures"][0]["id"]
    upd = lambda lib, ts: {
        "op": "update_ecriture",
        "ts": ts,
        "data": {
            "id": eid, "date": "2026-03-15", "journal_id": 1, "compte_id": 1,
            "libelle": lib, "debit": 10, "credit": 0, "ts": ts,
        },
    }
    # update récent d'abord, puis un update plus ancien -> ignoré (LWW)
    r = _sync(auth_client, [upd("récent", "2026-12-13T12:00:00+00:00")])
    assert r["result"]["applied"] == 1
    r = _sync(auth_client, [upd("ancien", "2026-12-13T09:00:00+00:00")])
    assert r["result"]["applied"] == 0
    assert r["result"]["skipped"] == 1
    e = r["data"]["ecritures"][0]
    assert e["libelle"] == "récent"


def test_merge_double_delete_noop_and_double_add_twice(auth_client):
    _seed_journal_compte(auth_client)
    _sync(auth_client, [_insert("E1", "2026-12-13T10:00:00+00:00", key="k1")])
    eid = auth_client.get("/api/db").get_json()["data"]["ecritures"][0]["id"]
    r = _sync(auth_client, [
        {"op": "delete_ecriture", "ts": "2026-12-13T11:00:00+00:00", "data": {"id": eid}},
        {"op": "delete_ecriture", "ts": "2026-12-13T11:01:00+00:00", "data": {"id": eid}},
    ])
    assert r["result"]["applied"] == 1
    assert r["result"]["skipped"] == 1  # double suppression : no-op
    assert r["data"]["ecritures"] == []

    # double ajout (deux blocs sans clé, mêmes données) : inséré deux fois
    r = _sync(auth_client, [
        _insert("E2", "2026-12-13T12:00:00+00:00"),
        _insert("E2", "2026-12-13T12:00:00+00:00"),
    ])
    assert r["result"]["applied"] == 2
    assert len(r["data"]["ecritures"]) == 2


def test_pull_actions_function(auth_client, tmp_path):
    _seed_journal_compte(auth_client)
    _sync(auth_client, [_insert("E1", "2026-12-13T10:00:00+00:00", key="k1")])
    path = client_db_path(str(tmp_path / "data"), "jui@example.com")
    res = pull_actions(path, "")
    assert res["head"]
    assert len(res["actions"]) >= 1
    res2 = pull_actions(path, res["head"])
    assert res2["actions"] == []
