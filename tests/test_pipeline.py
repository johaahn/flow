"""EF-19 : pipeline documents OCR -> LLM (tools) -> brouillons.

Testé hors ligne : sans poids LLM, l'agent LLM est indisponible et le pipeline
retombe sur le parsing regex déterministe du relevé/document.
"""

import sqlite3

import pytest

from app import pipeline
from test_banque import make_text_pdf


@pytest.fixture()
def conn():
    c = sqlite3.connect(":memory:")
    c.execute("CREATE TABLE apprentissage (label_norm TEXT, compte_id INTEGER, nb INTEGER, updated_at TEXT)")
    c.execute("""CREATE TABLE releve_lignes (source TEXT, date TEXT, libelle TEXT,
                   montant REAL, compte_id INTEGER, confiance REAL)""")
    return c


def test_extract_json_valide():
    assert pipeline._extract_json('bruit {"lignes": []} fin') == {"lignes": []}
    assert pipeline._extract_json("pas de json") is None


def test_run_pipeline_repli_regex_sans_llm(conn):
    pdf = make_text_pdf("15/03/2026 VIREMENT FOURNISSEUR X -1 240,00 EUR")
    out = pipeline.run_pipeline(conn, [("doc.pdf", pdf)], type_document="releve_bancaire")
    assert len(out) == 1
    ln = out[0]
    assert ln["source"] == "doc.pdf"
    assert ln["date"] == "2026-03-15"
    assert ln["montant"] == -1240.0
    assert "VIREMENT" in ln["libelle"]
    # brouillon proposé : persistance en table, compte_id non résolu sans apprentissage
    assert ln["compte_id"] is None
    assert ln["confiance"] == 0.0


def test_run_llm_agent_repli_releve(conn):
    lignes = pipeline.run_llm_agent(conn, "doc.pdf", "15/03/2026 ACHAT CB -42,50 EUR")
    assert lignes and lignes[0]["montant"] == -42.5
