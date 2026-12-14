"""Tests de génération des liasses fiscales par type de société (XML avec n° de cases).

Données de référence : FEC de test issu du projet open source neolegal-fr/fec-reader
(licence MIT) — tests/data/123456789FEC20500930.txt + expected.csv.
"""

import csv
import os
import xml.etree.ElementTree as ET

import pytest

from app import liasse_fiscale, nomenclature
from app.db_manager import SCHEMA_VERSION

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")


def _seed_ecritures_sci_ir(client):
    """Écritures types d'une SCI à l'IR (revenus fonciers)."""
    client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "BQ", "libelle": "Banque"}},
                {"op": "insert_compte", "data": {"numero": "613", "libelle": "Loyers"}},
                {"op": "insert_compte", "data": {"numero": "615", "libelle": "Travaux"}},
                {"op": "insert_compte", "data": {"numero": "616", "libelle": "Charges foncières"}},
                {"op": "insert_compte", "data": {"numero": "622", "libelle": "Intérêts d'emprunts"}},
                {"op": "insert_compte", "data": {"numero": "512", "libelle": "Banque"}},
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-01-15", "journal_id": 1, "compte_id": 1,
                             "libelle": "Loyer janvier", "debit": 0, "credit": 1500, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-01-15", "journal_id": 1, "compte_id": 5,
                             "libelle": "Encaissement loyer", "debit": 1500, "credit": 0, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-02-01", "journal_id": 1, "compte_id": 2,
                             "libelle": "Travaux plomberie", "debit": 800, "credit": 0, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-02-01", "journal_id": 1, "compte_id": 3,
                             "libelle": "Taxe foncière", "debit": 1200, "credit": 0, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-02-01", "journal_id": 1, "compte_id": 4,
                             "libelle": "Intérêt emprunt", "debit": 300, "credit": 0, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-02-01", "journal_id": 1, "compte_id": 5,
                             "libelle": "Paiement charges", "debit": 0, "credit": 2300, "etat": "valide"},
                },
            ],
        },
    )


def _seed_ecritures_is(client):
    """Écritures types d'une société à l'IS (SAS/SCI)."""
    client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "VTE", "libelle": "Ventes"}},
                {"op": "insert_compte", "data": {"numero": "707", "libelle": "Ventes marchandises"}},
                {"op": "insert_compte", "data": {"numero": "607", "libelle": "Achats marchandises"}},
                {"op": "insert_compte", "data": {"numero": "512", "libelle": "Banque"}},
                {"op": "insert_compte", "data": {"numero": "101300", "libelle": "Capital"}},
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-03-15", "journal_id": 1, "compte_id": 1,
                             "libelle": "Vente", "debit": 0, "credit": 10000, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-03-16", "journal_id": 1, "compte_id": 2,
                             "libelle": "Achat", "debit": 4000, "credit": 0, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-03-16", "journal_id": 1, "compte_id": 3,
                             "libelle": "Règlement", "debit": 6000, "credit": 6000, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 4,
                             "libelle": "Capital", "debit": 0, "credit": 20000, "etat": "valide"},
                },
                {
                    "op": "insert_ecriture",
                    "data": {"date": "2026-01-01", "journal_id": 1, "compte_id": 3,
                             "libelle": "Capital", "debit": 20000, "credit": 0, "etat": "valide"},
                },
            ],
        },
    )


def _dump_client(auth_client, app):
    from app.db_manager import dump_db, get_client_db
    with app.app_context():
        return dump_db(get_client_db(app.config["DATA_DIR"], "jui@example.com"))


def test_liasse_sci_ir_xml(auth_client, app):
    _seed_ecritures_sci_ir(auth_client)
    data = _dump_client(auth_client, app)
    xml = liasse_fiscale.liasse_sci_ir_xml(data, siren="123456789", societe="SCI Test")
    root = ET.fromstring(xml)
    assert root.tag == "declaration"
    assert root.get("type") == "2072-S"
    f2072 = root.find("formulaire[@numero='2072-S']")
    assert f2072 is not None
    cases = {c.get("code"): c.get("montant") for c in f2072.findall("case")}
    assert cases["R1"] == "1500.00"
    assert cases["R2"] == "800.00"
    assert cases["R3"] == "1200.00"
    assert cases["R4"] == "300.00"
    assert cases["R5"] == "-800.00"


def test_liasse_is_xml_sas(auth_client, app):
    _seed_ecritures_is(auth_client)
    data = _dump_client(auth_client, app)
    xml = liasse_fiscale.liasse_is_xml(data, siren="987654321", societe="SAS Test")
    root = ET.fromstring(xml)
    assert root.tag == "liasseFiscale"
    assert root.get("type") == "IS"
    f2065 = root.find("formulaire[@numero='2065']")
    assert f2065 is not None
    cases_2065 = {c.get("code"): c.get("montant") for c in f2065.findall("case")}
    assert "1A" in cases_2065
    assert float(cases_2065["1A"]) == 6000.0
    f2052 = root.find("formulaire[@numero='2052']")
    assert f2052 is not None
    cases_2052 = {c.get("code"): c.get("montant") for c in f2052.findall("case")}
    assert cases_2052["HM"] == "4000.00"
    assert cases_2052["HN"] == "6000.00"
    f2053 = root.find("formulaire[@numero='2053']")
    assert f2053 is not None
    cases_2053 = {c.get("code"): c.get("montant") for c in f2053.findall("case")}
    assert cases_2053["FL"] == "10000.00"


def test_dispatch_type_societe(auth_client, app):
    _seed_ecritures_sci_ir(auth_client)
    data = _dump_client(auth_client, app)
    xml_sci = liasse_fiscale.generer_liasse_xml("SCI_IR", data)
    assert "<declaration" in xml_sci or "declaration" in xml_sci
    xml_is = liasse_fiscale.generer_liasse_xml("SAS_IS", data)
    assert "liasseFiscale" in xml_is
    xml_sci_is = liasse_fiscale.generer_liasse_xml("SCI_IS", data)
    assert "liasseFiscale" in xml_sci_is


def test_api_cerfa_liasse_fiscale(auth_client):
    _seed_ecritures_is(auth_client)
    auth_client.post(
        "/api/users/jui@example.com/update",
        json={"type_societe": "SAS_IS", "siren": "987654321", "societe": "SAS Test"},
    )
    res = auth_client.get("/api/cerfa/liasse_fiscale")
    assert res.status_code == 200
    root = ET.fromstring(res.data.decode("utf-8"))
    assert root.tag == "liasseFiscale"
    assert root.get("type") == "IS"
    assert root.get("siren") == "987654321"


def test_api_cerfa_types_societe(auth_client):
    res = auth_client.get("/api/cerfa/types-societe")
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    codes = {t["code"] for t in body["types"]}
    assert codes == {"SCI_IR", "SCI_IS", "SAS_IS"}


def test_api_me_profile(auth_client):
    auth_client.post(
        "/api/users/jui@example.com/update",
        json={"type_societe": "SCI_IR", "siren": "123456789", "societe": "SCI Test"},
    )
    res = auth_client.get("/api/me/profile")
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert body["profile"]["type_societe"] == "SCI_IR"
    assert body["profile"]["siren"] == "123456789"


def test_nomenclature_cases_presentes():
    assert "FL" in nomenclature.CASES_2052
    assert "HN" in nomenclature.CASES_2052
    assert "BR" in nomenclature.CASES_2050
    assert "DY" in nomenclature.CASES_2051
    assert "R1" in nomenclature.CASES_2072_R
    assert "R5" in nomenclature.CASES_2072_R
    assert "1A" in nomenclature.CASES_2065


def test_donnees_reference_fec_mit():
    """Vérifie que les données de référence MIT sont présentes et cohérentes."""
    fec_path = os.path.join(DATA_DIR, "123456789FEC20500930.txt")
    expected_path = os.path.join(DATA_DIR, "123456789FEC20500930-expected.csv")
    assert os.path.exists(fec_path), "Fichier FEC de test MIT manquant"
    assert os.path.exists(expected_path), "Fichier expected MIT manquant"
    with open(expected_path, encoding="utf-8") as f:
        rows = list(csv.reader(f))
    cases = {r[0]: float(r[1]) for r in rows if len(r) >= 2}
    assert "1A" in cases
    assert cases["1A"] == 576683.0


def test_parse_pdf_regex():
    """Test du parsing regex du module liasse_pdf."""
    from app.liasse_pdf import _parse_cases_regex
    texte = (
        "N° 2050 BILAN ACTIF\n"
        "AA Capital souscrit non appele 0,00\n"
        "BR TOTAL GENERAL 576683,00\n"
        "N° 2065 Declaration IS\n"
        "1A Benefice comptable 576683,00\n"
        "3B Deficit fiscal 0,00\n"
    )
    cases = _parse_cases_regex(texte)
    assert cases["2050"]["BR"] == 576683.0
    assert cases["2065"]["1A"] == 576683.0
    assert cases["2065"]["3B"] == 0.0
