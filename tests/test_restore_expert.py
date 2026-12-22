"""Vérifications de restauration byte-identique et d'accès expert-comptable.

- restore : après restauration d'un snapshot, le blob ET le hash renvoyés
  sont strictement identiques à ceux d'avant la modification (intégrité).
- expert-comptable : un expert du même cabinet peut tirer le blob chiffré du
  client, lister les clients, transmettre en EDI et restaurer (rollback) ;
  un rôle client/salarié reçoit 403 sur ces mêmes routes.
"""

import hashlib

from app.auth import get_user_cabinet, register_user


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _login(client, username, password):
    r = client.post("/login", json={"username": username, "password": password})
    assert r.status_code == 200 and r.get_json()["ok"]


def _setup(client):
    """Admin + client dossier + deux snapshots. Retourne l'id du client."""
    client.post("/register", json={"username": "admin@cabinet.fr", "password": "password123"})
    r = client.post("/api/clients", json={"societe": "Societe A", "siren": "123456789"})
    cid = r.get_json()["id"]
    return cid


# --- Restauration byte-identique ---


def test_restore_renvoie_blob_et_hash_identiques(client):
    cid = _setup(client)
    blob_v1 = "BLOB-V1-🔒-contenu-chiffré"
    blob_v2 = "BLOB-V2-🔒-autre-contenu"
    client.post("/api/sync", json={"blob": blob_v1, "head": "h1", "schema_version": 1, "client": cid})
    client.post("/api/sync", json={"blob": blob_v2, "head": "h2", "schema_version": 1, "client": cid})
    hash_v1 = _sha256(blob_v1)

    hist = client.get(f"/api/history?client={cid}").get_json()["history"]
    assert len(hist) == 1
    assert hist[0]["hash"] == hash_v1  # le hash archivé est celui du blob V1

    r = client.post(f"/api/restore/{hist[0]['id']}?client={cid}")
    assert r.get_json()["ok"] is True
    assert r.get_json()["hash"] == hash_v1

    db = client.get(f"/api/db?client={cid}").get_json()
    assert db["blob"] == blob_v1
    assert db["hash"] == hash_v1  # hash identique avant/après restauration

    pull = client.get(f"/api/sync/pull?client={cid}").get_json()
    assert pull["blob"] == blob_v1 and pull["hash"] == hash_v1


def test_restore_conserve_le_snapshot_courant_dans_lhistorique(client):
    """Restaurer archive à son tour l'état courant : aucune perte de snapshot."""
    cid = _setup(client)
    client.post("/api/sync", json={"blob": "V1", "head": "h1", "schema_version": 1, "client": cid})
    client.post("/api/sync", json={"blob": "V2", "head": "h2", "schema_version": 1, "client": cid})
    client.post("/api/sync", json={"blob": "V3", "head": "h3", "schema_version": 1, "client": cid})
    hist = client.get(f"/api/history?client={cid}").get_json()["history"]
    assert len(hist) == 2  # V1 et V2 archivés
    client.post(f"/api/restore/{hist[0]['id']}?client={cid}")  # restaure V2
    hist = client.get(f"/api/history?client={cid}").get_json()["history"]
    assert len(hist) == 3  # V3 archivé à son tour
    assert client.get(f"/api/sync/pull?client={cid}").get_json()["blob"] == "V2"


# --- Accès expert-comptable aux données d'un client de son cabinet ---


def test_expert_comptable_accede_aux_donnees_client_du_cabinet(client, tmp_path):
    cid = _setup(client)
    blob = "BLOB-CLIENT-🔒"
    client.post("/api/sync", json={"blob": blob, "head": "h", "schema_version": 1, "client": cid})

    data_dir = str(tmp_path / "data")
    cabinet_id = get_user_cabinet(data_dir, "admin@cabinet.fr")["id"]
    ok, err = register_user(data_dir, "expert@cabinet.fr", "password123",
                            role="expert-comptable", cabinet_id=cabinet_id)
    assert ok, err

    client.get("/logout")
    _login(client, "expert@cabinet.fr", "password123")

    # l'expert voit la liste des clients du cabinet
    r = client.get("/api/clients")
    assert r.status_code == 200
    assert [c["id"] for c in r.get_json()["clients"]] == [cid]

    # l'expert tire le blob chiffré du client (identique à celui poussé)
    r = client.get(f"/api/sync/pull?client={cid}")
    assert r.status_code == 200 and r.get_json()["blob"] == blob

    # l'expert accède aux routes EDI / transmissions
    r = client.get("/api/cerfa/transmissions")
    assert r.status_code == 200 and r.get_json()["ok"]

    # l'expert peut restaurer un snapshot (rollback réservé expert/admin)
    client.post("/api/sync", json={"blob": "V2", "head": "h2", "schema_version": 1, "client": cid})
    hist = client.get(f"/api/history?client={cid}").get_json()["history"]
    r = client.post(f"/api/restore/{hist[0]['id']}?client={cid}")
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert client.get(f"/api/sync/pull?client={cid}").get_json()["blob"] == blob


def test_role_client_ne_voit_pas_les_donnees_compta(client, tmp_path):
    """Un compte client du même cabinet a 403 sur les routes compta/EDI."""
    cid = _setup(client)
    data_dir = str(tmp_path / "data")
    cabinet_id = get_user_cabinet(data_dir, "admin@cabinet.fr")["id"]
    ok, err = register_user(data_dir, "client@cabinet.fr", "password123",
                            role="client", cabinet_id=cabinet_id, client_id=cid)
    assert ok, err
    client.get("/logout")
    _login(client, "client@cabinet.fr", "password123")
    # propre dossier : le blob est accessible (c'est SON dossier)
    r = client.get(f"/api/sync/pull?client={cid}")
    assert r.status_code == 200
    # mais pas les routes compta/EDI/admin
    for method, path in (
        ("get", "/api/clients"),
        ("get", "/api/cerfa/transmissions"),
        ("post", f"/api/restore/1?client={cid}"),
    ):
        r = client.open(path, method=method)
        assert r.status_code == 403, (method, path, r.status_code)
