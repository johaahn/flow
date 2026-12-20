"""Tests du pipeline multimodal (app/vision) et de l'outil d'évaluation FEC (tools/eval_pipeline).

Hors ligne : PDF généré à la volée (couche texte), backend LLM/OCR mock ou
vérification des erreurs de configuration sans MISTRAL_API_KEY.
"""

import json
import os
import sys
import zlib

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))

import eval_pipeline  # noqa: E402
from app import fec, llm, ocr, vision  # noqa: E402


def _pdf_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def make_pdf(text_lines: list[str]) -> bytes:
    """PDF minimal mono-page avec couche texte (opérateurs Tj), lisible par ocr._extract_text_layer."""
    ops = "BT /F1 12 Tf 50 800 Td " + " ".join(
        f"({_pdf_escape(ln)}) Tj 0 -16 Td" for ln in text_lines
    ) + " ET"
    stream = zlib.compress(ops.encode("latin-1"))
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    for i, body in enumerate(objs, start=1):
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    out += b"trailer\n<< /Root 1 0 R >>\n%%EOF\n"
    return bytes(out)


FEC_HEADER = "\t".join(fec.FEC_FIELDS)


def make_fec(rows: list[list[str]]) -> bytes:
    lines = [FEC_HEADER]
    for r in rows:
        r += [""] * (len(fec.FEC_FIELDS) - len(r))
        lines.append("\t".join(r))
    return ("\n".join(lines) + "\n").encode("utf-8")


FACTURE_PDF = make_pdf([
    "FACTURE N FACT001",
    "Date : 15/03/2026",
    "Fournisseur : FOURNISSEUR X",
    "Total TTC : 120,00 EUR",
])

FEC_ONE_LIGNE = make_fec([[
    "AC", "Achats", "1", "20260315", "606000", "Fournitures", "", "",
    "FACT001", "20260315", "Fourniture bureau", "120,00", "0,00",
]])


@pytest.fixture()
def corpus(tmp_path):
    docs = tmp_path / "eval" / "clientA" / "2026"
    docs.mkdir(parents=True)
    (docs / "FACT001.pdf").write_bytes(FACTURE_PDF)
    fec_path = tmp_path / "fec.txt"
    fec_path.write_bytes(FEC_ONE_LIGNE)
    return {"fec": str(fec_path), "docs": str(tmp_path / "eval")}


def test_discover_documents_client_annee(corpus):
    docs = eval_pipeline.discover_documents(corpus["docs"])
    assert len(docs) == 1
    assert docs[0]["client"] == "clientA"
    assert docs[0]["annee"] == "2026"
    assert docs[0]["filename"] == "FACT001.pdf"


def test_fec_index_par_piece():
    rows, err = fec.parse_fec(FEC_ONE_LIGNE)
    assert err is None
    index = eval_pipeline.build_fec_index(rows)
    assert len(index["lignes"]) == 1
    assert index["lignes"][0]["montant"] == 120.0
    assert index["lignes"][0]["date"] == "2026-03-15"
    assert index["par_piece"]["fact001"][0]["compte"] == "606000"


def test_evaluate_mock_score_100(corpus):
    report = eval_pipeline.evaluate(corpus["fec"], corpus["docs"], ocr_on=True, backend="mock")
    assert report["docs_total"] == 1
    assert report["match_exact"] == 1
    assert report["faux_positifs"] == 0
    assert report["lignes_fec_couvertes"] == 1
    assert report["precision"] == 1.0
    assert report["recall"] == 1.0
    assert report["f1"] == 1.0
    assert report["score_global"] == 100.0


def test_evaluate_mock_faux_positif(corpus, tmp_path):
    (tmp_path / "eval" / "clientA" / "2026" / "INCONNU.pdf").write_bytes(make_pdf(["Total TTC : 999,00 EUR", "Date : 01/01/2026"]))
    report = eval_pipeline.evaluate(corpus["fec"], corpus["docs"], ocr_on=True, backend="mock")
    assert report["docs_total"] == 2
    assert report["faux_positifs"] >= 1
    assert report["score_global"] < 100.0


def test_ocr_backend_mistral_sans_cle(tmp_path, monkeypatch):
    monkeypatch.delenv("MISTRAL_API_KEY", raising=False)
    monkeypatch.setenv("FLOW_OCR_BACKEND", "mistral")
    with pytest.raises(ocr.OcrEngineUnavailable, match="MISTRAL_API_KEY"):
        ocr.extract_text_from_pdf(FACTURE_PDF, backend="mistral")


def test_llm_mistral_sans_cle(monkeypatch):
    monkeypatch.delenv("MISTRAL_API_KEY", raising=False)
    monkeypatch.setenv("FLOW_LLM_BACKEND", "mistral")
    with pytest.raises(llm.LlmUnavailable, match="MISTRAL_API_KEY"):
        llm.generate("test")


def test_llm_images_sans_vlm(monkeypatch):
    monkeypatch.delenv("MISTRAL_API_KEY", raising=False)
    monkeypatch.setenv("FLOW_LLM_BACKEND", "endpoint")
    monkeypatch.setenv("FLOW_LLM_ENDPOINT", "http://127.0.0.1:9/unused")
    with pytest.raises(llm.LlmUnavailable, match="multimodale"):
        llm.generate("test", images=["data:image/png;base64,AAAA"])


def test_vision_parse_json_propre():
    raw = 'Voici le résultat : {"type_document": "facture", "lignes": [{"date": "2026-03-15", "montant": 120.0}]} merci'
    doc = vision._parse_json_object(raw)
    assert doc["type_document"] == "facture"
    assert doc["lignes"][0]["montant"] == 120.0
    with pytest.raises(vision.VisionUnavailable):
        vision._parse_json_object("pas de json ici")


def test_route_documents_extract_mock(auth_client, corpus, monkeypatch):
    monkeypatch.setattr(
        vision, "extract_document",
        lambda data, filename, ocr_enabled=True, backend_ocr=None: {
            "type_document": "facture", "lignes": [], "source": filename, "ocr_enabled": ocr_enabled,
        },
    )
    with open(os.path.join(corpus["docs"], "clientA", "2026", "FACT001.pdf"), "rb") as f:
        resp = auth_client.post(
            "/api/documents/extract",
            data={"files": (f, "FACT001.pdf"), "ocr": "off"},
            content_type="multipart/form-data",
        )
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["ok"] is True
    assert body["documents"][0]["source"] == "FACT001.pdf"
    assert body["documents"][0]["ocr_enabled"] is False


def test_route_documents_extract_sans_fichier(auth_client):
    resp = auth_client.post("/api/documents/extract", data={}, content_type="multipart/form-data")
    assert resp.status_code == 400


def test_route_documents_extract_sans_auth(client):
    resp = client.post("/api/documents/extract", data={}, content_type="multipart/form-data")
    assert resp.status_code in (401, 403)


def test_eval_cli_json(corpus, capsys):
    rc = eval_pipeline.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--backend", "mock", "--json"])
    assert rc == 0
    report = json.loads(capsys.readouterr().out)
    assert report["score_global"] == 100.0
