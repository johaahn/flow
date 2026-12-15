"""EF-18 / EF-28 : protocole de synchro chiffré + notification SSE.

Le serveur stocke des blobs chiffrés + hash (métadonnée en clair) ; le flux
/api/sync/events n'émet que les hash. Restauration à l'aveugle via /api/restore.
"""


def _push(client, blob, head):
    r = client.post("/api/sync", json={"blob": blob, "head": head, "schema_version": 1})
    assert r.status_code == 200
    return r.get_json()["hash"]


def test_pull_renvoie_blob_hash_head(auth_client):
    _push(auth_client, "BLOB1", "h1")
    body = auth_client.get("/api/sync/pull").get_json()
    assert body["blob"] == "BLOB1"
    assert body["hash"]
    assert body["head"] == "h1"


def test_historique_et_restore_a_l_aveugle(auth_client):
    _push(auth_client, "BLOB1", "h1")
    _push(auth_client, "BLOB2", "h2")
    hist = auth_client.get("/api/history").get_json()["history"]
    assert len(hist) == 1
    r = auth_client.post(f"/api/restore/{hist[0]['id']}")
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert auth_client.get("/api/sync/pull").get_json()["blob"] == "BLOB1"


def test_sse_notifie_le_nouveau_hash(auth_client):
    _push(auth_client, "BLOB1", "h1")
    r = auth_client.get("/api/sync/events?since=", buffered=False)
    assert r.status_code == 200
    assert r.mimetype == "text/event-stream"
    stream = iter(r.response)
    first = next(stream)
    assert b"connected" in first
    h2 = _push(auth_client, "BLOB2", "h2")
    event = next(stream)
    assert b"commit" in event
    assert h2.encode() in event


def test_sse_sans_auth_401(client):
    assert client.get("/api/sync/events").status_code == 401
