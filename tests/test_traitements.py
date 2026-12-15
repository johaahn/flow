"""EF-13 / EF-14 : le serveur n'expose plus de route de traitement en clair
(les calculs Bilan/IS/TVA sont faits côté client) ; il reste la passerelle
cerfa/EDI Teledec (zéro rétention) et le proxy liasse PDF->XML.
"""


def test_routes_traitement_en_clair_supprimees(auth_client):
    for route in ("/api/traitement/is", "/api/traitement/tva",
                  "/api/traitement/grand-livre", "/api/traitement/compte-de-resultat",
                  "/api/traitement/plaquette"):
        assert auth_client.get(route).status_code == 404, route


def test_cerfa_types_societe(auth_client):
    r = auth_client.get("/api/cerfa/types-societe")
    assert r.status_code == 200
    codes = {t["code"] for t in r.get_json()["types"]}
    assert codes == {"SCI_IR", "SCI_IS", "SAS_IS"}


def test_cerfa_transmettre_sans_xml_400(auth_client):
    r = auth_client.post("/api/cerfa/is/transmettre", json={})
    assert r.status_code == 400


def test_cerfa_transmettre_teledec_non_configure_502(auth_client):
    r = auth_client.post("/api/cerfa/is/transmettre", json={"xml": "<liasse/>"})
    assert r.status_code == 502
    assert r.get_json()["teledec_configured"] is False


def test_cerfa_transmissions_liste_vide(auth_client):
    r = auth_client.get("/api/cerfa/transmissions")
    assert r.status_code == 200
    assert r.get_json()["transmissions"] == []


def test_liasse_pdf_to_xml_sans_fichier_400(auth_client):
    r = auth_client.post("/api/liasse/pdf-to-xml")
    assert r.status_code == 400
