"""Module dédié au relevé bancaire : parsing des lignes, apprentissage
(libellé normalisé -> compte) et proposition probabiliste de compte."""

import re
import sqlite3
import unicodedata

#ligne de relevé : 15/03/2026 LIBELLE DU PAIEMENT -1 240,00 EUR
LIGNE_RE = re.compile(
    r"(\d{2})[./](\d{2})[./](\d{4})\s+(.+?)\s+(-)?([\d\s]+),(\d{2})\s*(?:EUR)?\s*$",
    re.M,
)


def label_norm(s: str) -> str:
    return (
        unicodedata.normalize("NFKD", s or "")
        .encode("ascii", "ignore")
        .decode()
        .lower()
        .strip()
    )


def parse_releve(text: str) -> list[dict]:
    lignes = []
    for m in LIGNE_RE.finditer(text):
        d, mo, y = m.group(1), m.group(2), m.group(3)
        montant = float(m.group(6).replace(" ", "") + "." + m.group(7))
        if m.group(5) == "-":
            montant = -montant
        lignes.append(
            {"date": f"{y}-{mo}-{d}", "libelle": m.group(4).strip(), "montant": montant}
        )
    return lignes


def parse_releve_auto(text: str, type_document: str = "") -> list[dict]:
    """Regex d'abord (déterministe) ; si le texte OCR est trop bruité, raffinage par LLM (BQ-7)."""
    lignes = parse_releve(text)
    if lignes:
        return lignes
    from app.llm import LlmUnavailable, refine_with_llm

    try:
        return refine_with_llm(text, type_document)
    except LlmUnavailable:
        return []


def proposer_compte(conn: sqlite3.Connection, label: str) -> tuple[int | None, float]:
    """Compte proposé le plus vraisemblable pour un libellé, avec sa confiance (0..1).

    Apprentissage : fréquence des validations passées pour ce libellé normalisé,
    sinon correspondance floue (sous-chaîne) sur les libellés appris.
    """
    norm = label_norm(label)
    row = conn.execute(
        """SELECT compte_id, nb,
                  (SELECT SUM(nb) FROM apprentissage a2 WHERE a2.label_norm = a.label_norm) AS total
           FROM apprentissage a WHERE label_norm = ? ORDER BY nb DESC, updated_at DESC LIMIT 1""",
        (norm,),
    ).fetchone()
    if row and row[2]:
        return row[0], min(1.0, row[1] / row[2])
    row = conn.execute(
        """SELECT compte_id, SUM(nb) AS nb, SUM(nb) AS total
           FROM apprentissage
           WHERE ? LIKE '%' || label_norm || '%' OR label_norm LIKE '%' || ? || '%'
           GROUP BY compte_id ORDER BY nb DESC LIMIT 1""",
        (norm, norm),
    ).fetchone()
    if row:
        total = conn.execute("SELECT SUM(nb) FROM apprentissage").fetchone()[0] or 1
        return row[0], min(1.0, row[1] / total)
    return None, 0.0


def enregistrer_apprentissage(conn: sqlite3.Connection, label: str, compte_id: int) -> None:
    norm = label_norm(label)
    conn.execute(
        """INSERT INTO apprentissage (label_norm, compte_id, nb) VALUES (?, ?, 1)
           ON CONFLICT(label_norm, compte_id)
           DO UPDATE SET nb = nb + 1, updated_at = datetime('now')""",
        (norm, compte_id),
    )


def contenu_norm(donnees: dict) -> str:
    """Normalise le contenu d'entrée (JSON facture ou ligne bancaire) pour l'apprentissage.

    Priorité au libellé de la ligne, sinon au nom du fournisseur/émetteur, sinon au SIREN.
    """
    if not isinstance(donnees, dict):
        return ""
    for cle in ("libelle", "label", "fournisseur", "emetteur", "nom", "tiers"):
        if donnees.get(cle):
            return label_norm(str(donnees[cle]))
    siret = str(donnees.get("siren") or donnees.get("siret") or "")
    return "".join(c for c in siret if c.isdigit())


def proposer_compte_et_tiers(
    conn: sqlite3.Connection, donnees_json: str | dict
) -> dict:
    """Proposition 2D (compte + tiers) à partir du JSON d'entrée (IMP-9).

    Apprentissage : fréquence des validations passées pour ce contenu normalisé,
    sinon correspondance floue (sous-chaîne). Renvoie compte_id/confiance et
    tiers_id/confiance_tiers (None/0.0 si rien d'appris).
    """
    import json as _json

    if isinstance(donnees_json, str):
        try:
            donnees = _json.loads(donnees_json)
        except ValueError:
            donnees = {}
    else:
        donnees = donnees_json or {}
    norm = contenu_norm(donnees)
    if not norm:
        return {"compte_id": None, "confiance": 0.0, "tiers_id": None, "confiance_tiers": 0.0}
    row = conn.execute(
        """SELECT compte_id, tiers_id, nb,
                  (SELECT SUM(nb) FROM apprentissage a2 WHERE a2.label_norm = a.label_norm) AS total
           FROM apprentissage a WHERE label_norm = ? ORDER BY nb DESC, updated_at DESC LIMIT 1""",
        (norm,),
    ).fetchone()
    if row and row[3]:
        return {
            "compte_id": row[0],
            "confiance": min(1.0, row[2] / row[3]),
            "tiers_id": row[1],
            "confiance_tiers": min(1.0, row[2] / row[3]) if row[1] is not None else 0.0,
        }
    row = conn.execute(
        """SELECT compte_id, tiers_id, SUM(nb) AS nb
           FROM apprentissage
           WHERE ? LIKE '%' || label_norm || '%' OR label_norm LIKE '%' || ? || '%'
           GROUP BY compte_id, tiers_id ORDER BY nb DESC LIMIT 1""",
        (norm, norm),
    ).fetchone()
    if row:
        total = conn.execute("SELECT SUM(nb) FROM apprentissage").fetchone()[0] or 1
        return {
            "compte_id": row[0],
            "confiance": min(1.0, row[2] / total),
            "tiers_id": row[1],
            "confiance_tiers": min(1.0, row[2] / total) if row[1] is not None else 0.0,
        }
    return {"compte_id": None, "confiance": 0.0, "tiers_id": None, "confiance_tiers": 0.0}


def enregistrer_apprentissage_2d(
    conn: sqlite3.Connection, label: str, compte_id: int, tiers_id: int | None
) -> None:
    """Correction opérateur réinjectée (IMP-10) : paire (contenu -> compte, tiers)."""
    norm = label_norm(label)
    row = conn.execute(
        "SELECT id, nb FROM apprentissage WHERE label_norm = ? AND compte_id = ? AND tiers_id IS ?",
        (norm, compte_id, tiers_id),
    ).fetchone()
    if row:
        conn.execute(
            "UPDATE apprentissage SET nb = nb + 1, updated_at = datetime('now') WHERE id = ?",
            (row[0],),
        )
    else:
        conn.execute(
            "INSERT INTO apprentissage (label_norm, compte_id, tiers_id, nb) VALUES (?, ?, ?, 1)",
            (norm, compte_id, tiers_id),
        )
