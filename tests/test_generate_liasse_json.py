"""Test hors ligne du générateur de specs JSON depuis une notice DGFiP (fixture)."""
import importlib.util
import json
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1] / "tools"
spec = importlib.util.spec_from_file_location("generate_liasse_json", TOOLS / "generate_liasse_json.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

FIX = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "teledec"

NOTICE_MD = """
| AA | Capital souscrit non appelé | montant |
| AB | Frais d'établissement | montant |
| FL | Résultat de l'exercice (bénéfice) | montant |
"""


def test_extract_cases_markdown():
    cases = mod.extract_cases(NOTICE_MD)
    codes = [c["code"] for c in cases]
    assert codes == ["AA", "AB", "FL"]
    assert cases[2]["label"].startswith("Résultat")


def test_build_spec_from_official_notice_fixture():
    text = (FIX / "notices" / "2065-2026.md").read_text(encoding="utf-8")
    spec = mod.build_spec(text, "2065", 2026, "2065-SD — Déclaration de résultat IS", "zones_formulaires", "liasse")
    assert spec["id"] == "2065" and spec["millesime"] == 2026
    assert spec["source"].startswith("DGFiP")
    assert spec["bloc"] == "zones_formulaires"


def test_main_writes_json(tmp_path):
    src = tmp_path / "notice.md"
    src.write_text(NOTICE_MD, encoding="utf-8")
    out = tmp_path / "2050-2026.json"
    rc = mod.main([str(src), "--id", "2050", "--millesime", "2026", "--out", str(out)])
    assert rc == 0
    data = json.loads(out.read_text(encoding="utf-8"))
    assert [c["code"] for c in data["cases"]] == ["AA", "AB", "FL"]
