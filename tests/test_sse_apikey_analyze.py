"""EF-26 (api_key), EF-27 (script analyze), EF-28 (SSE events)."""

import io
import json
import os
import subprocess
import sys
import threading
import time

from app.db_manager import SCHEMA_VERSION

KEY_OK = "flow-test-key-123"


def _write_api_keys(app, keys=None):
    keys = keys or {KEY_OK: {"label": "poste test", "features": ["sync", "ecritures"]}}
    with open(os.path.join(app.config["DATA_DIR"], "api_keys.json"), "w", encoding="utf-8") as f:
        json.dump({"keys": keys}, f)


def test_api_key_invalide_401(client, app):
    _write_api_keys(app)
    res = client.get("/api/db", headers={"X-Flow-Api-Key": "mauvaise-cle"})
    assert res.status_code == 401


def test_api_key_valide_identifie(client, app):
    _write_api_keys(app)
    res = client.get("/api/db", headers={"X-Flow-Api-Key": KEY_OK})
    assert res.status_code == 200 and res.get_json()["ok"]


def test_api_key_sans_feature_403(client, app):
    _write_api_keys(app)  # features = sync/ecritures, pas "admin"
    res = client.get("/api/admin/encryption", headers={"X-Flow-Api-Key": KEY_OK})
    assert res.status_code == 403


def test_sse_sans_auth_401(client):
    res = client.get("/api/sync/events")
    assert res.status_code == 401


def test_sse_recoit_head_apres_commit(auth_client, app):
    res = auth_client.get("/api/sync/events?since=", buffered=False)
    assert res.status_code == 200
    assert res.mimetype == "text/event-stream"

    received = []

    def consume():
        try:
            for line in res.response:
                text = line.decode("utf-8") if isinstance(line, bytes) else line
                if "data:" in text:
                    received.append(text)
                    return
        except Exception as exc:  # noqa: BLE001
            received.append(f"ERR {type(exc).__name__}: {exc}")

    t = threading.Thread(target=consume, daemon=True)
    t.start()
    time.sleep(0.2)
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"id": 1, "code": "SSE", "libelle": "test"},
                 "key": "sse1", "ts": "2026-12-13T10:00:00+00:00"}
            ],
        },
    )
    t.join(timeout=5)
    assert received, "aucun événement SSE reçu après le commit"
    assert '"head"' in received[0]
    res.close()


def test_analyze_sans_cle_exit_non_nul(tmp_path):
    env = {k: v for k, v in os.environ.items() if k != "FLOW_ANALYZE_KEY"}
    r = subprocess.run(
        [sys.executable, "tools/analyze.py", "--data-dir", str(tmp_path)],
        capture_output=True, env=env, cwd=os.path.join(os.path.dirname(__file__), ".."),
    )
    assert r.returncode != 0
    assert "FLOW_ANALYZE_KEY" in r.stderr.decode()


def test_analyze_avec_cle_rapport(tmp_path, monkeypatch):
    from app.db_manager import apply_change_blocks, init_client_db

    db = tmp_path / "client_demo.db"
    init_client_db(str(db))
    apply_change_blocks(str(db), [
        {"op": "insert_journal", "data": {"id": 1, "code": "ACH", "libelle": "Achats"}, "key": "j", "ts": "2026-01-01T00:00:00+00:00"},
        {"op": "insert_compte", "data": {"id": 1, "numero": "607", "libelle": "Achats"}, "key": "c", "ts": "2026-01-01T00:00:01+00:00"},
        {"op": "insert_ecriture", "data": {"id": 1, "date": "2026-03-15", "journal_id": 1, "compte_id": 1, "libelle": "F1", "debit": 100, "credit": 0}, "key": "w", "ts": "2026-01-01T00:00:02+00:00"},
    ])
    monkeypatch.setenv("FLOW_ANALYZE_KEY", "x" * 44)
    import tools.analyze as analyze

    buf = io.StringIO()
    old = sys.stdout
    sys.stdout = buf
    try:
        rc = analyze.main(["--data-dir", str(tmp_path), "--json"])
    finally:
        sys.stdout = old
    assert rc == 0
    report = json.loads(buf.getvalue())
    assert report["nb_bases"] == 1
    assert report["total_ecritures"] == 1
    assert report["bases"][0]["nb_comptes"] == 1
