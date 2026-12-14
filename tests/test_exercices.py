"""Tests de la gestion des exercices (EF-28) : création, clôture, ré-ouverture,
validation des dates d'écritures, écritures d'ouverture, liasses sauvegardées."""

import sqlite3
import xml.etree.ElementTree as ET

from app import exercices as ex_mod
from app.db_manager import SCHEMA_VERSION, get_client_db


def _seed_exercice_et_ecritures(auth_client, app):
    """Crée un exercice ouvert et quelques écritures valides."""
    auth_client.post(
        "/api/exercices/creer",
        json={"date_debut": "2026-01-01", "date_fin": "2026-12-31"},
    )
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "VTE", "libelle": "Ventes"}},
                {"op": "insert_compte", "data": {"numero": "707", "libelle": "Ventes"}},
                {"op": "insert_compte", "data": {"numero": "512", "libelle": "Banque"}},
                {"op": "insert_compte", "data": {"numero": "101300", "libelle": "Capital"}},
                {"op": "insert_ecriture", "data": {"date": "2026-03-15", "journal_id": 1, "compte_id": 1, "libelle": "Vente", "debit": 0, "credit": 1000, "etat": "valide"}},
                {"op": "insert_ecriture", "data": {"date": "2026-03-15", "journal_id": 1, "compte_id": 2, "libelle": "Règlement", "debit": 1000, "credit": 0, "etat": "valide"}},
                {"op": "insert_ecriture", "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 3, "libelle": "Capital", "debit": 0, "credit": 5000, "etat": "valide"}},
                {"op": "insert_ecriture", "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 2, "libelle": "Capital", "debit": 5000, "credit": 0, "etat": "valide"}},
            ],
        },
    )


def test_creer_exercice(auth_client):
    # la fixture auth_client a déjà créé un exercice ouvert : un second est refusé
    res = auth_client.post("/api/exercices/creer", json={"date_debut": "2027-01-01", "date_fin": "2027-12-31"})
    assert res.status_code == 400
    # mais on peut lister l'existant
    res = auth_client.get("/api/exercices")
    body = res.get_json()
    assert body["ok"]
    assert len(body["exercices"]) == 1
    assert body["exercices"][0]["statut"] == "ouvert"


def test_exercice_actif(auth_client):
    auth_client.post("/api/exercices/creer", json={"date_debut": "2026-01-01", "date_fin": "2026-12-31"})
    res = auth_client.get("/api/exercices/actif")
    body = res.get_json()
    assert body["ok"]
    assert body["exercice"]["date_debut"] == "2026-01-01"
    assert body["exercice"]["statut"] == "ouvert"


def test_deux_exercices_ouverts_interdit(auth_client):
    auth_client.post("/api/exercices/creer", json={"date_debut": "2026-01-01", "date_fin": "2026-12-31"})
    res = auth_client.post("/api/exercices/creer", json={"date_debut": "2027-01-01", "date_fin": "2027-12-31"})
    assert res.status_code == 400


def test_ecriture_hors_range_en_erreur(auth_client, app):
    _seed_exercice_et_ecritures(auth_client, app)
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_ecriture", "data": {"date": "2025-06-15", "journal_id": 1, "compte_id": 1, "libelle": "Hors exercice", "debit": 0, "credit": 999, "etat": "valide"}},
            ],
        },
    )
    res = auth_client.get("/api/exercices/actif")
    body = res.get_json()
    assert body["nb_erreurs"] >= 1


def test_cloturer_et_reouvrir(auth_client, app):
    _seed_exercice_et_ecritures(auth_client, app)
    r = auth_client.get("/api/exercices/actif").get_json()
    ex_id = r["exercice"]["id"]
    res = auth_client.post(f"/api/exercices/{ex_id}/cloturer")
    assert res.get_json()["ok"]
    r2 = auth_client.get("/api/exercices/actif").get_json()
    assert r2["exercice"] is None
    # modification d'écritures interdite sans exercice ouvert
    res_sync = auth_client.post(
        "/api/sync",
        json={"schema_version": SCHEMA_VERSION, "blocks": [
            {"op": "insert_ecriture", "data": {"date": "2026-03-15", "journal_id": 1, "compte_id": 1, "libelle": "X", "debit": 1, "credit": 0, "etat": "valide"}},
        ]},
    )
    assert res_sync.status_code == 403
    # ré-ouverture : réservé à l'admin (le premier user est admin)
    res = auth_client.post(f"/api/exercices/{ex_id}/reouvrir")
    assert res.get_json()["ok"]
    r3 = auth_client.get("/api/exercices/actif").get_json()
    assert r3["exercice"]["id"] == ex_id


def test_exercice_suivant_et_ouvertures(auth_client, app):
    _seed_exercice_et_ecritures(auth_client, app)
    r = auth_client.get("/api/exercices/actif").get_json()
    ex_id = r["exercice"]["id"]
    auth_client.post(f"/api/exercices/{ex_id}/cloturer")
    res = auth_client.post("/api/exercices/creer", json={"mode": "suivant"})
    body = res.get_json()
    assert body["ok"]
    new_id = body["exercice_id"]
    assert new_id != ex_id
    path = get_client_db(app.config["DATA_DIR"], "jui@example.com")
    conn = sqlite3.connect(path)
    nb_ano = conn.execute(
        "SELECT COUNT(*) FROM ecritures e JOIN journaux j ON j.id = e.journal_id WHERE e.exercice_id = ? AND j.code = 'AN'",
        (new_id,),
    ).fetchone()[0]
    conn.close()
    assert nb_ano >= 2  # capital + banque reportés


def test_liasse_sauvegardee(auth_client, app):
    _seed_exercice_et_ecritures(auth_client, app)
    auth_client.post(
        "/api/users/jui@example.com/update",
        json={"type_societe": "SAS_IS", "siren": "123456789", "societe": "SAS Test"},
    )
    res_gen = auth_client.get("/api/cerfa/liasse_fiscale")
    xml = res_gen.data.decode("utf-8")
    res = auth_client.post(
        "/api/liasses/2065/sauvegarder",
        json={"xml": xml},
    )
    assert res.get_json()["ok"]
    res2 = auth_client.get("/api/liasses/2065")
    assert res2.status_code == 200
    root = ET.fromstring(res2.data.decode("utf-8"))
    assert root.tag == "liasseFiscale"


def test_traitement_filtre_exercice_actif(auth_client, app):
    _seed_exercice_et_ecritures(auth_client, app)
    res = auth_client.get("/api/traitement/compte-resultat?format=xml")
    root = ET.fromstring(res.data.decode("utf-8"))
    assert root.find("resultat").get("montant") == "1000.00"
