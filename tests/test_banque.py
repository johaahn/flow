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
    # BQ-4 : écritures insérées en compta à la validation (état valide)
    data = auth_client.get("/api/db").get_json()["data"]
    ecritures = data["ecritures"]
    assert len(ecritures) == 2
    assert all(e["etat"] in ("valide", "doublon") and e["compte_id"] == 1 for e in ecritures)
    # nouvel OCR : compte 607 proposé avec confiance 1.0 (apprentissage)
    _ocr(auth_client, [("r2.pdf", _pdf_releve("Relevé avril 2026"))])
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

    def fake_llm(text, type_document=""):
        return [{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]

    monkeypatch.setattr(llm_mod, "refine_with_llm", fake_llm)
    monkeypatch.setenv("FLOW_LLM_ENDPOINT", "http://localhost:11434/api/generate")
    out = parse_releve_auto(bruite)
    assert out == [{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]


def test_parse_releve_auto_sans_llm(monkeypatch):
    from app.releve import parse_releve_auto

    monkeypatch.delenv("FLOW_LLM_ENDPOINT", raising=False)
    assert parse_releve_auto("texte illisible sans date") == []


def test_llm_mode_local_sans_modele(monkeypatch):
    import app.llm as llm_mod

    monkeypatch.setenv("FLOW_LLM_MODE", "local")
    monkeypatch.delenv("FLOW_LLM_MODEL", raising=False)
    try:
        llm_mod.refine_with_llm("texte")
        assert False, "devait lever LlmUnavailable"
    except llm_mod.LlmUnavailable as exc:
        assert "FLOW_LLM_MODEL" in str(exc)


def test_llm_mode_local_avec_modele_simule(monkeypatch, tmp_path):
    import app.llm as llm_mod

    # faux fichier modèle + faux runtime llama.cpp embarqué
    modele = tmp_path / "modele.gguf"
    modele.write_bytes(b"GGUF")
    monkeypatch.setenv("FLOW_LLM_MODE", "local")
    monkeypatch.setenv("FLOW_LLM_MODEL", str(modele))

    class FakeLlama:
        def __init__(self, model_path, verbose=False):
            assert model_path == str(modele)

        def __call__(self, prompt, max_tokens, temperature):
            return {"choices": [{"text": '[{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]'}]}

    import sys, types
    fake_mod = types.ModuleType("llama_cpp")
    fake_mod.Llama = FakeLlama
    monkeypatch.setitem(sys.modules, "llama_cpp", fake_mod)

    out = llm_mod.refine_with_llm("texte OCR bruité")
    assert out == [{"date": "2026-03-15", "libelle": "FOURNISSEUR X", "montant": -240.0}]


def test_llm_modele_depuis_repo_hf(monkeypatch, tmp_path):
    """FLOW_LLM_MODEL = repo HF -> huggingface_hub télécharge les poids (puis cache local)."""
    import sys, types
    import app.llm as llm_mod

    telechargements = []
    fake_hub = types.ModuleType("huggingface_hub")
    fake_hub.hf_hub_download = lambda repo_id, filename: telechargements.append((repo_id, filename)) or str(tmp_path / filename)
    monkeypatch.setitem(sys.modules, "huggingface_hub", fake_hub)

    fake_mod = types.ModuleType("llama_cpp")

    class FakeLlama:
        def __init__(self, model_path, verbose=False):
            self.model_path = model_path

        def __call__(self, prompt, max_tokens, temperature):
            return {"choices": [{"text": '[{"date": "2026-03-15", "libelle": "X", "montant": 1.0}]'}]}

    fake_mod.Llama = FakeLlama
    monkeypatch.setitem(sys.modules, "llama_cpp", fake_mod)

    monkeypatch.setenv("FLOW_LLM_MODE", "local")
    monkeypatch.setenv("FLOW_LLM_MODEL", "Qwen/Qwen2.5-1.5B-Instruct-GGUF")
    out = llm_mod.refine_with_llm("texte OCR")
    assert telechargements == [("Qwen/Qwen2.5-1.5B-Instruct-GGUF", "qwen2.5-1.5b-instruct-q4_k_m.gguf")]
    assert out[0]["libelle"] == "X"


def test_validation_lien_document_et_recherche_fournisseur(auth_client):
    _seed_comptes(auth_client)
    # deux PDF du même fournisseur
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [
            (io.BytesIO(_pdf_releve("Relevé mars")), "releve-mars.pdf"),
            (io.BytesIO(_pdf_releve("Relevé avril")), "releve-avril.pdf"),
        ]},
        content_type="multipart/form-data",
    )
    lignes = auth_client.get("/api/banque/lignes").get_json()["lignes"]
    # valide une ligne FOURNISSEUR X du premier relevé
    l1 = next(l for l in lignes if l["source"] == "releve-mars.pdf" and "FOURNISSEUR X" in l["libelle"])
    res = auth_client.post(f"/api/banque/lignes/{l1['id']}/valider", json={"compte_id": 1})
    body = res.get_json()
    assert body["ok"]
    # EF-20 : l'écriture est liée au document, la réponse contient fournisseur + liés
    assert body["ecriture"]["document_id"] is not None
    assert body["documents_fournisseur"]  # au moins le document du fournisseur
    assert any(d["filename"] == "releve-mars.pdf" for d in body["documents_fournisseur"])
    assert body["ecritures_liees"][0]["id"] == body["ecriture"]["id"]
    # second document même fournisseur non encore lié -> visible dans documents_fournisseur après 2e validation
    l2 = next(l for l in lignes if l["source"] == "releve-avril.pdf" and "FOURNISSEUR X" in l["libelle"])
    res2 = auth_client.post(f"/api/banque/lignes/{l2['id']}/valider", json={"compte_id": 1})
    assert len(res2.get_json()["documents_fournisseur"]) == 2
    assert len(res2.get_json()["ecritures_liees"]) == 2


def test_piece_enrichie_et_duplicata(auth_client):
    import hashlib

    _seed_comptes(auth_client)
    pdf = _pdf_releve("Facture F1")
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(pdf), "facture1.pdf")]},
        content_type="multipart/form-data",
    )
    ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][0]
    res = auth_client.post(f"/api/banque/lignes/{ligne['id']}/valider", json={"compte_id": 1})
    body = res.get_json()
    assert body["ok"]
    e = body["ecriture"]
    # EF-21 : piece_ref = nom du fichier, hash renseigné, JSON OCR présent
    assert e["piece_ref"] == "facture1.pdf"
    assert e["piece_hash"] == hashlib.sha256(pdf).hexdigest()
    assert "FOURNISSEUR" in e["piece_json"]

    # même pièce remise sous un autre nom, même ligne -> duplicata 409
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(pdf), "facture1-copie.pdf")]},
        content_type="multipart/form-data",
    )
    ligne2 = next(
        l for l in auth_client.get("/api/banque/lignes").get_json()["lignes"]
        if l["source"] == "facture1-copie.pdf" and l["montant"] == ligne["montant"]
    )
    res2 = auth_client.post(f"/api/banque/lignes/{ligne2['id']}/valider", json={"compte_id": 1})
    assert res2.status_code == 200
    assert res2.get_json()["duplicata"] is True
    assert res2.get_json()["ligne"]["statut"] == "duplicata"
    # aucune écriture créée pour le duplicata
    assert len(auth_client.get("/api/db").get_json()["data"]["ecritures"]) == 1


def test_doublon_simulaire_indique(auth_client):
    _seed_comptes(auth_client)
    # une écriture déjà validée (via sync) : même date/montant/libellé
    auth_client.post(
        "/api/sync",
        json={
            "schema_version": SCHEMA_VERSION,
            "blocks": [
                {
                    "op": "insert_ecriture",
                    "data": {
                        "date": "2026-03-15", "journal_id": 1, "compte_id": 1,
                        "libelle": "FOURNISSEUR X SAS", "debit": 240, "credit": 0,
                        "etat": "valide",
                    },
                }
            ],
        },
    )
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(_pdf_releve("Facture F2")), "f2.pdf")]},
        content_type="multipart/form-data",
    )
    ligne = next(
        l for l in auth_client.get("/api/banque/lignes").get_json()["lignes"]
        if l["libelle"] == "FOURNISSEUR X SAS"
    )
    res = auth_client.post(f"/api/banque/lignes/{ligne['id']}/valider", json={"compte_id": 1})
    body = res.get_json()
    assert body["ok"]
    assert body["doublon"] is True  # indiqué, non rejeté


def test_ligne_etat_toggle(auth_client):
    _seed_comptes(auth_client)
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(_pdf_releve("Relevé T1")), "t1.pdf")]},
        content_type="multipart/form-data",
    )
    ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][0]
    # la ligne doit d'abord être validée pour avoir une écriture liée
    auth_client.post(f"/api/banque/lignes/{ligne['id']}/valider", json={"compte_id": 1})
    def statut_courant():
        return next(
            l for l in auth_client.get("/api/banque/lignes").get_json()["lignes"]
            if l["id"] == ligne["id"]
        )["statut"]

    # brouillon -> valide
    res = auth_client.post(f"/api/banque/lignes/{ligne['id']}/etat", json={"etat": "valide"})
    assert res.status_code == 200 and statut_courant() == "valide"
    # valide -> brouillon
    res = auth_client.post(f"/api/banque/lignes/{ligne['id']}/etat", json={"etat": "brouillon"})
    assert res.status_code == 200 and statut_courant() == "brouillon"
    # état inconnu -> 400
    res = auth_client.post(f"/api/banque/lignes/{ligne['id']}/etat", json={"etat": "xyz"})
    assert res.status_code == 400


def test_ligne_piece_renvoie_pdf(auth_client):
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(_pdf_releve("Relevé PJ")), "pj.pdf")]},
        content_type="multipart/form-data",
    )
    ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][0]
    res = auth_client.get(f"/api/banque/lignes/{ligne['id']}/piece")
    assert res.status_code == 200
    assert res.data.startswith(b"%PDF")
