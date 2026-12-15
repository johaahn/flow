import sqlite3

import pytest

from app import db_manager, releve, tiers


@pytest.fixture()
def conn(tmp_path):
    path = str(tmp_path / "client_test.db")
    db_manager.init_client_db(path)
    c = sqlite3.connect(path)
    c.execute("INSERT INTO journaux (code, libelle) VALUES ('BQ', 'Banque')")
    c.execute("INSERT INTO comptes (numero, libelle) VALUES ('512', 'Banque')")
    c.execute("INSERT INTO comptes (numero, libelle) VALUES ('401', 'Fournisseurs')")
    c.commit()
    yield c
    c.close()


def _ecriture(c, tiers_id, debit=0.0, credit=0.0, etat="valide"):
    c.execute(
        """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat, tiers_id)
           VALUES ('2026-03-15', 1, 1, 'test', ?, ?, ?, ?)""",
        (debit, credit, etat, tiers_id),
    )
    c.commit()


def test_schema_v10(conn):
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    assert version == 10
    cols = {r[1] for r in conn.execute("PRAGMA table_info(releve_lignes)")}
    assert {"session_id", "type_document", "tiers_id", "donnees_json"} <= cols
    cols = {r[1] for r in conn.execute("PRAGMA table_info(ecritures)")}
    assert "tiers_id" in cols
    cols = {r[1] for r in conn.execute("PRAGMA table_info(apprentissage)")}
    assert "tiers_id" in cols


def test_creer_tiers_anti_doublon(conn):
    id1, err, created = tiers.creer_tiers(conn, "fournisseur", "Acme SARL", siret="123 456 789 00012")
    assert err is None and created
    id2, err, created = tiers.creer_tiers(conn, "fournisseur", "acme sarl")
    assert id2 == id1 and not created
    row = conn.execute("SELECT siret, nom_norm FROM tiers WHERE id = ?", (id1,)).fetchone()
    assert row[0] == "12345678900012"
    id3, _, _ = tiers.creer_tiers(conn, "client", "Acme SARL")
    assert id3 != id1  # même nom, type différent


def test_creer_tiers_type_invalide(conn):
    id_, err, _ = tiers.creer_tiers(conn, "inconnu", "X")
    assert id_ is None and "invalide" in err


def test_supprimer_tiers_garde_fou(conn):
    id_, _, _ = tiers.creer_tiers(conn, "fournisseur", " Fournisseur A ")
    assert tiers.supprimer_tiers(conn, id_) is None
    assert conn.execute("SELECT COUNT(*) FROM tiers").fetchone()[0] == 0
    id2, _, _ = tiers.creer_tiers(conn, "client", "Client B")
    _ecriture(conn, id2, debit=100.0)
    err = tiers.supprimer_tiers(conn, id2)
    assert "référencé" in err


def test_lister_tiers_solde_et_nb(conn):
    idf, _, _ = tiers.creer_tiers(conn, "fournisseur", "Fourn X", compte_aux="401001")
    _ecriture(conn, idf, debit=0.0, credit=250.0)
    _ecriture(conn, idf, debit=0.0, credit=50.0, etat="brouillon")
    _ecriture(conn, idf, debit=999.0, etat="erreur")  # état erreur exclu du solde
    liste = tiers.lister_tiers(conn, "fournisseur")
    assert len(liste) == 1
    t = liste[0]
    assert t["compte_aux"] == "401001"
    assert t["solde"] == pytest.approx(-300.0)
    assert t["nb_ecritures"] == 2
    assert tiers.lister_tiers(conn, "actionnaire") == []


def test_rechercher_tiers(conn):
    tiers.creer_tiers(conn, "client", "Boulangerie Dupont")
    res = tiers.rechercher_tiers(conn, "dupont")
    assert len(res) == 1 and res[0]["nom"] == "Boulangerie Dupont"
    assert tiers.rechercher_tiers(conn, "", ) == []
    assert tiers.rechercher_tiers(conn, "dupont", type_tiers="fournisseur") == []


def test_apprentissage_2d_et_reinjection(conn):
    idt, _, _ = tiers.creer_tiers(conn, "fournisseur", "Acme SARL")
    donnees = {"fournisseur": "Acme SARL", "siren": "12345678900012", "total": 120.0}
    # rien d'appris -> proposition vide
    prop = releve.proposer_compte_et_tiers(conn, donnees)
    assert prop["compte_id"] is None and prop["tiers_id"] is None
    # correction opérateur enregistrée (IMP-10)
    releve.enregistrer_apprentissage_2d(conn, "Acme SARL", 2, idt)
    releve.enregistrer_apprentissage_2d(conn, "Acme SARL", 2, idt)
    prop = releve.proposer_compte_et_tiers(conn, donnees)
    assert prop["compte_id"] == 2
    assert prop["tiers_id"] == idt
    assert prop["confiance"] == pytest.approx(1.0)
    # prochaine facture du même fournisseur : même proposition (réinjection)
    donnees2 = {"fournisseur": "ACME sarl", "siren": "12345678900012", "total": 80.0}
    prop2 = releve.proposer_compte_et_tiers(conn, donnees2)
    assert prop2["compte_id"] == 2 and prop2["tiers_id"] == idt
    # chaîne JSON acceptée aussi
    prop3 = releve.proposer_compte_et_tiers(conn, '{"fournisseur": "Acme SARL"}')
    assert prop3["tiers_id"] == idt


def test_contenu_norm_siren(conn):
    assert releve.contenu_norm({"siren": "123 456 789 00012"}) == "12345678900012"
    assert releve.contenu_norm({"libelle": "PAIEMENT CARTE"}) == "paiement carte"
    assert releve.contenu_norm({}) == ""
