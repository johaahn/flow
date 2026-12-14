from app import exporter
from app.fec import FEC_FIELDS


def _data():
    return {
        "comptes": [
            {"id": 1, "numero": "512", "libelle": "Banque"},
            {"id": 2, "numero": "707", "libelle": "Ventes"},
        ],
        "journaux": [
            {"id": 1, "code": "BQ", "libelle": "Banque"},
            {"id": 2, "code": "VTE", "libelle": "Ventes"},
        ],
        "ecritures": [
            {
                "id": 1, "date": "2026-01-15", "journal_id": 2, "compte_id": 2,
                "libelle": "Vente janvier", "debit": 0.0, "credit": 1200.0,
                "etat": "valide", "piece_ref": "FA-001", "ecriture_num": "1",
            },
            {
                "id": 2, "date": "2026-01-15", "journal_id": 2, "compte_id": 1,
                "libelle": "Vente janvier", "debit": 1200.0, "credit": 0.0,
                "etat": "valide", "piece_ref": "FA-001", "ecriture_num": "1",
            },
            {
                "id": 3, "date": "2026-02-01", "journal_id": 1, "compte_id": 1,
                "libelle": "Chèque; émis à Fournisseur\nété", "debit": 0.0, "credit": 80.50,
                "etat": "brouillon", "piece_ref": "CHQ-9", "ecriture_num": "2",
            },
        ],
    }


# --- Tests unitaires du module exporter ---


def test_export_fec_header_and_format():
    raw = exporter.export_fec(_data()).decode("utf-8")
    lines = raw.strip().split("\r\n")
    assert lines[0].split("\t") == FEC_FIELDS
    assert len(lines) == 4  # header + 3 écritures


def test_export_fec_date_and_montant():
    raw = exporter.export_fec(_data()).decode("utf-8")
    lines = raw.strip().split("\r\n")
    row = dict(zip(FEC_FIELDS, lines[1].split("\t")))
    assert row["EcritureDate"] == "20260115"
    assert row["JournalCode"] == "VTE"
    assert row["CompteNum"] == "707"
    assert row["Credit"] == "1200,00"
    assert row["Debit"] == "0,00"
    assert row["EcritureLib"] == "Vente janvier"
    assert row["PieceRef"] == "FA-001"


def test_export_ascii_structure():
    raw = exporter.export_ascii(_data()).decode("utf-8")
    lines = raw.strip().split("\n")
    assert lines[0] == "date;journal;compte;libelle;debit;credit"
    assert "2026-01-15;VTE;707;Vente janvier;0.00;1200.00" in lines[1]


def test_export_ascii_sanitizes_libelle():
    raw = exporter.export_ascii(_data()).decode("utf-8")
    lines = raw.strip().split("\n")
    # le libellé avec ; et \n doit être nettoyé (pas de ; interne, pas de retour à la ligne)
    assert lines[3] == "2026-02-01;BQ;512;Chèque, émis à Fournisseur été;0.00;80.50"
    assert len(lines) == 4  # pas de ligne supplémentaire due au \n


def test_export_xls_is_zip():
    raw = exporter.export_xls(_data())
    assert raw[:2] == b"PK"  # signature ZIP/XLSX
    assert len(raw) > 1000


def test_export_xls_contains_data():
    from openpyxl import load_workbook
    import io

    wb = load_workbook(io.BytesIO(exporter.export_xls(_data())))
    ws = wb.active
    assert ws.title == "Écritures"
    assert ws.max_row == 4  # header + 3 lignes
    assert ws.cell(row=1, column=1).value == "Date"
    assert ws.cell(row=2, column=2).value == "VTE"


# --- Tests d'intégration des routes API ---


def test_export_routes_require_auth(client):
    for path in ("/api/export/fec", "/api/export/xls", "/api/export/ascii"):
        res = client.get(path)
        assert res.status_code == 401, path


def test_export_fec_route(auth_client):
    # crée d'abord un journal et un compte, puis une écriture
    auth_client.post("/api/sync", json={
        "schema_version": 11,
        "blocks": [
            {"op": "insert_journal", "key": "exp:j1", "data": {"code": "VTE", "libelle": "Ventes"}},
            {"op": "insert_compte", "key": "exp:c1", "data": {"numero": "707", "libelle": "Ventes"}},
        ],
    })
    res_sync = auth_client.post("/api/sync", json={
        "schema_version": 11,
        "blocks": [{
            "op": "insert_ecriture",
            "key": "exp:1",
            "data": {
                "date": "2026-03-10", "journal_id": 1, "compte_id": 1,
                "libelle": "Test export", "debit": 50.0, "credit": 0.0, "etat": "valide",
            },
        }],
    })
    assert res_sync.get_json()["result"]["errors"] == []
    res = auth_client.get("/api/export/fec")
    assert res.status_code == 200
    assert "attachment" in res.headers.get("Content-Disposition", "")
    text = res.data.decode("utf-8")
    assert "JournalCode" in text.split("\r\n")[0]
    assert "20260310" in text
    assert "50,00" in text


def test_export_xls_route(auth_client):
    res = auth_client.get("/api/export/xls")
    assert res.status_code == 200
    assert res.data[:2] == b"PK"
    assert "spreadsheetml" in res.headers.get("Content-Type", "")


def test_export_ascii_route(auth_client):
    res = auth_client.get("/api/export/ascii")
    assert res.status_code == 200
    text = res.data.decode("utf-8")
    assert text.startswith("date;journal;compte;libelle;debit;credit")
