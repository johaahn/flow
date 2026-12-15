"""EF-30 : liasse fiscale éditable par type de société + gestion des exercices.

Côté serveur : métadonnées cerfa (types de société) + passerelle EDI. L'édition
des cases et la sauvegarde par exercice sont client-side (sous-onglet « Liasse
fiscale »), transportées dans le blob chiffré.
"""

import os

ROOT = os.path.join(os.path.dirname(__file__), "..")


def test_types_societe_metadonnees(auth_client):
    r = auth_client.get("/api/cerfa/types-societe")
    codes = {t["code"] for t in r.get_json()["types"]}
    assert {"SCI_IR", "SCI_IS", "SAS_IS"} <= codes


def test_type_societe_validation_admin(auth_client):
    r = auth_client.post("/api/users/jui@example.com/update", json={"type_societe": "SAS_IS"})
    assert r.status_code == 200
    r = auth_client.post("/api/users/jui@example.com/update", json={"type_societe": "XXX"})
    assert r.status_code == 400


def test_liasse_fiscale_transmettre_teledec_non_configure(auth_client):
    r = auth_client.post("/api/cerfa/liasse_fiscale/transmettre", json={"xml": "<liasse/>"})
    assert r.status_code == 502
    assert r.get_json()["teledec_configured"] is False


def test_sous_onglet_liasse_fiscale_client():
    with open(os.path.join(ROOT, "app/templates/index.html"), encoding="utf-8") as f:
        html = f.read()
    assert 'id="subtab-liasse"' in html
    assert 'id="dl-liasse-fiscale-xml"' in html
