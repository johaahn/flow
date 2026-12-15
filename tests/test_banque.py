"""EF-17 : proxy OCR bancaire zéro rétention (scoping client par paire de tokens).

POST /api/banque/ocr reçoit un PDF de relevé, renvoie les lignes reconnues
(rien n'est écrit côté serveur). Parsing regex déterministe sur couche texte.
"""

import io


def make_text_pdf(text: str) -> bytes:
    content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    return (
        b"%PDF-1.4\n"
        b"1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
        b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
        b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R"
        b"/Resources<</Font<</F1 5 0 R>>>>>>endobj\n"
        b"4 0 obj<</Length " + str(len(content)).encode() + b">>stream\n"
        + content + b"\nendstream\nendobj\n"
        b"5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n"
        b"trailer<</Root 1 0 R>>\n%%EOF\n"
    )


RELEVE_LINE = "15/03/2026 VIREMENT FOURNISSEUR X -1 240,00 EUR"


def test_banque_ocr_sans_fichier_400(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/banque/ocr", headers=H)
    assert r.status_code == 400


def test_banque_ocr_sans_auth_401(client):
    r = client.post("/api/banque/ocr")
    assert r.status_code == 401


def test_banque_ocr_parse_ligne_releve(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    pdf = make_text_pdf(RELEVE_LINE)
    r = c.post(
        "/api/banque/ocr",
        data={"files": (io.BytesIO(pdf), "releve.pdf", "application/pdf")},
        content_type="multipart/form-data",
        headers=H,
    )
    assert r.status_code == 200
    lignes = r.get_json()["lignes"]
    assert lignes, "aucune ligne reconnue"
    ln = next(l for l in lignes if "VIREMENT" in l.get("libelle", ""))
    assert ln["source"] == "releve.pdf"
    assert ln["date"] == "2026-03-15"
    assert ln["montant"] == -1240.0


def test_banque_ocr_type_document_transmis(client_ctx):
    """Le champ type_document est accepté par le proxy (transmis au parsing/LLM)."""
    c, H = client_ctx[0], client_ctx[1]
    pdf = make_text_pdf(RELEVE_LINE)
    r = c.post(
        "/api/banque/ocr",
        data={
            "files": (io.BytesIO(pdf), "releve.pdf", "application/pdf"),
            "type_document": "releve_bancaire",
        },
        content_type="multipart/form-data",
        headers=H,
    )
    assert r.status_code == 200
    assert r.get_json()["ok"] is True
