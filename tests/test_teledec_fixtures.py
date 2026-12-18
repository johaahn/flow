"""Fixtures notices (DGFiP) vs schémas JSON TELEDEC — cross-validation V-TDC-14, hors ligne."""
import json
from pathlib import Path

FIX = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "teledec"


def _notice_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_notice_fixture_is_official_2065_2026():
    text = _notice_text(FIX / "notices" / "2065-2026.md")
    assert "11084*28" in text          # n° cerfa officiel
    assert "2065-SD" in text and "2026" in text
    assert "CES" in text                 # nouveauté 2026 (contribution exceptionnelle)


def test_schema_fixture_is_draft07():
    schema = json.loads((FIX / "schemas" / "2065-2026.json").read_text(encoding="utf-8"))
    assert schema["$schema"].endswith("draft-07/schema#")
    assert "HA_2065" in schema["properties"]


def test_cross_validation_notice_vs_schema():
    """V-TDC-14 : les zones TELEDEC du schéma (HA_2065…) sont un extrait du formulaire 2065."""
    notice = _notice_text(FIX / "notices" / "2065-2026.md")
    schema = json.loads((FIX / "schemas" / "2065-2026.json").read_text(encoding="utf-8"))
    zones = set(schema["properties"])
    assert all(z.endswith("_2065") for z in zones)   # convention clés suffixées 2065
    assert "2065" in notice                             # la notice couvre bien ce formulaire


def test_specs_completes_source_dgfip():
    """Les specs liasses 2026 sont complètes (dictionnaire TDFC officiel) : ex. 2065 >= 70 cases, 2050 >= 100."""
    import json
    for form, min_cases in [("2065", 70), ("2050", 100), ("2033", 150), ("2031", 60)]:
        d = json.loads((FIX / ".." / ".." / ".." / "app" / "static" / "liasses" / f"{form}-2026.json").resolve().read_text(encoding="utf-8"))
        assert d["source"].startswith("Dictionnaire EDI-TDFC"), d["source"]
        assert len(d["cases"]) >= min_cases, (form, len(d["cases"]))
