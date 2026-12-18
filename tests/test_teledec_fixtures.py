"""Fixtures notices (DGFiP) vs schémas JSON TELEDEC — cross-validation V-TDC-14, hors ligne."""
import json
import re
from pathlib import Path

FIX = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "teledec"


def _notice_cases(path: Path) -> dict[str, str]:
    """Extrait les cases d'une fixture de notice (table markdown | Case | Libellé | Type |)."""
    cases = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"\|\s*([0-9A-Z]{1,3})\s*\|\s*(.+?)\s*\|", line)
        if m:
            cases[m.group(1)] = m.group(2)
    return cases


def test_notice_fixture_cases_present():
    cases = _notice_cases(FIX / "notices" / "2065-2026.md")
    assert cases["1A"] == "Bénéfice comptable de l'exercice"
    assert len(cases) >= 10


def test_schema_fixture_is_draft07():
    schema = json.loads((FIX / "schemas" / "2065-2026.json").read_text(encoding="utf-8"))
    assert schema["$schema"].endswith("draft-07/schema#")
    assert "HA_2065" in schema["properties"]


def test_cross_validation_notice_vs_schema():
    """V-TDC-14 : écart notice/schema détecté (ici la notice a des cases hors schéma fixture)."""
    notice = _notice_cases(FIX / "notices" / "2065-2026.md")
    schema = json.loads((FIX / "schemas" / "2065-2026.json").read_text(encoding="utf-8"))
    schema_zones = {k.removesuffix("_2065") for k in schema["properties"]}
    missing_in_schema = sorted(set(notice) - schema_zones)
    assert "1A" in missing_in_schema  # la fixture schema ne couvre qu'un extrait
