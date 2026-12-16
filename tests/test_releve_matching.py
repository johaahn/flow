"""Tests du matching libellé -> compte (apprentissage) : exact puis flou par tokens."""

import sqlite3

from app import releve
from app.db_manager import ensure_schema


def _conn(tmp_path):
    path = str(tmp_path / "client.db")
    ensure_schema(path)
    return sqlite3.connect(path)


def test_match_exact_confiance_frequence(tmp_path):
    conn = _conn(tmp_path)
    releve.enregistrer_apprentissage(conn, "AMAZON FR", 10)
    releve.enregistrer_apprentissage(conn, "AMAZON FR", 10)
    releve.enregistrer_apprentissage(conn, "AMAZON FR", 11)
    conn.commit()
    compte_id, confiance = releve.proposer_compte(conn, "amazon fr")
    assert compte_id == 10
    assert abs(confiance - 2 / 3) < 1e-9
    conn.close()


def test_flou_chiffres_et_ponctuation(tmp_path):
    conn = _conn(tmp_path)
    releve.enregistrer_apprentissage(conn, "amazon fr", 10)
    for _ in range(3):
        releve.enregistrer_apprentissage(conn, "amazon fr", 10)
    conn.commit()
    # "PAIEMENT CARTE 12/03 AMAZON.FR" -> tokens {amazon} == tokens appris
    compte_id, confiance = releve.proposer_compte(conn, "PAIEMENT CARTE 12/03 AMAZON.FR")
    assert compte_id == 10
    assert confiance > 0
    conn.close()


def test_flou_permutation_tokens(tmp_path):
    conn = _conn(tmp_path)
    releve.enregistrer_apprentissage(conn, "fournisseur edf", 20)
    releve.enregistrer_apprentissage(conn, "fournisseur edf", 20)
    conn.commit()
    compte_id, confiance = releve.proposer_compte(conn, "EDF FOURNISSEUR")
    assert compte_id == 20
    assert confiance == 1.0  # tokens identiques -> similarité 1
    conn.close()


def test_flou_sous_seuil_ne_match_pas(tmp_path):
    conn = _conn(tmp_path)
    releve.enregistrer_apprentissage(conn, "amazon fr", 10)
    conn.commit()
    assert releve.proposer_compte(conn, "librairie laProcure") == (None, 0.0)
    conn.close()


def test_enregistrer_apprentissage_incremente(tmp_path):
    conn = _conn(tmp_path)
    releve.enregistrer_apprentissage(conn, "EDF", 20)
    releve.enregistrer_apprentissage(conn, "EDF", 20)
    conn.commit()
    row = conn.execute("SELECT nb FROM apprentissage WHERE label_norm = 'edf'").fetchone()
    assert row[0] == 2
    conn.close()
