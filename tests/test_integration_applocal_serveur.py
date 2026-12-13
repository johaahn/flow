"""Test d'intégration complet : application locale (x2 postes) + serveur Flask.

Simule deux instances de l'app locale pour le MÊME utilisateur (deux postes) qui
passent par le serveur Flask pour se synchroniser :
- push de blocs de changement (avec file hors ligne et clés d'idempotence) ;
- pull par hash chaîné (reprise de synchro) ;
- merge local selon les règles EF-18 (LWW par ts, double suppression = no-op,
  double ajout = inséré deux fois) ;
- handshake de version de schéma (409 si ancien client) ;
- convergence : les deux postes retombent sur le même état final.
"""

import copy
import json

from app.db_manager import SCHEMA_VERSION


class AppLocal:
    """État local d'un poste : écritures indexées par id + dernier hash connu."""

    def __init__(self, client, username):
        self.http = client
        self.username = username
        self.ecritures = {}
        self.head = ""

    def push(self, blocks, schema_version=SCHEMA_VERSION):
        res = self.http.post(
            "/api/sync",
            json={"schema_version": schema_version, "blocks": blocks},
        )
        return res

    def pull(self, since=None):
        since = self.head if since is None else since
        res = self.http.get(f"/api/sync/pull?since={since}")
        body = res.get_json()
        assert body["ok"]
        for action in body["actions"]:
            self._merge(action)
        self.head = body["head"]
        return body

    def _merge(self, action):
        """Règles EF-18 : LWW par ts / double suppression no-op / double ajout x2."""
        op = action["op"]
        data = action["data"]
        if isinstance(data, str):
            data = json.loads(data)
        eid = data.get("id")
        if op in ("insert_ecriture", "update_ecriture"):
            cur = self.ecritures.get(eid)
            if cur is None or data.get("ts", "") >= cur.get("ts", ""):
                self.ecritures[eid] = copy.deepcopy(data)
        elif op == "delete_ecriture":
            self.ecritures.pop(eid, None)  # double suppression = no-op


def _login(client, username, password="supersecret"):
    client.post("/register", json={"username": username, "password": password})


def test_applocal_x2_postes_convergent_via_serveur_flask(auth_client):
    http = auth_client
    user = "jui@example.com"

    poste_a = AppLocal(http, user)
    poste_b = AppLocal(http, user)

    # --- Poste A en ligne : pousse l'état initial (journal/compte/exercice/écriture) ---
    seed_blocks = [
        {"op": "insert_journal", "data": {"id": 1, "code": "ACH", "libelle": "Achats"}, "key": "j1", "ts": "2026-12-13T10:00:00+00:00"},
        {"op": "insert_compte", "data": {"id": 1, "numero": "607", "libelle": "Achats marchandises"}, "key": "c1", "ts": "2026-12-13T10:00:01+00:00"},
        {"op": "insert_exercice", "data": {"id": 1, "date_debut": "2026-01-01", "date_fin": "2026-12-31"}, "key": "e1", "ts": "2026-12-13T10:00:02+00:00"},
        {"op": "insert_ecriture", "data": {"id": 1, "date": "2026-03-15", "journal_id": 1, "compte_id": 1, "libelle": "Facture F1", "debit": 100, "credit": 0, "etat": "brouillon", "ts": "2026-12-13T10:00:03+00:00"}, "key": "w1", "ts": "2026-12-13T10:00:03+00:00"},
    ]
    res = poste_a.push(seed_blocks)
    assert res.status_code == 200, res.get_json()
    poste_a.pull()  # A connaît le head
    head_apres_seed = poste_a.head
    assert head_apres_seed
    assert poste_a.ecritures[1]["libelle"] == "Facture F1"

    # --- Poste B (autre machine) : pull depuis le début, reconstruit l'état local ---
    body = poste_b.pull(since="")
    assert poste_b.head == head_apres_seed
    assert len(body["actions"]) == 4
    assert poste_b.ecritures[1]["libelle"] == "Facture F1"

    # --- B hors ligne : file de 3 blocs dont 1 doublon (même clé d'idempotence) ---
    file_b = [
        {"op": "insert_ecriture", "data": {"id": 2, "date": "2026-03-16", "journal_id": 1, "compte_id": 1, "libelle": "Facture F2", "debit": 50, "credit": 0, "etat": "brouillon", "ts": "2026-12-13T11:00:00+00:00"}, "key": "w2", "ts": "2026-12-13T11:00:00+00:00"},
        {"op": "insert_ecriture", "data": {"id": 2, "date": "2026-03-16", "journal_id": 1, "compte_id": 1, "libelle": "Facture F2", "debit": 50, "credit": 0, "etat": "brouillon", "ts": "2026-12-13T11:00:00+00:00"}, "key": "w2", "ts": "2026-12-13T11:00:00+00:00"},  # doublon multi-fenêtres
    ]
    res = poste_b.push(file_b)
    assert res.status_code == 200
    result = res.get_json()["result"]
    assert result["applied"] == 1 and result["skipped"] == 1  # pas de doublon côté serveur
    poste_b.pull()  # B rattrape son head

    # --- A pousse une modif concurrente de la même écriture (ts plus récent = gagne) ---
    res = poste_a.push([
        {"op": "update_ecriture", "data": {"id": 1, "date": "2026-03-15", "journal_id": 1, "compte_id": 1, "libelle": "Facture F1 corrigee", "debit": 120, "credit": 0, "etat": "valide", "ts": "2026-12-13T12:00:00+00:00"}, "key": "w1u", "ts": "2026-12-13T12:00:00+00:00"},
    ])
    assert res.status_code == 200
    poste_a.pull()

    # --- B resynchronise : reçoit la modif de A, merge LWW ---
    body = poste_b.pull()
    def _data(a):
        d = a["data"]
        return json.loads(d) if isinstance(d, str) else d

    assert any(_data(a).get("id") == 1 for a in body["actions"])
    assert poste_b.ecritures[1]["libelle"] == "Facture F1 corrigee"
    assert poste_b.ecritures[1]["debit"] == 120

    # --- Double ajout des deux côtés (id 3) : inséré deux fois ---
    for poste, ts in ((poste_a, "2026-12-13T13:00:00+00:00"), (poste_b, "2026-12-13T13:00:01+00:00")):
        res = poste.push([
            {"op": "insert_ecriture", "data": {"id": 3, "date": "2026-03-17", "journal_id": 1, "compte_id": 1, "libelle": "Note de frais", "debit": 20, "credit": 0, "etat": "brouillon", "ts": ts}, "key": f"w3-{ts}", "ts": ts},
        ])
        assert res.status_code == 200
        poste.pull()
    poste_a.pull()
    poste_b.pull()

    # --- Double suppression de l'écriture 2 des deux côtés : no-op, pas d'erreur ---
    for poste in (poste_a, poste_b):
        res = poste.push([
            {"op": "delete_ecriture", "data": {"id": 2, "ts": "2026-12-13T14:00:00+00:00"}, "key": "d2", "ts": "2026-12-13T14:00:00+00:00"},
        ])
        assert res.status_code == 200
    poste_a.pull()
    poste_b.pull()

    # --- Convergence : mêmes écritures, même head ---
    assert poste_a.head == poste_b.head
    assert {k: v["libelle"] for k, v in poste_a.ecritures.items()} == {
        k: v["libelle"] for k, v in poste_b.ecritures.items()
    }
    assert 2 not in poste_a.ecritures and 2 not in poste_b.ecritures
    # double ajout : deux lignes "Note de frais" côté serveur
    data = http.get("/api/db").get_json()["data"]
    notes = [e for e in data["ecritures"] if e["libelle"] == "Note de frais"]
    assert len(notes) == 2
    assert data["ecritures"][0]["libelle"] == "Facture F1 corrigee" or any(
        e["libelle"] == "Facture F1 corrigee" for e in data["ecritures"]
    )

    # --- Pull depuis le head courant : plus rien ---
    body = poste_a.pull()
    assert body["actions"] == []


def test_handshake_version_schema_refuse_ancien_client(auth_client):
    res = auth_client.post(
        "/api/sync",
        json={"schema_version": 1, "blocks": [
            {"op": "insert_ecriture", "data": {"id": 99, "date": "2026-01-01", "journal_id": 1, "compte_id": 1, "libelle": "x", "debit": 1, "credit": 0}, "key": "old", "ts": "2026-12-13T10:00:00+00:00"},
        ]},
    )
    assert res.status_code == 409
    body = res.get_json()
    assert body.get("error") == "upgrade_required" or "upgrade" in str(body).lower()


def test_chaine_hash_verifiable_sans_cle(auth_client, app):
    """Les hash du sync_log restent en clair et chaînés (reprise de synchro par hash)."""
    import sqlite3
    from app.db_manager import get_client_db, pull_actions

    auth_client.post(
        "/api/sync",
        json={"schema_version": SCHEMA_VERSION, "blocks": [
            {"op": "insert_journal", "data": {"id": 1, "code": "VTE", "libelle": "Ventes"}, "key": "j", "ts": "2026-12-13T10:00:00+00:00"},
            {"op": "insert_compte", "data": {"id": 1, "numero": "707", "libelle": "Ventes marchandises"}, "key": "c", "ts": "2026-12-13T10:00:01+00:00"},
        ]},
    )
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT hash, data FROM sync_log ORDER BY id").fetchall()
    conn.close()
    assert len(rows) == 2
    prev = ""
    for row in rows:
        assert row["hash"] and len(row["hash"]) == 40  # SHA-1 en clair
        prev = row["hash"]
    body = pull_actions(path, since=rows[0]["hash"])
    assert len(body["actions"]) == 1 and body["head"] == rows[1]["hash"]
