"""Tests EF-19 : pipeline documents — OCR -> LLM agentique (tools) -> lignes proposées."""

import io
import json

import app.llm as llm_mod
import app.pipeline as pipeline_mod
from app.db_manager import SCHEMA_VERSION
from app.pdf import make_pdf


def _seed(auth_client):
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


def _pdf(titre, lignes):
    return make_pdf(titre, lignes)


def test_pipeline_llm_avec_tool_proposer_compte(auth_client, monkeypatch):
    _seed(auth_client)
    # apprentissage : FOURNISSEUR X -> compte 607 (id 1), validé 3 fois via l'API banque
    auth_client.post(
        "/api/banque/ocr",
        data={"files": [(io.BytesIO(_pdf("r-mars", ["15/03/2026 FOURNISSEUR X SAS -240,00 EUR"])), "r.pdf")]},
        content_type="multipart/form-data",
    )
    ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][0]
    for _ in range(3):
        auth_client.post(f"/api/banque/lignes/{ligne['id']}/valider", json={"compte_id": 1})
        auth_client.post(
            "/api/banque/ocr",
            data={"files": [(io.BytesIO(_pdf("r-avril", ["15/03/2026 FOURNISSEUR X SAS -1,00 EUR"])), "r.pdf")]},
            content_type="multipart/form-data",
        )
        ligne = auth_client.get("/api/banque/lignes").get_json()["lignes"][-1]

    # LLM simulé : 1er tour appelle le tool proposer_compte, 2e tour renvoie les lignes
    appels = []

    def fake_generate(prompt):
        appels.append(prompt)
        if len(appels) == 1:
            return '{"tool": "proposer_compte", "label": "FOURNISSEUR X SAS"}'
        return '{"lignes": [{"date": "2026-03-15", "libelle": "FOURNISSEUR X SAS", "montant": -240.0}]}'

    monkeypatch.setattr(llm_mod, "generate", fake_generate)
    monkeypatch.setenv("FLOW_LLM_MODE", "endpoint")
    monkeypatch.setenv("FLOW_LLM_ENDPOINT", "http://fake")

    nb_avant = len(auth_client.get("/api/db").get_json()["data"]["ecritures"])
    res = auth_client.post(
        "/api/traitement/documents",
        data={"files": [(io.BytesIO(_pdf("facture", ["15/03/2026 FOURNISSEUR X SAS -240,00 EUR"])), "facture.pdf")]},
        content_type="multipart/form-data",
    )
    body = res.get_json()
    assert res.status_code == 200 and body["ok"]
    assert len(body["lignes"]) == 1
    # le tool a été appelé et le compte 607 (apprentissage) a été proposé
    assert any("proposer_compte" in a for a in appels)
    assert body["lignes"][0]["compte_id"] == 1
    # aucune écriture en compta avant validation : le nb d'écritures n'a pas bougé
    assert len(auth_client.get("/api/db").get_json()["data"]["ecritures"]) == nb_avant


def test_pipeline_sans_llm_repli_regex(auth_client, monkeypatch):
    _seed(auth_client)

    def fake_generate(prompt):
        raise llm_mod.LlmUnavailable("pas de LLM")

    monkeypatch.setattr(llm_mod, "generate", fake_generate)
    nb_avant = len(auth_client.get("/api/db").get_json()["data"]["ecritures"])
    res = auth_client.post(
        "/api/traitement/documents",
        data={
            "files": [
                (io.BytesIO(_pdf("a", ["15/03/2026 VIREMENT CLIENT DUPONT 1 500,00 EUR"])), "a.pdf"),
                (io.BytesIO(_pdf("b", ["16/03/2026 FOURNISSEUR Y -50,00 EUR"])), "b.pdf"),
            ]
        },
        content_type="multipart/form-data",
    )
    body = res.get_json()
    assert body["ok"]
    assert len(body["lignes"]) == 2  # repli regex, multi-fichiers
    assert {l["source"] for l in body["lignes"]} == {"a.pdf", "b.pdf"}


def test_pipeline_sans_fichier(auth_client):
    res = auth_client.post("/api/traitement/documents", data={}, content_type="multipart/form-data")
    assert res.status_code == 400


def test_type_document_transmis_au_llm(auth_client, monkeypatch):
    import app.llm as llm_mod
    import app.pipeline as pipeline_mod

    _seed_comptes = None
    from tests.test_banque import _seed_comptes, _pdf_releve
    _seed_comptes(auth_client)

    vu = {}

    def fake_generate(prompt, **kwargs):
        vu["prompt"] = prompt
        return json.dumps({"ecritures": []})

    monkeypatch.setattr(llm_mod, "generate", fake_generate)
    monkeypatch.setenv("FLOW_LLM_MODE", "endpoint")
    monkeypatch.setenv("FLOW_LLM_ENDPOINT", "http://localhost:9999")

    res = auth_client.post(
        "/api/traitement/documents",
        data={
            "files": [(io.BytesIO(_pdf_releve("Facture T")), "t.pdf")],
            "type_document": "facture_achat",
        },
        content_type="multipart/form-data",
    )
    assert res.status_code == 200
    assert "facture_achat" in vu.get("prompt", "")
