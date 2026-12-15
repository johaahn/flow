"""EF-18 / EF-28 : protocole de synchro chiffré (vault par client) + SSE.

Le flux /api/sync/events n'émet que les hash. Restauration à l'aveugle.
Auth : paire X-Flow-Api-Key (token_client) + X-Flow-Cabinet-Token (token_cabinet).
"""


def _push(c, H, blob, head):
    r = c.post("/api/sync", json={"blob": blob, "head": head, "schema_version": 1}, headers=H)
    assert r.status_code == 200
    return r.get_json()["hash"]


def test_pull_renvoie_blob_hash_head(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    _push(c, H, "BLOB1", "h1")
    body = c.get("/api/sync/pull", headers=H).get_json()
    assert body["blob"] == "BLOB1"
    assert body["hash"]
    assert body["head"] == "h1"


def test_historique_et_restore_a_l_aveugle(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    _push(c, H, "BLOB1", "h1")
    _push(c, H, "BLOB2", "h2")
    hist = c.get("/api/history", headers=H).get_json()["history"]
    assert len(hist) == 1
    r = c.post(f"/api/restore/{hist[0]['id']}", headers=H)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert c.get("/api/sync/pull", headers=H).get_json()["blob"] == "BLOB1"


def test_sse_notifie_le_nouveau_hash(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    _push(c, H, "BLOB1", "h1")
    r = c.get("/api/sync/events?since=", headers=H, buffered=False)
    assert r.status_code == 200
    assert r.mimetype == "text/event-stream"
    stream = iter(r.response)
    first = next(stream)
    assert b"connected" in first
    h2 = _push(c, H, "BLOB2", "h2")
    event = next(stream)
    assert b"commit" in event
    assert h2.encode() in event


def test_sse_sans_auth_401(client):
    assert client.get("/api/sync/events").status_code == 401
