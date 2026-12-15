"""Tests du modèle zéro connaissance : le serveur ne stocke que des blobs
chiffrés (vault.db, calé sur un client) et n'a jamais accès aux données comptables
en clair. L'accès aux données exige la paire token_client + token_cabinet.
"""

import json
import os
import sqlite3

import pytest

from app import create_app


@pytest.fixture()
def ctx(tmp_path):
    app = create_app(str(tmp_path / "data"))
    app.config["TESTING"] = True
    c = app.test_client()
    r = c.post("/register", json={"username": "a@b.co", "password": "password123"})
    H = {"X-Flow-User-Token": r.get_json()["token"]}
    cab = c.post("/api/cabinets", json={"nom": "Cabinet ZK"}, headers=H).get_json()
    cl = c.post(
        f"/api/cabinets/{cab['cabinet_id']}/clients",
        json={"societe": "ZK SARL", "siren": "123456789"}, headers=H,
    ).get_json()
    headers = {"X-Flow-Api-Key": cl["token_client"], "X-Flow-Cabinet-Token": cab["token_cabinet"]}
    return c, headers, str(tmp_path / "data")


def test_login_renvoie_le_sel_pour_derivation_cote_client(ctx):
    c, _h, _d = ctx
    r = c.post("/login", json={"username": "a@b.co", "password": "password123"})
    body = r.get_json()
    assert body["ok"] is True
    assert body["salt"] and len(body["salt"]) >= 16


def test_sync_sans_tokens_401(ctx):
    c, headers, _d = ctx
    r = c.post("/api/sync", json={"blob": "BLOB", "schema_version": 1})
    assert r.status_code == 401
    # token_client seul ne suffit pas (il faut aussi le token_cabinet)
    r = c.post("/api/sync", json={"blob": "BLOB", "schema_version": 1},
               headers={"X-Flow-Api-Key": headers["X-Flow-Api-Key"]})
    assert r.status_code == 401


def test_mauvais_token_cabinet_401(ctx):
    c, headers, _d = ctx
    bad = dict(headers)
    bad["X-Flow-Cabinet-Token"] = "faux"
    r = c.get("/api/db", headers=bad)
    assert r.status_code == 401


def test_sync_stocke_un_blob_chiffre_illisible(ctx):
    c, headers, data_dir = ctx
    secret = {"ecritures": [{"libelle": "ACHAT FOURNITURES SECRET", "debit": 1234.56}]}
    fake_blob = "AESGCM-BLOB-ILLISIBLE-🔒"
    r = c.post("/api/sync", json={"blob": fake_blob, "head": "h1", "schema_version": 1}, headers=headers)
    assert r.status_code == 200 and r.get_json()["ok"] is True

    # la base vault ne contient que le blob chiffré + son hash, jamais le contenu
    conn = sqlite3.connect(os.path.join(data_dir, "vault.db"))
    row = conn.execute("SELECT blob FROM vault").fetchone()
    conn.close()
    assert row[0] == fake_blob
    assert "ACHAT FOURNITURES" not in row[0]
    assert secret["ecritures"][0]["libelle"] not in json.dumps(row[0])


def test_get_db_renvoie_le_blob_chiffre(ctx):
    c, headers, _d = ctx
    c.post("/api/sync", json={"blob": "BLOB-🔒", "head": "h1", "schema_version": 1}, headers=headers)
    body = c.get("/api/db", headers=headers).get_json()
    assert body["ok"] is True
    assert body["blob"] == "BLOB-🔒"
    assert "hash" in body


def test_pull_renvoie_blob_et_hash(ctx):
    c, headers, _d = ctx
    c.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1}, headers=headers)
    body = c.get("/api/sync/pull", headers=headers).get_json()
    assert body["blob"] == "BLOB1"
    assert body["hash"]


def test_historique_chiffre_et_restore_a_l_aveugle(ctx):
    c, headers, _d = ctx
    c.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1}, headers=headers)
    c.post("/api/sync", json={"blob": "BLOB2", "head": "h2", "schema_version": 1}, headers=headers)
    hist = c.get("/api/history", headers=headers).get_json()["history"]
    assert len(hist) == 1
    assert hist[0]["hash"]  # métadonnée en clair : le hash, jamais le contenu
    r = c.post(f"/api/restore/{hist[0]['id']}", headers=headers)
    assert r.get_json()["ok"] is True
    assert c.get("/api/db", headers=headers).get_json()["blob"] == "BLOB1"


def test_conflit_detecte_par_hash(ctx):
    c, headers, _d = ctx
    c.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1}, headers=headers)
    r = c.post("/api/sync", json={
        "blob": "BLOB2", "head": "h2", "schema_version": 1,
        "expected_hash": "mauvais-hash",
    }, headers=headers)
    assert r.status_code == 409
    assert r.get_json()["conflict"] is True


def test_routes_traitements_supprimees_du_serveur(ctx):
    """Le serveur ne doit plus exposer aucune route lisant la compta en clair."""
    c, headers, _d = ctx
    for route in ("/api/traitement/is", "/api/traitement/tva", "/api/traitement/grand-livre",
                  "/api/fec/import", "/api/exercices", "/api/models", "/api/db/download",
                  "/api/banque/lignes", "/api/liasses/2065"):
        r = c.get(route, headers=headers)
        assert r.status_code == 404, f"{route} devrait ne plus exister"


def test_proxys_zero_retention_existent(ctx):
    """Les proxys aveugles (OCR/LLM, Teledec) restent côté serveur (auth par paire de tokens)."""
    c, headers, _d = ctx
    assert c.get("/api/cerfa/types-societe").status_code == 200
    r = c.get("/api/cerfa/transmissions", headers=headers)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    # teledec non configuré -> 502 attendu, mais la route existe
    r = c.post("/api/cerfa/is/transmettre", json={"xml": "<x/>"}, headers=headers)
    assert r.status_code == 502


def test_vault_jamais_de_contenu_en_clair(ctx):
    """Aucune table du serveur ne contient de données comptables en clair."""
    c, headers, data_dir = ctx
    c.post("/api/sync", json={"blob": "BLOB-SECRET-🔒", "head": "h", "schema_version": 1}, headers=headers)
    for db_file in os.listdir(data_dir):
        if not db_file.endswith(".db"):
            continue
        conn = sqlite3.connect(os.path.join(data_dir, db_file))
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]
        for t in tables:
            try:
                rows = conn.execute(f"SELECT * FROM {t}").fetchall()
            except sqlite3.Error:
                continue
            for row in rows:
                for val in row:
                    if isinstance(val, (str, bytes)):
                        s = val.decode("utf-8", "ignore") if isinstance(val, bytes) else val
                        assert "BLOB-SECRET" not in s or t == "vault"
        conn.close()
