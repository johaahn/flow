"""Tests EF-17 : section Banque — OCR serveur, parsing de relevé, brouillons,
apprentissage probabiliste, validation, édition des lignes."""

import io

from app.db_manager import SCHEMA_VERSION
from app.ocr import extract_text_from_pdf
from app.pdf import make_pdf
from app.releve import label_norm, parse_releve

RELEVE_LINES = [
    "15/03/2026 FOURNISSEUR X SAS -240,00 EUR",
    "16/03/2026 VIREMENT CLIENT DUPONT 1 500,00 EUR",
    "20/03/2026 FOURNISSEUR X SAS -98,50 EUR",
]


def _pdf_releve() -> bytes:
    return make_pdf("Relevé bancaire mars 2026", RELEVE_LINES)


def _seed_comptes(auth_client):
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {"op": "insert_journal", "data": {"code": "BQ", "libelle": "Banque"}},
                {"op": "insert_compte", "data": {"numero": "607", "libelle": "Achats"}},
                {"op": "insert_compte", "data": {"numero": "512", "libelle": "Banque"}},
            ],
        },
    )


def test_label_norm():
    assert label_norm("Fournisseur X SÁS") == "fournisseur x sas"


def test_parse_releve():
    lignes = parse_releve("\n".join(RELEVE_LINES))
    assert len(lignes) == 3
    assert lignes[0] == {"date": "2026-03-15", "libelle": "FOURNISSEUR X SAS", "montant": -240.0}
    assert lignes[1]["montant"] == 1500.0


def test_ocr_roundtrip_sur_pdf_texte():
    texte = extract_text_from_pdf(_pdf_releve())
    lignes = parse_releve(texte)
    assert len(lignes) == 3
    assert lignes[2]["montant"] == -98.5


def test_ocr_endpoint_propose_des_brouillons(auth_client):
    _seed_comptes(auth_client)
    res = auth_client.post(
        "/api/banque/ocr",
        data={"file": (io.BytesIO(_pdf_releve()), "releve-032026.pdf")},
        content_type="multipart/form-data",
    )
    body = res.get_json()
    assert res.status_code == 200 and body["ok"]
    assert len(body["lignes"]) == 3
    assert body["source"] == "releve-032026.pdf"
    data = auth_client.get("/api/db").get_json()["data"]
    brouillons = [e for e in data["ecritures"] if e["etat"] == "brouillon"]
    assert len(brouillons) == 3
    virement = next(e for e in brouillons if e["libelle"] == "VIREMENT CLIENT DUPONT")
    assert virement["debit"] == 1500.0 and virement["credit"] == 0.0


def test_validation_apprend_et_propose(auth_client):
    _seed_comptes(auth_client)
    # trois lignes "FOURNISSEUR X SAS" validées sur le compte 607 (id 1)
    auth_client.post(
        "/api/banque/ocr",
        data={"file": (io.BytesIO(_pdf_releve()), "r1.pdf")},
        content_type="multipart/form-data",
    )
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    for l in lignes:
        if label_norm(l["libelle"]) == "fournisseur x sas":
            res = auth_client.post(
                f"/api/banque/lignes/{l['id']}/valider", json={"compte_id": 1}
            )
            assert res.get_json()["ok"]
    # l'écriture est passée en valide
    data = auth_client.get("/api/db").get_json()["data"]
    valides = [e for e in data["ecritures"] if e["etat"] == "valide"]
    assert len(valides) == 2
    # nouvel OCR : le compte 607 est proposé avec confiance 1.0
    auth_client.post(
        "/api/banque/ocr",
        data={"file": (io.BytesIO(_pdf_releve()), "r2.pdf")},
        content_type="multipart/form-data",
    )
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    prop = next(l for l in lignes if l["source"] == "r2.pdf" and label_norm(l["libelle"]) == "fournisseur x sas")
    assert prop["compte_id"] == 1
    assert prop["confiance"] == 1.0


def test_update_ligne_brouillon(auth_client):
    _seed_comptes(auth_client)
    auth_client.post(
        "/api/banque/ocr",
        data={"file": (io.BytesIO(_pdf_releve()), "r.pdf")},
        content_type="multipart/form-data",
    )
    ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][0]
    res = auth_client.post(
        f"/api/banque/lignes/{ligne['id']}/update",
        json={"libelle": "FOURNISSEUR X (corrigé)", "montant": -300.0, "compte_id": 1},
    )
    assert res.get_json()["ok"]
    updated = next(l for l in res.get_json()["lignes"] if l["id"] == ligne["id"])
    assert updated["libelle"] == "FOURNISSEUR X (corrigé)"
    assert updated["montant"] == -300.0
    assert updated["compte_id"] == 1
    data = auth_client.get("/api/db").get_json()["data"]
    e = next(e for e in data["ecritures"] if e["id"] == ligne["ecriture_id"])
    assert e["libelle"] == "FOURNISSEUR X (corrigé)" and e["credit"] == 300.0 and e["debit"] == 0.0
    assert e["etat"] == "brouillon"


def test_banque_releves_et_import_non_configures(auth_client, monkeypatch):
    monkeypatch.delenv("GOOGLE_DRIVE_FOLDER_ID", raising=False)
    assert auth_client.get("/api/banque/releves").status_code == 501
    assert auth_client.post("/api/banque/importer").status_code == 501
