"""EF-13 / EF-14 : le serveur n'expose plus de route de traitement en clair
(les calculs Bilan/IS/TVA sont faits côté client) ; il reste la passerelle
cerfa/EDI Teledec (zéro rétention, scoping client par paire de tokens)
et le proxy liasse PDF->XML.
"""


def test_routes_traitement_en_clair_supprimees(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    for route in ("/api/traitement/is", "/api/traitement/tva",
                  "/api/traitement/grand-livre", "/api/traitement/compte-de-resultat",
                  "/api/traitement/plaquette"):
        assert c.get(route, headers=H).status_code == 404, route


def test_cerfa_types_societe(client):
    r = client.get("/api/cerfa/types-societe")
    assert r.status_code == 200
    codes = {t["code"] for t in r.get_json()["types"]}
    assert codes == {"SCI_IR", "SCI_IS", "SAS_IS"}


def test_cerfa_transmettre_sans_xml_400(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/cerfa/is/transmettre", json={}, headers=H)
    assert r.status_code == 400


def test_cerfa_transmettre_teledec_non_configure_502(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/cerfa/is/transmettre", json={"xml": "<liasse/>"}, headers=H)
    assert r.status_code == 502
    assert r.get_json()["teledec_configured"] is False


def test_cerfa_transmissions_liste_vide(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.get("/api/cerfa/transmissions", headers=H)
    assert r.status_code == 200
    assert r.get_json()["transmissions"] == []


def test_liasse_pdf_to_xml_sans_fichier_400(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/liasse/pdf-to-xml", headers=H)
    assert r.status_code == 400
