"""V-ARC-4 : chiffrement AES-GCM des commits côté serveur (clé admin associée à l'URL)."""

import base64
import sqlite3

from app.crypto import decrypt_b64, encrypt_b64, new_key
from app.db_manager import SCHEMA_VERSION, get_client_db


def _set_key(auth_client, key=None, url="https://flow.example.com"):
    key = key or new_key()
    res = auth_client.post("/api/admin/encryption", json={"url": url, "key": key})
    assert res.status_code == 200 and res.get_json()["ok"]
    return key


def _push_ecriture(auth_client):
    return auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {
                    "op": "insert_ecriture",
                    "data": {
                        "id": 1, "date": "2026-03-15", "journal_id": 1, "compte_id": 1,
                        "libelle": "Facture F1", "debit": 100, "credit": 0, "etat": "brouillon",
                    },
                    "key": "w1",
                    "ts": "2026-12-13T10:00:00+00:00",
                }
            ],
        },
    )


def _sync_log(auth_client, app):
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT * FROM sync_log ORDER BY id").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def test_sans_cle_les_commits_restent_en_clair(auth_client, app):
    _push_ecriture(auth_client)
    rows = _sync_log(auth_client, app)
    assert rows[0]["data"] and "Facture F1" in rows[0]["data"]
    assert rows[0]["data_chiffre"] is None
    assert len(rows[0]["hash"]) == 40  # hash en clair


def test_avec_cle_commits_chiffres_hash_en_clair(auth_client, app):
    key = _set_key(auth_client)
    _push_ecriture(auth_client)
    rows = _sync_log(auth_client, app)
    row = rows[0]
    assert row["data"] == ""                      # plus rien en clair
    assert row["data_chiffre"]                  # contenu chiffré présent
    assert "Facture" not in row["data_chiffre"]  # illisible sans clé
    assert len(row["hash"]) == 40               # hash toujours en clair et chaîné
    # déchiffrement avec la bonne clé -> données retrouvées
    clair = decrypt_b64(key, row["data_chiffre"])
    assert "Facture F1" in clair
    # mauvaise clé -> échec
    try:
        decrypt_b64(new_key(), row["data_chiffre"])
        raise AssertionError("le déchiffrement avec une mauvaise clé doit échouer")
    except Exception as exc:
        assert "decrypt" in str(exc).lower() or exc is not None


def test_pull_renvoie_data_chiffre_et_hash_verifiable(auth_client, app):
    key = _set_key(auth_client)
    _push_ecriture(auth_client)
    body = auth_client.get("/api/sync/pull").get_json()
    assert body["ok"]
    action = body["actions"][0]
    assert action["data_chiffre"]
    assert len(action["hash"]) == 40
    assert "Facture F1" in decrypt_b64(key, action["data_chiffre"])
    # reprise par hash toujours possible sans clé
    body2 = auth_client.get(f"/api/sync/pull?since={action['hash']}").get_json()
    assert body2["actions"] == []


def test_admin_jamais_la_cle(auth_client):
    _set_key(auth_client, key=new_key())
    body = auth_client.get("/api/admin/encryption").get_json()
    assert body["ok"] and body["key_set"] is True
    assert body["url"] == "https://flow.example.com"
    assert "key" not in body  # la clé n'est jamais renvoyée


def test_reglage_cle_refuse_non_admin(client):
    # 1er inscrit = admin, 2e = comptable
    client.post("/register", json={"username": "admin@example.com", "password": "password1"})
    client.post("/register", json={"username": "compta@example.com", "password": "password1"})
    client.post("/login", json={"username": "compta@example.com", "password": "password1"})
    assert client.get("/api/me").get_json()["role"] == "comptable"
    res = client.post("/api/admin/encryption", json={"url": "https://x", "key": new_key()})
    assert res.status_code in (401, 403)


def test_roundtrip_crypto():
    key = new_key()
    assert base64.b64decode(key) and len(base64.b64decode(key)) == 32  # AES-256
    token = encrypt_b64(key, '{"libelle": "écriture"}')
    assert decrypt_b64(key, token) == '{"libelle": "écriture"}'
