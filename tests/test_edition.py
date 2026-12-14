from app.db_manager import SCHEMA_VERSION

"""Tests des exigences EF-6 à EF-9 : exercices, état des écritures, CRUD comptes,
anti-duplication des blocs (clé d'idempotence)."""


def _sync(client, blocks, label="test"):
    return client.post("/api/sync", json={"schema_version": SCHEMA_VERSION, "blocks": blocks, "label": label}).get_json()


def _seed_journal_compte(client):
    _sync(
        client,
        [
            {"op": "insert_journal", "data": {"code": "VTE", "libelle": "Ventes"}},
            {"op": "insert_compte", "data": {"numero": "707", "libelle": "Ventes"}},
        ],
    )


def test_etat_default_brouillon(auth_client):
    _seed_journal_compte(auth_client)
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2026-01-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "E1",
                    "debit": 100,
                    "credit": 0,
                },
            }
        ],
    )
    assert body["result"]["applied"] == 1
    e = body["data"]["ecritures"][0]
    assert e["etat"] == "brouillon"
    assert e["exercice_id"] is None


def test_etat_update_and_invalid(auth_client):
    _seed_journal_compte(auth_client)
    _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2026-01-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "E1",
                    "debit": 100,
                    "credit": 0,
                },
            }
        ],
    )
    body = _sync(
        auth_client,
        [
            {
                "op": "update_ecriture",
                "data": {
                    "id": 1,
                    "date": "2026-01-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "E1",
                    "debit": 100,
                    "credit": 0,
                    "etat": "valide",
                },
            }
        ],
    )
    assert body["result"]["applied"] == 1
    assert body["data"]["ecritures"][0]["etat"] == "valide"

    body = _sync(
        auth_client,
        [
            {
                "op": "update_ecriture",
                "data": {
                    "id": 1,
                    "date": "2026-01-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "E1",
                    "debit": 100,
                    "credit": 0,
                    "etat": "inconnu",
                },
            }
        ],
    )
    assert body["result"]["applied"] == 0
    assert any("état invalide" in e for e in body["result"]["errors"])
    # l'état précédent est conservé
    assert body["data"]["ecritures"][0]["etat"] == "valide"


def test_exercice_crud_and_bornes(auth_client):
    _seed_journal_compte(auth_client)
    # bornes invalides
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_exercice",
                "data": {"date_debut": "2025-12-31", "date_fin": "2025-01-01"},
            }
        ],
    )
    assert body["result"]["applied"] == 0
    assert any("postérieure" in e for e in body["result"]["errors"])

    # création valide
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_exercice",
                "data": {"date_debut": "2025-01-01", "date_fin": "2025-12-31"},
            }
        ],
    )
    assert body["result"]["applied"] == 1
    ex_id = [e["id"] for e in body["data"]["exercices"] if e["date_debut"] == "2025-01-01"][0]
    assert len(body["data"]["exercices"]) == 2  # +1 créé par la fixture auth_client

    # écriture dans les bornes -> acceptée
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2025-06-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "Dans exercice",
                    "debit": 10,
                    "credit": 0,
                    "etat": "brouillon",
                    "exercice_id": ex_id,
                },
            }
        ],
    )
    assert body["result"]["applied"] == 1
    assert body["data"]["ecritures"][0]["exercice_id"] == ex_id

    # écriture hors bornes -> rejetée
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2026-01-05",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "Hors exercice",
                    "debit": 20,
                    "credit": 0,
                    "etat": "erreur",
                    "exercice_id": ex_id,
                },
            }
        ],
    )
    assert body["result"]["applied"] == 0
    assert any("hors des bornes" in e for e in body["result"]["errors"])
    assert len(body["data"]["ecritures"]) == 1

    # exercice inconnu -> rejeté
    body = _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2026-06-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "X",
                    "debit": 1,
                    "credit": 0,
                    "exercice_id": 999,
                },
            }
        ],
    )
    assert body["result"]["applied"] == 0
    assert any("introuvable" in e for e in body["result"]["errors"])

    # suppression d'un exercice référencé -> refusée
    body = _sync(auth_client, [{"op": "delete_exercice", "data": {"id": ex_id}}])
    assert body["result"]["applied"] == 0
    assert any("référencé" in e for e in body["result"]["errors"])


def test_delete_compte_guard(auth_client):
    _seed_journal_compte(auth_client)
    _sync(
        auth_client,
        [
            {
                "op": "insert_ecriture",
                "data": {
                    "date": "2026-01-15",
                    "journal_id": 1,
                    "compte_id": 1,
                    "libelle": "E1",
                    "debit": 5,
                    "credit": 0,
                },
            }
        ],
    )
    body = _sync(auth_client, [{"op": "delete_compte", "data": {"id": 1}}])
    assert body["result"]["applied"] == 0
    assert any("référencé" in e for e in body["result"]["errors"])

    _sync(auth_client, [{"op": "delete_ecriture", "data": {"id": 1}}])
    body = _sync(auth_client, [{"op": "delete_compte", "data": {"id": 1}}])
    assert body["result"]["applied"] == 1
    assert body["data"]["comptes"] == []


def test_duplicate_keys_in_batch_applied_once(auth_client):
    _seed_journal_compte(auth_client)
    block = {
        "op": "insert_ecriture",
        "key": "ins:local-1",
        "data": {
            "date": "2026-01-15",
            "journal_id": 1,
            "compte_id": 1,
            "libelle": "E1",
            "debit": 5,
            "credit": 0,
        },
    }
    body = _sync(auth_client, [block, dict(block), dict(block)])
    assert body["result"]["applied"] == 1
    assert body["result"]["skipped"] == 2
    assert len(body["data"]["ecritures"]) == 1
