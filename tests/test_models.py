"""EF-25 : téléchargement des poids LLM/OCR à la première exécution + avancement."""

import time

import app.models as models_mod


def test_etat_initial_not_downloaded(auth_client):
    body = auth_client.get("/api/models").get_json()
    assert body["ok"]
    names = {m["name"] for m in body["models"]}
    assert names == {"llm", "ocr"}
    for m in body["models"]:
        assert m["status"] == "not_downloaded"
        assert m["percent"] == 0


def test_download_avec_progression(auth_client, app, monkeypatch):
    data_dir = app.config["DATA_DIR"]
    progressions = []

    def fake_fetch(url, dest, on_progress):
        # simule 4 chunks de 25 unités sur un total de 100
        for i in range(1, 5):
            on_progress(i * 25, 100)
        progressions.append(100)
        return 100

    monkeypatch.setattr(models_mod, "_fetch_file", fake_fetch)
    res = models_mod.download_model(data_dir, "llm")
    assert res["ok"] and res["percent"] == 100
    status = {m["name"]: m for m in models_mod.get_models_status(data_dir)}
    assert status["llm"]["status"] == "ready"
    assert status["llm"]["percent"] == 100
    assert progressions == [100]


def test_double_lancement_ignore(auth_client, app, monkeypatch):
    data_dir = app.config["DATA_DIR"]

    def fake_fetch(url, dest, on_progress):
        on_progress(10, 100)
        time.sleep(0.2)  # téléchargement en cours
        on_progress(100, 100)
        return 100

    monkeypatch.setattr(models_mod, "_fetch_file", fake_fetch)
    r1 = models_mod.start_download(data_dir, "ocr")
    assert r1["ok"] and r1["ignored"] is False
    r2 = models_mod.start_download(data_dir, "ocr")  # déjà en cours
    assert r2["ignored"] is True
    for _ in range(50):
        st = {m["name"]: m for m in models_mod.get_models_status(data_dir)}["ocr"]
        if st["status"] == "ready":
            break
        time.sleep(0.05)
    assert st["status"] == "ready"


def test_echec_reseau_passe_en_error(auth_client, app, monkeypatch):
    data_dir = app.config["DATA_DIR"]

    def fake_fetch(url, dest, on_progress):
        raise OSError("réseau indisponible")

    monkeypatch.setattr(models_mod, "_fetch_file", fake_fetch)
    res = models_mod.download_model(data_dir, "llm")
    assert res["ok"] is False
    st = {m["name"]: m for m in models_mod.get_models_status(data_dir)}["llm"]
    assert st["status"] == "error"
    assert "réseau" in st["error"]
    # relançable : repasse en not_downloaded puis retente
    r = models_mod.start_download(data_dir, "llm")
    assert r["ok"] is True


def test_modele_inconnu(auth_client):
    res = auth_client.post("/api/models/inconnu/download")
    assert res.get_json()["ok"] is False


def test_endpoint_download_lance(auth_client):
    res = auth_client.post("/api/models/llm/download")
    body = res.get_json()
    assert body["ok"] in (True,)
