"""Tests du modèle zéro connaissance : le serveur ne stocke que des blobs
chiffrés et n'a jamais accès aux données comptables en clair."""

import json
import os
import sqlite3

import pytest

from app import create_app, vault


@pytest.fixture()
def client(tmp_path):
    app = create_app(str(tmp_path / "data"))
    app.config["TESTING"] = True
    c = app.test_client()
    c.post("/register", json={"username": "a@b.co", "password": "password123"})
    return c


def test_login_renvoie_le_sel_pour_derivation_cote_client(client):
    r = client.post("/login", json={"username": "a@b.co", "password": "password123"})
    body = r.get_json()
    assert body["ok"] is True
    assert body["salt"] and len(body["salt"]) >= 16


def test_sync_stocke_un_blob_chiffre_illisible(client, tmp_path):
    secret = {"ecritures": [{"libelle": "ACHAT FOURNITURES SECRET", "debit": 1234.56}]}
    fake_blob = "AESGCM-BLOB-ILLISIBLE-🔒"
    r = client.post("/api/sync", json={"blob": fake_blob, "head": "h1", "schema_version": 1})
    assert r.status_code == 200 and r.get_json()["ok"] is True

    # EF-48 : un fichier par client du cabinet — ici le client par défaut
    vault_file = tmp_path / "data" / "cabinets" / "1" / "clients" / "default" / "vault.json"
    assert vault_file.exists()
    stored = json.loads(vault_file.read_text(encoding="utf-8"))["blob"]
    assert stored == fake_blob
    assert "ACHAT FOURNITURES" not in stored
    assert secret["ecritures"][0]["libelle"] not in stored


def test_get_db_renvoie_le_blob_chiffre(client):
    client.post("/api/sync", json={"blob": "BLOB-🔒", "head": "h1", "schema_version": 1})
    r = client.get("/api/db")
    body = r.get_json()
    assert body["ok"] is True
    assert body["blob"] == "BLOB-🔒"
    assert "hash" in body


def test_pull_renvoie_blob_et_hash(client):
    client.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1})
    r = client.get("/api/sync/pull")
    body = r.get_json()
    assert body["blob"] == "BLOB1"
    assert body["hash"]


def test_historique_chiffre_et_restore_a_l_aveugle(client):
    client.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1})
    client.post("/api/sync", json={"blob": "BLOB2", "head": "h2", "schema_version": 1})
    hist = client.get("/api/history").get_json()["history"]
    assert len(hist) == 1
    assert hist[0]["hash"]  # métadonnée en clair : le hash, jamais le contenu
    r = client.post(f"/api/restore/{hist[0]['id']}")
    assert r.get_json()["ok"] is True
    assert client.get("/api/db").get_json()["blob"] == "BLOB1"


def test_restore_est_par_client_et_propage_par_pull(client):
    """Restaurer un snapshot d'un client ne touche pas les autres clients, et le
    blob restauré est renvoyé par /api/sync/pull (propagation vers les postes
    et, via le relais multi-serveurs, vers les autres serveurs)."""
    client.post("/api/sync", json={"blob": "BLOB-A1", "head": "h1", "schema_version": 1, "client": "clientA"})
    client.post("/api/sync", json={"blob": "BLOB-A2", "head": "h2", "schema_version": 1, "client": "clientA"})
    client.post("/api/sync", json={"blob": "BLOB-B1", "head": "h3", "schema_version": 1, "client": "clientB"})
    hist = client.get("/api/history?client=clientA").get_json()["history"]
    assert len(hist) == 1
    r = client.post(f"/api/restore/{hist[0]['id']}?client=clientA")
    assert r.get_json()["ok"] is True
    # le pull du client restauré renvoie le blob restauré -> propagation
    assert client.get("/api/sync/pull?client=clientA").get_json()["blob"] == "BLOB-A1"
    # l'autre client est intact
    assert client.get("/api/sync/pull?client=clientB").get_json()["blob"] == "BLOB-B1"


def test_restore_reservee_expert_comptable(client, tmp_path):
    """Rollback du serveur (restore d'un snapshot) : réservé au rôle expert-comptable
    (l'administrateur l'est aussi). Un comptable du même cabinet reçoit 403."""
    from app.auth import register_user, update_user, get_user_cabinet
    data_dir = str(tmp_path / "data")
    cabinet_id = get_user_cabinet(data_dir, "a@b.co")["id"]
    register_user(data_dir, "compta@b.co", "password123", role="comptable", cabinet_id=cabinet_id)
    client.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1})
    client.post("/api/sync", json={"blob": "BLOB2", "head": "h2", "schema_version": 1})
    hist = client.get("/api/history").get_json()["history"]
    rid = hist[0]["id"]
    # connexion en comptable -> 403
    c2 = client.application.test_client()
    c2.post("/login", json={"username": "compta@b.co", "password": "password123"})
    r = c2.post(f"/api/restore/{rid}")
    assert r.status_code == 403
    assert "expert-comptable" in r.get_json()["error"]
    # promu expert-comptable -> autorisé
    update_user(data_dir, "compta@b.co", role="expert-comptable")
    c3 = client.application.test_client()
    c3.post("/login", json={"username": "compta@b.co", "password": "password123"})
    r = c3.post(f"/api/restore/{rid}")
    assert r.status_code == 200 and r.get_json()["ok"] is True


def test_conflit_detecte_par_hash(client):
    client.post("/api/sync", json={"blob": "BLOB1", "head": "h1", "schema_version": 1})
    r = client.post("/api/sync", json={
        "blob": "BLOB2", "head": "h2", "schema_version": 1,
        "expected_hash": "mauvais-hash",
    })
    assert r.status_code == 409
    assert r.get_json()["conflict"] is True


def test_routes_traitements_supprimees_du_serveur(client):
    """Le serveur ne doit plus exposer aucune route lisant la compta en clair."""
    for route in ("/api/traitement/is", "/api/traitement/tva", "/api/traitement/grand-livre",
                  "/api/fec/import", "/api/exercices", "/api/models", "/api/db/download",
                  "/api/banque/lignes", "/api/liasses/2065"):
        r = client.get(route)
        assert r.status_code == 404, f"{route} devrait ne plus exister"


def test_proxys_zero_retention_existent(client):
    """Les proxys aveugles (OCR/LLM, Teledec) restent côté serveur."""
    assert client.get("/api/cerfa/types-societe").status_code == 200
    r = client.get("/api/cerfa/transmissions")
    assert r.status_code == 200 and r.get_json()["ok"] is True
    # teledec non configuré -> 502 attendu, mais la route existe
    r = client.post("/api/cerfa/is/transmettre", json={"xml": "<x/>"})
    assert r.status_code == 502


def test_vault_jamais_de_contenu_en_clair(client, tmp_path):
    """Aucun fichier du serveur ne contient de données comptables en clair."""
    client.post("/api/sync", json={"blob": "BLOB-SECRET-🔒", "head": "h", "schema_version": 1})
    data_dir = tmp_path / "data"
    checked = 0
    for root, _dirs, files in os.walk(data_dir):
        for name in files:
            path = os.path.join(root, name)
            if name.endswith(".db"):
                conn = sqlite3.connect(path)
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
                                assert "BLOB-SECRET" not in s
                                checked += 1
                conn.close()
            elif name.endswith(".json"):
                content = open(path, encoding="utf-8").read()
                assert "BLOB-SECRET" not in content or json.loads(content).get("blob") == "BLOB-SECRET-🔒"
                checked += 1
    assert checked > 0
