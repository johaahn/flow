"""Test d'intégration du flux complet d'import FEC via l'API HTTP.

Scénario : inscription -> upload d'un FEC -> persistance vérifiée ->
re-import du même fichier (aucun doublon) -> import d'un second fichier
avec chevauchement -> liste des imports -> restauration d'un snapshot.
"""

import io

from tests.test_fec_xml import FEC_XML

FEC_COMPLET = (
    "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise\n"
    "AN|À nouveaux|1|20240101|101300|Capital social|||AN-2024|20240101|Reprise exercice 2024|50000,00|0,00||20240102||\n"
    "AN|À nouveaux|1|20240101|512000|Banque|||AN-2024|20240101|Reprise exercice 2024|0,00|50000,00||20240102||\n"
    "VTE|Ventes|2|20240315|707000|Ventes de marchandises|||FA-2024-001|20240315|Vente FA-2024-001|0,00|1200,00||20240316||\n"
    "VTE|Ventes|2|20240315|445710|TVA collectée|||FA-2024-001|20240315|Vente FA-2024-001|0,00|240,00||20240316||\n"
    "VTE|Ventes|2|20240315|411000|Clients|CLI001|Dupont SARL|FA-2024-001|20240315|Vente FA-2024-001|1440,00|0,00||20240316||\n"
    "ACH|Achats|3|20240401|606400|Fournitures de bureau|||CHQ-001|20240401|Chèque fournisseur|800,00|0,00||20240402||\n"
    "BQ|Banque|3|20240401|512000|Banque|||CHQ-001|20240401|Chèque fournisseur|0,00|800,00||20240402||\n"
).encode("utf-8")

# Second fichier : les 3 lignes de l'écriture VTE n°2 (doublons) + écriture BQ n°4 (nouveau).
FEC_PARTIEL = (
    "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise\n"
    "VTE|Ventes|2|20240315|707000|Ventes de marchandises|||FA-2024-001|20240315|Vente FA-2024-001|0,00|1200,00||20240316||\n"
    "VTE|Ventes|2|20240315|445710|TVA collectée|||FA-2024-001|20240315|Vente FA-2024-001|0,00|240,00||20240316||\n"
    "VTE|Ventes|2|20240315|411000|Clients|CLI001|Dupont SARL|FA-2024-001|20240315|Vente FA-2024-001|1440,00|0,00||20240316||\n"
    "BQ|Banque|4|20240510|606400|Fournitures de bureau|||CHQ-002|20240510|Chèque fournisseur 2|300,00|0,00||20240511||\n"
    "BQ|Banque|4|20240510|512000|Banque|||CHQ-002|20240510|Chèque fournisseur 2|0,00|300,00||20240511||\n"
).encode("utf-8")


def _upload(client, content, filename):
    return client.post(
        "/api/fec/import",
        data={"file": (io.BytesIO(content), filename)},
        content_type="multipart/form-data",
    )


def test_fec_integration_full_flow(client):
    client.post(
        "/register", json={"username": "integration@example.com", "password": "password1"}
    )

    # La page d'accueil expose l'onglet d'import FEC.
    page = client.get("/")
    assert page.status_code == 200
    assert "Import FEC".encode("utf-8") in page.data

    # 1er import : 7 lignes insérées, aucune erreur.
    res = _upload(client, FEC_COMPLET, "123456789FEC20241231.txt")
    assert res.status_code == 200
    body = res.get_json()
    assert body["ok"]
    assert body["result"] == {
        "lignes": 7,
        "inserees": 7,
        "doublons": 0,
        "erreurs": [],
        "journaux_crees": 4,
        "comptes_crees": 6,
    }

    # Persistance vérifiée via /api/db : conversions dates/montants effectuées.
    data = client.get("/api/db").get_json()["data"]
    assert len(data["ecritures"]) == 7
    vente = next(
        e for e in data["ecritures"] if e["piece_ref"] == "FA-2024-001" and e["credit"] == 1200.0
    )
    assert vente["date"] == "2024-03-15"
    assert vente["ecriture_num"] == "2"
    assert {j["code"] for j in data["journaux"]} == {"AN", "VTE", "ACH", "BQ"}
    assert {c["numero"] for c in data["comptes"]} == {
        "101300", "512000", "707000", "445710", "411000", "606400",
    }

    # 2e import du même fichier : 7 doublons, aucune nouvelle écriture.
    res = _upload(client, FEC_COMPLET, "123456789FEC20241231.txt")
    body = res.get_json()
    assert body["result"]["inserees"] == 0
    assert body["result"]["doublons"] == 7
    assert len(client.get("/api/db").get_json()["data"]["ecritures"]) == 7

    # 3e import avec chevauchement : seules les 2 nouvelles lignes sont insérées.
    res = _upload(client, FEC_PARTIEL, "123456789FEC20241231_part2.txt")
    body = res.get_json()
    assert body["result"]["lignes"] == 5
    assert body["result"]["inserees"] == 2
    assert body["result"]["doublons"] == 3
    assert body["result"]["comptes_crees"] == 0  # comptes déjà connus
    assert len(client.get("/api/db").get_json()["data"]["ecritures"]) == 9

    # Les deux fichiers importés sont tracés.
    imports = client.get("/api/fec/imports").get_json()["imports"]
    assert len(imports) == 3
    assert imports[0]["filename"] == "123456789FEC20241231_part2.txt"
    assert (imports[0]["nb_inserees"], imports[0]["nb_doublons"]) == (2, 3)

    # Un snapshot d'historique a été archivé avant chaque import.
    history = client.get("/api/history").get_json()["history"]
    fec_snapshots = [h for h in history if h["label"].startswith("Import FEC —")]
    assert len(fec_snapshots) == 3

    # La restauration du snapshot du 1er import ramène à l'état vide initial
    # (le plus ancien des snapshots portant ce libellé).
    first_snapshot = min(
        (h for h in fec_snapshots if h["label"] == "Import FEC — 123456789FEC20241231.txt"),
        key=lambda h: h["id"],
    )
    res = client.post(f"/api/restore/{first_snapshot['id']}")
    assert res.get_json()["ok"]
    assert len(client.get("/api/db").get_json()["data"]["ecritures"]) == 0


def test_fec_integration_xml_format(client):
    client.post(
        "/register", json={"username": "integration-xml@example.com", "password": "password1"}
    )
    res = _upload(client, FEC_XML, "123456789FEC20241231.xml")
    body = res.get_json()
    assert res.status_code == 200
    assert body["ok"]
    assert body["result"]["inserees"] == 2
    assert body["result"]["doublons"] == 0
    data = client.get("/api/db").get_json()["data"]
    assert len(data["ecritures"]) == 2
    assert all(e["date"] == "2024-03-15" for e in data["ecritures"])
    imports = client.get("/api/fec/imports").get_json()["imports"]
    assert imports[0]["filename"] == "123456789FEC20241231.xml"
