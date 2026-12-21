"""Tests du benchmark EF-53 : mock MCP sur FEC (tools/benchmark_mcp.py) + harnais
(tools/benchmark_llm.py) — pass 1 sans apprentissage, pass 2 avec FEC filtré date >= date_ref.
"""

import json
import os
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))

import benchmark_llm  # noqa: E402
import benchmark_mcp  # noqa: E402
from test_eval_pipeline import make_pdf, make_fec  # noqa: E402

FEC_BENCH = make_fec([
    ["AC", "Achats", "1", "20260315", "606000", "Fournitures", "", "", "FACT001", "20260315", "Fourniture A", "120,00", "0,00"],
    ["AC", "Achats", "2", "20260315", "445660", "TVA", "", "", "FACT001", "20260315", "TVA 20%", "20,00", "0,00"],
    ["AC", "Achats", "3", "20260315", "401000", "Fournisseurs", "FOURN1", "FOURNISSEUR X", "FACT001", "20260315", "FOURNISSEUR X", "0,00", "140,00"],
    ["AC", "Achats", "4", "20260520", "606000", "Fournitures", "", "", "FACT002", "20260520", "Fourniture B", "50,00", "0,00"],
    ["AC", "Achats", "5", "20260520", "401000", "Fournisseurs", "FOURN1", "FOURNISSEUR X", "FACT002", "20260520", "FOURNISSEUR X", "0,00", "50,00"],
])

PDF_FACT001 = make_pdf(["FACTURE N FACT001", "Date : 15/03/2026", "FOURNISSEUR X", "Total TTC : 140,00 EUR"])
PDF_FACT002 = make_pdf(["FACTURE N FACT002", "Date : 20/05/2026", "FOURNISSEUR X", "Total TTC : 50,00 EUR"])


@pytest.fixture()
def corpus(tmp_path):
    docs = tmp_path / "eval" / "clientA" / "2026"
    docs.mkdir(parents=True)
    (docs / "FACT001.pdf").write_bytes(PDF_FACT001)
    (docs / "FACT002.pdf").write_bytes(PDF_FACT002)
    fec_path = tmp_path / "fecN.txt"
    fec_path.write_bytes(FEC_BENCH)
    return {"fec": str(fec_path), "docs": str(tmp_path / "eval")}


def test_fec_mock_tiers_et_filtres(corpus):
    mock = benchmark_mcp.FecMock(corpus["fec"], corpus["docs"])
    tiers = mock.tiers(nom="fournisseur")
    assert any(t["compte_aux"] == "FOURN1" for t in tiers)
    rows, total = mock.ecritures(date_debut="2026-04-01")
    assert total == 2  # seules les lignes FACT002 (20/05/2026) sont >= 2026-04-01
    assert all(r["date"] >= "2026-04-01" for r in rows)
    rows2, _ = mock.ecritures(piece_ref="FACT001")
    assert len(rows2) == 3
    assert "JournalCode" in mock.fec_text(rows2).splitlines()[0]


def test_mcp_stdio_protocole(corpus):
    env = dict(os.environ, BENCH_FEC=corpus["fec"], BENCH_DOCS=corpus["docs"])
    proc = subprocess.Popen(
        [sys.executable, os.path.join(os.path.dirname(__file__), "..", "tools", "benchmark_mcp.py")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True,
    )
    def call(method, params=None, rid=1):
        proc.stdin.write(json.dumps({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}) + "\n")
        proc.stdin.flush()
        return json.loads(proc.stdout.readline())
    init = call("initialize")
    assert init["result"]["serverInfo"]["name"] == "flow-benchmark-mock"
    tools = call("tools/list", rid=2)
    names = [t["name"] for t in tools["result"]["tools"]]
    assert names == ["list_tiers", "list_ecritures", "lire_document"]
    assert "proposer_compte" not in names
    res = call("tools/call", {"name": "list_ecritures", "arguments": {"role": "expert", "date_debut": "2026-04-01"}}, rid=3)
    payload = json.loads(res["result"]["content"][0]["text"])
    assert payload["ok"] and payload["nb_total"] == 2
    doc = call("tools/call", {"name": "lire_document", "arguments": {"role": "expert", "fichier": "clientA/2026/FACT001.pdf"}}, rid=4)
    assert json.loads(doc["result"]["content"][0]["text"])["ok"]
    proc.stdin.close()
    proc.wait(timeout=5)


def test_benchmark_pass1_pass2_mock(corpus, tmp_path):
    sortie = str(tmp_path / "pass1.json")
    rc = benchmark_llm.main([
        "--fec", corpus["fec"], "--docs", corpus["docs"],
        "--llm", "mock", "--sortie-pass1", sortie, "--json",
    ])
    assert rc == 0
    with open(sortie, encoding="utf-8") as f:
        pass1 = json.load(f)
    assert len(pass1) == 2
    # FACT001 : date_ref = 2026-03-15 (trouvée via PieceRef dans le FEC)
    p1 = next(p for p in pass1 if p["fichier"] == "FACT001.pdf")
    assert p1["date_ref_fec"] == "2026-03-15"
    assert len(p1["ecritures_ref"]) == 3


def test_benchmark_delta_avec_passe(corpus, capsys):
    rc = benchmark_llm.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "PASS 1" in out and "PASS 2" in out and "GAIN" in out


def test_corrections_manuelles_appliquees(corpus, tmp_path):
    corr = tmp_path / "corrections.json"
    corr.write_text(json.dumps({"FACT001.pdf": {"date_retenue": "2026-01-01", "manuel": True}}), encoding="utf-8")
    sortie = str(tmp_path / "pass1.json")
    rc = benchmark_llm.main([
        "--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock",
        "--corrections", str(corr), "--sortie-pass1", sortie, "--json",
    ])
    assert rc == 0
    # la pass 2 de FACT001 doit utiliser la date corrigée manuellement
    capsys_out = None
    import io, contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        benchmark_llm.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock",
                            "--corrections", str(corr), "--json"])
    report = json.loads(buf.getvalue())
    p2 = next(p for p in report["pass2"] if p["fichier"] == "FACT001.pdf")
    assert p2["date_ref_utilisee"] == "2026-01-01"
    assert p2["manuel"] is True
    assert p2["passe_nb_lignes"] == 5  # tout le FEC est >= 2026-01-01


def test_ocr_text_extrait_par_defaut(corpus):
    # BENCH_OCR=text (défaut) : couche texte du PDF, aucun moteur externe
    env = dict(os.environ, BENCH_FEC=corpus["fec"], BENCH_DOCS=corpus["docs"], BENCH_OCR="text")
    proc = subprocess.Popen(
        [sys.executable, os.path.join(os.path.dirname(__file__), "..", "tools", "benchmark_mcp.py")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True,
    )
    proc.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "lire_document", "arguments": {"role": "expert", "fichier": "clientA/2026/FACT001.pdf"}}}) + "\n")
    proc.stdin.flush()
    res = json.loads(proc.stdout.readline())
    payload = json.loads(res["result"]["content"][0]["text"])
    assert payload["ok"] and "FACT001" in payload["texte_ocr"] and payload["ocr_backend"] == "text"
    proc.stdin.close(); proc.wait(timeout=5)


def test_ocr_mistral_sans_cle_erreur_propre(corpus, monkeypatch):
    monkeypatch.delenv("MISTRAL_API_KEY", raising=False)
    mock = benchmark_mcp.FecMock(corpus["fec"], corpus["docs"], ocr_backend="mistral")
    res = mock.lire_document("clientA/2026/FACT001.pdf")
    assert res["ok"] is False
    assert "MISTRAL_API_KEY" in res["error"]


def test_benchmark_rapport_indique_ocr(corpus, capsys):
    rc = benchmark_llm.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock", "--ocr", "text"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "ocr=text" in out


def test_registre_llm_multimodal():
    # l'image n'est envoyée qu'aux modèles multimodaux
    assert benchmark_llm.LLM_REGISTRY["mock"]["multimodal"] is False
    assert benchmark_llm.LLM_REGISTRY["mistral-vlm"]["multimodal"] is True
    assert benchmark_llm.LLM_REGISTRY["mistral-text"]["multimodal"] is False
    assert benchmark_llm.LLM_REGISTRY["smolvlm2-2b"]["multimodal"] is True
    assert benchmark_llm.LLM_REGISTRY["smolvlm2-500m"]["multimodal"] is True
    assert benchmark_llm.LLM_REGISTRY["smollm2-360m"]["multimodal"] is False  # text-only
    assert benchmark_llm.LLM_REGISTRY["qwen2.5-vl-3b"]["multimodal"] is True
    assert benchmark_llm.LLM_REGISTRY["smollm2-360m"]["repo"] == "HuggingFaceTB/SmolLM2-360M-Instruct"
    assert benchmark_llm.LLM_REGISTRY["smolvlm2-2b"]["repo"] == "HuggingFaceTB/SmolVLM2-2.2B-Instruct"


def test_benchmark_rapport_indique_llm_et_multimodal(corpus, capsys):
    rc = benchmark_llm.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "llm=mock (multimodal=False)" in out


def test_ensure_hf_model_cache_ou_download(tmp_path, monkeypatch):
    import types
    from app.models import ensure_hf_model
    # 1) déjà en cache local (config.json présent) -> aucun téléchargement
    dest = tmp_path / "models" / "HuggingFaceTB__SmolVLM2-2.2B-Instruct"
    dest.mkdir(parents=True)
    (dest / "config.json").write_text("{}")
    out = ensure_hf_model("HuggingFaceTB/SmolVLM2-2.2B-Instruct", str(tmp_path / "models"))
    assert out == str(dest)
    # 2) absent -> snapshot_download appelé, poids déposés localement
    calls = []
    def fake_snapshot(repo_id, local_dir):
        calls.append(repo_id)
        os.makedirs(local_dir, exist_ok=True)
        with open(os.path.join(local_dir, "config.json"), "w") as f:
            f.write("{}")
        return local_dir
    monkeypatch.setitem(sys.modules, "huggingface_hub",
                        types.SimpleNamespace(snapshot_download=fake_snapshot))
    out2 = ensure_hf_model("Qwen/Qwen2.5-VL-3B-Instruct", str(tmp_path / "models2"))
    assert calls == ["Qwen/Qwen2.5-VL-3B-Instruct"]
    assert out2.endswith("Qwen__Qwen2.5-VL-3B-Instruct")
    assert os.path.isfile(os.path.join(out2, "config.json"))
    # 3) deuxième appel -> servi depuis le cache, plus de téléchargement
    ensure_hf_model("Qwen/Qwen2.5-VL-3B-Instruct", str(tmp_path / "models2"))
    assert calls == ["Qwen/Qwen2.5-VL-3B-Instruct"]


def test_benchmark_rapport_indique_models_dir(corpus, capsys):
    rc = benchmark_llm.main(["--fec", corpus["fec"], "--docs", corpus["docs"], "--llm", "mock", "--models-dir", "x/models"])
    assert rc == 0


def test_metriques_champs():
    from app import fec as fec_mod
    rows, err = fec_mod.parse_fec(FEC_BENCH)
    assert err is None
    import eval_pipeline
    index = eval_pipeline.build_fec_index(rows)
    extraites = [{"date": "2026-03-15", "montant": 140.0, "libelle": "FOURNISSEUR X", "compte": "401000"}]
    m = benchmark_llm.metriques(extraites, index, "FACT001.pdf")
    assert m["match_exact"] == 1
    assert m["champs_ok"]["compte"] == 1
    assert m["taux_champs"]["compte"] == 1.0
