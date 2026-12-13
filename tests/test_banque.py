"""Tests EF-17 (revu v1.6) : transformation de PDF uploadés (multi-fichiers) en liste
de lignes proposées ; aucune écriture à l'OCR ; insertion en compta à la validation."""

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


def _pdf_releve(titre="Relevé bancaire mars 2026") -> bytes:
    return make_pdf(titre, RELEVE_LINES)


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


def _ocr(auth_client, fichiers):
    return auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(c), n) for n, c in fichiers]},
        content_type="multipart/form-data",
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


def test_ocr_multi_fichiers_propose_sans_inserer(auth_client):
    _seed_comptes(auth_client)
    res = _ocr(auth_client, [("r1.pdf", _pdf_releve("Relevé mars")), ("r2.pdf", _pdf_releve("Relevé avril"))])
    body = res.get_json()
    assert res.status_code == 200 and body["ok"]
    assert len(body["lignes"]) == 6  # 3 lignes x 2 PDF
    assert {l["source"] for l in body["lignes"]} == {"r1.pdf", "r2.pdf"}
    # BQ-3 : aucune écriture créée à l'OCR
    data = auth_client.get("/api/db").get_json()["data"]
    assert data["ecritures"] == []
    # lignes proposées présentes
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    assert len(lignes) == 6
    assert all(l["statut"] == "propose" for l in lignes)


def test_validation_insere_ecriture_et_apprend(auth_client):
    _seed_comptes(auth_client)
    _ocr(auth_client, [("r1.pdf", _pdf_releve())])
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    # valide deux lignes "FOURNISSEUR X SAS" sur le compte 607 (id 1)
    for l in lignes:
        if label_norm(l["libelle"]) == "fournisseur x sas":
            res = auth_client.post(
                f"/api/banque/lignes/{l['id']}/valider", json={"compte_id": 1}
            )
            assert res.get_json()["ok"]
    # BQ-4 : écritures insérées en compta (brouillon) à la validation
    data = auth_client.get("/api/db").get_json()["data"]
    ecritures = data["ecritures"]
    assert len(ecritures) == 2
    assert all(e["etat"] == "brouillon" and e["compte_id"] == 1 for e in ecritures)
    # nouvel OCR : compte 607 proposé avec confiance 1.0 (apprentissage)
    _ocr(auth_client, [("r2.pdf", _pdf_releve("Relevé avril"))])
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    prop = next(l for l in lignes if l["source"] == "r2.pdf" and label_norm(l["libelle"]) == "fournisseur x sas")
    assert prop["compte_id"] == 1
    assert prop["confiance"] == 1.0


def test_update_ligne_proposee(auth_client):
    _seed_comptes(auth_client)
    _ocr(auth_client, [("r.pdf", _pdf_releve())])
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
    # toujours pas d'écriture en compta avant validation
    assert auth_client.get("/api/db").get_json()["data"]["ecritures"] == []


def test_ocr_sans_fichier(auth_client):
    res = auth_client.post("/api/banque/ocr", data={}, content_type="multipart/form-data")
    assert res.status_code == 400


def test_ocr_pdf_sans_couche_texte_sans_moteur(auth_client, monkeypatch):
    """PDF scanné (aucune couche texte) + PaddleOCR non installé -> 501 explicite."""
    import app.ocr as ocr_mod

    monkeypatch.setattr(ocr_mod, "_ocr_paddle_pdf", ocr_mod._ocr_paddle_pdf)
    # simule l'absence du moteur : tout PDF sans couche texte lève OcrEngineUnavailable
    def fake_paddle(data):
        raise ocr_mod.OcrEngineUnavailable(
            "Moteur OCR hors ligne non installé : pip install paddleocr pymupdf"
        )

    monkeypatch.setattr(ocr_mod, "_ocr_paddle_pdf", fake_paddle)
    # PDF sans texte : un PDF minimal valide mais sans opérateurs Tj
    pdf_vide = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"
    res = auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(pdf_vide), "scan.pdf")]},
        content_type="multipart/form-data",
    )
    assert res.status_code == 501
    assert "paddleocr" in res.get_json()["error"]


def test_needs_ocr():
    from app.ocr import needs_ocr

    assert needs_ocr("\n".join(RELEVE_LINES)) is False
    assert needs_ocr("page scannée sans texte") is True


def test_parse_releve_auto_llm_fallback(monkeypatch):
    import app.llm as llm_mod
    from app.releve import parse_releve_auto

    # texte OCR bruité : aucune ligne regex
    bruite = "15/03/26 F0URNISSEUR X -240,00"  # date sur 2 chiffres -> regex ne matche pas
    assert parse_releve(bruite) == []

    def fake_llm(text):
        return [{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]

    monkeypatch.setattr(llm_mod, "refine_with_llm", fake_llm)
    monkeypatch.setenv("FLOW_LLM_ENDPOINT", "http://localhost:11434/api/generate")
    out = parse_releve_auto(bruite)
    assert out == [{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]


def test_parse_releve_auto_sans_llm(monkeypatch):
    from app.releve import parse_releve_auto

    monkeypatch.delenv("FLOW_LLM_ENDPOINT", raising=False)
    assert parse_releve_auto("texte illisible sans date") == []
