"""EF-25 : état et téléchargement des poids des modèles locaux (LLM/OCR).

Téléchargement simulé (fetch bouchonné) : progression 0..100 puis état ready ;
modèle inconnu -> erreur ; état initial not_downloaded.
"""

import os

from app import models


def test_etat_initial_not_downloaded(tmp_path):
    status = models.get_models_status(str(tmp_path))
    assert {m["name"] for m in status} == {"llm", "ocr"}
    assert all(m["status"] == "not_downloaded" and m["percent"] == 0 for m in status)


def test_modele_inconnu_refuse(tmp_path):
    r = models.download_model(str(tmp_path), "inconnu")
    assert r["ok"] is False
    assert "inconnu" in r["error"]


def test_download_simule_ready_100(tmp_path, monkeypatch):
    def fake_fetch(url, dest, on_progress):
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(b"x" * 2048)
        on_progress(2048, 2048)
        return 2048

    monkeypatch.setattr(models, "_fetch_file", fake_fetch)
    r = models.download_model(str(tmp_path), "llm")
    assert r["ok"] is True and r["status"] == "ready" and r["percent"] == 100
    status = {m["name"]: m for m in models.get_models_status(str(tmp_path))}
    assert status["llm"]["status"] == "ready"
    assert status["llm"]["percent"] == 100


def test_download_echec_etat_error(tmp_path, monkeypatch):
    def fake_fetch_fail(url, dest, on_progress):
        raise OSError("réseau coupé")

    monkeypatch.setattr(models, "_fetch_file", fake_fetch_fail)
    r = models.download_model(str(tmp_path), "ocr")
    assert r["ok"] is False
    status = {m["name"]: m for m in models.get_models_status(str(tmp_path))}
    assert status["ocr"]["status"] == "error"
    assert "réseau" in status["ocr"]["error"]
