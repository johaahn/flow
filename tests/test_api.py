from app.db_manager import SCHEMA_VERSION

def test_db_requires_auth(client):
    res = client.get("/api/db")
    assert res.status_code == 401


def test_sync_insert_and_dump(auth_client):
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "VTE", "libelle": "Ventes"}},
                {"op": "insert_compte", "data": {"numero": "707", "libelle": "Ventes"}},
            ],
            "label": "seed",
        },
    )
    res = auth_client.get("/api/db")
    data = res.get_json()["data"]
    assert any(j["code"] == "VTE" for j in data["journaux"])
    assert any(c["numero"] == "707" for c in data["comptes"])

    res = auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {
                    "op": "insert_ecriture",
                    "data": {
                        "date": "2025-01-15",
                        "journal_id": 1,
                        "compte_id": 1,
                        "libelle": "Vente janvier",
                        "debit": 0,
                        "credit": 1200.0,
                    },
                }
            ],
            "label": "ecriture 1",
        },
    )
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["applied"] == 1
    assert len(body["data"]["ecritures"]) == 1
    assert body["data"]["ecritures"][0]["libelle"] == "Vente janvier"


def test_history_and_restore(auth_client):
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {
                    "op": "insert_ecriture",
                    "data": {
                        "date": "2025-01-15",
                        "journal_id": 1,
                        "compte_id": 1,
                        "libelle": "E1",
                        "debit": 100,
                        "credit": 0,
                    },
                }
            ],
            "label": "premiere ecriture",
        },
    )
    res = auth_client.get("/api/history")
    history = res.get_json()["history"]
    assert len(history) >= 1

    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {
                    "op": "insert_ecriture",
                    "data": {
                        "date": "2025-02-01",
                        "journal_id": 1,
                        "compte_id": 1,
                        "libelle": "E2",
                        "debit": 200,
                        "credit": 0,
                    },
                }
            ],
            "label": "deuxieme ecriture",
        },
    )
    res = auth_client.get("/api/db")
    assert len(res.get_json()["data"]["ecritures"]) == 2

    res = auth_client.get("/api/history")
    history = res.get_json()["history"]
    # Le snapshot archivé avant la 2e synchro contient la 1re écriture.
    snapshot_with_one = next(h for h in history if h["label"] == "deuxieme ecriture")

    res = auth_client.post(f"/api/restore/{snapshot_with_one['id']}")
    assert res.get_json()["ok"]
    assert len(res.get_json()["data"]["ecritures"]) == 1


def test_restore_unknown_id(auth_client):
    res = auth_client.post("/api/restore/99999")
    assert res.status_code == 404


def test_sync_empty_blocks(auth_client):
    res = auth_client.post("/api/sync", json={"schema_version": SCHEMA_VERSION, "blocks": []})
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["applied"] == 0


def test_sync_bad_payload(auth_client):
    res = auth_client.post("/api/sync", json={"schema_version": SCHEMA_VERSION, "blocks": "not-a-list"})
    assert res.status_code == 400


def test_isolated_dbs_per_user(client):
    client.post(
        "/register", json={"username": "a@example.com", "password": "password1"}
    )
    client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "AAA", "libelle": "A"}}
            ]
        },
    )
    client.post("/logout")
    client.post(
        "/register", json={"username": "b@example.com", "password": "password1"}
    )
    res = client.get("/api/db")
    assert all(j["code"] != "AAA" for j in res.get_json()["data"]["journaux"])
