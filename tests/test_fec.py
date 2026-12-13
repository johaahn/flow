import io

FEC_PIPE = (
    "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise\n"
    "VTE|Ventes|1|20250115|707|Ventes de marchandises|||FA-001|20250115|Vente janvier|1200,00|0,00||20250116||\n"
    "VTE|Ventes|1|20250115|512|Banque|||FA-001|20250115|Vente janvier|0,00|1200,00||20250116||\n"
    "ACH|Achats|2|20250120|601|Achats de marchandises|||FA-002|20250120|Achat janvier|350,50|0,00||20250121||\n"
).encode("utf-8")

FEC_TAB = (
    "JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise\n"
    "BQ\tBanque\t3\t20250201\t512\tBanque\t\t\tCHQ-9\t20250201\tChèque émis à Fournisseur été\t80,00\t0,00\t\t20250202\t\t\n"
).encode("utf-8")


def _upload(client, content, filename="123456789FEC20251231.txt"):
    return client.post(
        "/api/fec/import",
        data={"file": (io.BytesIO(content), filename)},
        content_type="multipart/form-data",
    )


def test_fec_requires_auth(client):
    res = client.post(
        "/api/fec/import",
        data={"file": (io.BytesIO(FEC_PIPE), "fec.txt")},
        content_type="multipart/form-data",
    )
    assert res.status_code == 401
    res = client.get("/api/fec/imports")
    assert res.status_code == 401


def test_fec_import_no_file(auth_client):
    res = auth_client.post("/api/fec/import", data={})
    assert res.status_code == 400


def test_fec_import_bad_header(auth_client):
    bad = b"Foo|Bar\n1|2\n"
    res = _upload(auth_client, bad)
    assert res.status_code == 400
    assert "En-tête non conforme" in res.get_json()["error"]


def test_fec_import_inserts_and_converts(auth_client):
    res = _upload(auth_client, FEC_PIPE)
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["lignes"] == 3
    assert body["result"]["inserees"] == 3
    assert body["result"]["doublons"] == 0
    assert body["result"]["erreurs"] == []
    assert body["result"]["journaux_crees"] == 2
    assert body["result"]["comptes_crees"] == 3

    data = body["data"]
    assert {j["code"] for j in data["journaux"]} == {"VTE", "ACH"}
    assert {c["numero"] for c in data["comptes"]} == {"707", "512", "601"}
    ecritures = sorted(data["ecritures"], key=lambda e: (e["compte_id"], e["debit"]))
    assert len(ecritures) == 3
    vente = next(e for e in ecritures if e["libelle"] == "Vente janvier" and e["credit"] == 1200.0)
    assert vente["date"] == "2025-01-15"
    assert vente["ecriture_num"] == "1"
    assert vente["piece_ref"] == "FA-001"


def test_fec_import_is_idempotent_no_duplicates(auth_client):
    first = _upload(auth_client, FEC_PIPE).get_json()
    assert first["result"]["inserees"] == 3
    second = _upload(auth_client, FEC_PIPE, filename="123456789FEC20251231_copy.txt").get_json()
    assert second["ok"]
    assert second["result"]["inserees"] == 0
    assert second["result"]["doublons"] == 3
    assert len(second["data"]["ecritures"]) == 3


def test_fec_import_tab_separator_and_utf8(auth_client):
    res = _upload(auth_client, FEC_TAB)
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["inserees"] == 1
    ecriture = body["data"]["ecritures"][0]
    assert ecriture["libelle"] == "Chèque émis à Fournisseur été"
    assert ecriture["debit"] == 80.0
    assert ecriture["date"] == "2025-02-01"


def test_fec_imports_list(auth_client):
    _upload(auth_client, FEC_PIPE)
    _upload(auth_client, FEC_PIPE, filename="autre.txt")
    res = auth_client.get("/api/fec/imports")
    body = res.get_json()
    assert body["ok"]
    assert len(body["imports"]) == 2
    assert body["imports"][0]["filename"] == "autre.txt"
    assert body["imports"][0]["nb_inserees"] == 0
    assert body["imports"][0]["nb_doublons"] == 3


def test_fec_import_bad_row_reported_not_fatal(auth_client):
    content = FEC_PIPE.decode("utf-8") + (
        "VTE|Ventes|9|20259999|707|Ventes|||X|20250101|Date invalide|10,00|0,00||||\n"
    )
    res = _upload(auth_client, content.encode("utf-8"))
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["inserees"] == 3
    assert body["result"]["erreurs"]
    assert "Ligne 5" in body["result"]["erreurs"][0]
