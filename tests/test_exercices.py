"""EF-7 / EF-30 (côté serveur) : la gestion des exercices est client-side.

Le serveur n'expose aucune route /api/exercices* ; les exercices vivent dans le
blob chiffré. On vérifie l'absence de route en clair et la présence de la vue
client (grille exercices + bornes de dates).
"""

import os

ROOT = os.path.join(os.path.dirname(__file__), "..")


def test_aucune_route_exercices_serveur(auth_client):
    assert auth_client.get("/api/exercices").status_code == 404
    r = auth_client.post("/api/exercices/creer",
                         json={"date_debut": "2026-01-01", "date_fin": "2026-12-31"})
    assert r.status_code == 404


def test_vue_exercices_client(auth_client):
    with open(os.path.join(ROOT, "app/templates/index.html"), encoding="utf-8") as f:
        html = f.read()
    assert 'id="panel-exercices"' in html
    with open(os.path.join(ROOT, "app/static/js/main.js"), encoding="utf-8") as f:
        js = f.read()
    assert "renderExercicesTable" in js
    assert "date_debut" in js and "date_fin" in js  # validation des bornes côté client
