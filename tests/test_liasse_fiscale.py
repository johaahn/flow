"""EF-30 : liasse fiscale éditable par type de société + gestion des exercices.

Côté serveur : métadonnées cerfa (types de société) + passerelle EDI scoping
client. L'édition des cases et la sauvegarde par exercice sont client-side
(sous-onglet « Liasse fiscale »), transportées dans le blob chiffré.
"""

import os

ROOT = os.path.join(os.path.dirname(__file__), "..")


def test_types_societe_metadonnees(client):
    r = client.get("/api/cerfa/types-societe")
    codes = {t["code"] for t in r.get_json()["types"]}
    assert {"SCI_IR", "SCI_IS", "SAS_IS"} <= codes


def test_type_societe_validation_client(app, auth_client):
    """Le type de société d'un client est validé (SCI_IR/SCI_IS/SAS_IS)."""
    c = auth_client
    cab = c.post("/api/cabinets", json={"nom": "Cab"}).get_json()
    cl = c.post(f"/api/cabinets/{cab['cabinet_id']}/clients",
                json={"type_societe": "SAS_IS"}).get_json()
    assert cl["ok"] is True
    r = c.post(f"/api/clients/{cl['client_id']}/update", json={"type_societe": "XXX"})
    assert r.status_code == 400
    r = c.post(f"/api/clients/{cl['client_id']}/update", json={"type_societe": "SCI_IR"})
    assert r.status_code == 200


def test_liasse_fiscale_transmettre_teledec_non_configure(client_ctx):
    c, H = client_ctx[0], client_ctx[1]
    r = c.post("/api/cerfa/liasse_fiscale/transmettre", json={"xml": "<liasse/>"}, headers=H)
    assert r.status_code == 502
    assert r.get_json()["teledec_configured"] is False


def test_sous_onglet_liasse_fiscale_client():
    with open(os.path.join(ROOT, "app/templates/index.html"), encoding="utf-8") as f:
        html = f.read()
    assert 'id="subtab-liasse"' in html
    assert 'id="dl-liasse-fiscale-xml"' in html
