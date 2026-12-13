"""Import d'un fichier des écritures comptables (FEC) conforme à l'article
A.47 A-1 du livre des procédures fiscales (arrêté du 29 juillet 2013) :
fichier texte encodé en UTF-8 (ASCII ou ISO 8859-15 tolérés), zones séparées
par une tabulation ou le caractère « | », première ligne = noms des 18 champs
obligatoires dans l'ordre, dates au format AAAAMMJJ, montants à virgule
décimale sans séparateur de milliers.

L'insertion est idempotente : une ligne est identifiée par la combinaison
JournalCode + EcritureNum + CompteNum (+ date, montants, libellé, pièce) et
n'est jamais insérée deux fois.
"""

import hashlib
import sqlite3
from datetime import datetime

FEC_FIELDS = [
    "JournalCode",
    "JournalLib",
    "EcritureNum",
    "EcritureDate",
    "CompteNum",
    "CompteLib",
    "CompAuxNum",
    "CompAuxLib",
    "PieceRef",
    "PieceDate",
    "EcritureLib",
    "Debit",
    "Credit",
    "EcritureLet",
    "DateLet",
    "ValidDate",
    "Montantdevise",
    "Idevise",
]


def _decode(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "iso-8859-15"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _parse_date_fec(value: str) -> str:
    value = value.strip()
    if not value:
        return ""
    dt = datetime.strptime(value, "%Y%m%d")
    return dt.strftime("%Y-%m-%d")


def _parse_montant(value: str) -> float:
    value = value.strip().replace(",", ".")
    if not value:
        return 0.0
    return float(value)


def parse_fec(raw: bytes) -> tuple[list[dict], str | None]:
    """Parse le contenu d'un FEC. Retourne (lignes, erreur_fatale).

    Chaque ligne est un dict dont les clés sont les noms des 18 champs FEC
    (valeurs brutes). Les erreurs de format d'une ligne (date, montant,
    champ vide) sont rapportées individuellement lors de l'insertion.
    """
    text = _decode(raw)
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return [], "Fichier vide"
    header_line = lines[0]
    if "\t" in header_line:
        sep = "\t"
    elif "|" in header_line:
        sep = "|"
    else:
        return [], "Séparateur introuvable (tabulation ou « | » attendue)"
    header = [c.strip() for c in header_line.split(sep)]
    if header[: len(FEC_FIELDS)] != FEC_FIELDS:
        return [], (
            "En-tête non conforme : les 18 premiers champs doivent être, "
            "dans l'ordre, " + "|".join(FEC_FIELDS)
        )
    rows = []
    for ln in lines[1:]:
        cols = [c.strip() for c in ln.split(sep)]
        if len(cols) < len(FEC_FIELDS):
            cols += [""] * (len(FEC_FIELDS) - len(cols))
        rows.append(dict(zip(FEC_FIELDS, cols)))
    return rows, None


def _fec_key(row: dict) -> str:
    parts = [
        row.get("JournalCode", ""),
        row.get("EcritureNum", ""),
        row.get("CompteNum", ""),
        row.get("EcritureDate", ""),
        f"{row.get('Debit', 0):.2f}",
        f"{row.get('Credit', 0):.2f}",
        row.get("EcritureLib", ""),
        row.get("PieceRef", ""),
    ]
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()


def _ensure_journal(conn: sqlite3.Connection, code: str, libelle: str) -> tuple[int, bool]:
    if not code:
        raise ValueError("JournalCode vide")
    before = conn.total_changes
    conn.execute(
        "INSERT OR IGNORE INTO journaux (code, libelle) VALUES (?, ?)",
        (code, libelle or code),
    )
    created = conn.total_changes > before
    row = conn.execute("SELECT id FROM journaux WHERE code = ?", (code,)).fetchone()
    return row[0], created


def _ensure_compte(conn: sqlite3.Connection, numero: str, libelle: str) -> tuple[int, bool]:
    if not numero:
        raise ValueError("CompteNum vide")
    before = conn.total_changes
    conn.execute(
        "INSERT OR IGNORE INTO comptes (numero, libelle) VALUES (?, ?)",
        (numero, libelle or numero),
    )
    created = conn.total_changes > before
    row = conn.execute("SELECT id FROM comptes WHERE numero = ?", (numero,)).fetchone()
    return row[0], created


def apply_fec(path: str, rows: list[dict], filename: str) -> dict:
    """Insère les lignes FEC dans la base client sans créer de doublons.

    Retourne un rapport {"lignes", "inserees", "doublons", "erreurs",
    "journaux_crees", "comptes_crees"} et archive le fichier importé.
    """
    stats = {
        "lignes": len(rows),
        "inserees": 0,
        "doublons": 0,
        "erreurs": [],
        "journaux_crees": 0,
        "comptes_crees": 0,
    }
    conn = sqlite3.connect(path)
    try:
        for i, raw_row in enumerate(rows, start=2):
            try:
                row = dict(raw_row)
                row["EcritureDate"] = _parse_date_fec(row["EcritureDate"])
                row["Debit"] = _parse_montant(row["Debit"])
                row["Credit"] = _parse_montant(row["Credit"])
                journal_id, j_created = _ensure_journal(
                    conn, row["JournalCode"], row["JournalLib"]
                )
                compte_id, c_created = _ensure_compte(
                    conn, row["CompteNum"], row["CompteLib"]
                )
                if j_created:
                    stats["journaux_crees"] += 1
                if c_created:
                    stats["comptes_crees"] += 1
                before = conn.total_changes
                conn.execute(
                    """INSERT OR IGNORE INTO ecritures
                       (date, journal_id, compte_id, libelle, debit, credit,
                        ecriture_num, piece_ref, fec_key)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        row["EcritureDate"],
                        journal_id,
                        compte_id,
                        row["EcritureLib"],
                        row["Debit"],
                        row["Credit"],
                        row["EcritureNum"],
                        row["PieceRef"],
                        _fec_key(row),
                    ),
                )
                if conn.total_changes > before:
                    stats["inserees"] += 1
                else:
                    stats["doublons"] += 1
            except Exception as exc:
                stats["erreurs"].append(f"Ligne {i}: {exc}")
        conn.execute(
            """INSERT INTO fec_imports (filename, nb_lignes, nb_inserees, nb_doublons)
               VALUES (?, ?, ?, ?)""",
            (filename, stats["lignes"], stats["inserees"], stats["doublons"]),
        )
        conn.commit()
    finally:
        conn.close()
    return stats


def list_fec_imports(path: str) -> list[dict]:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT id, filename, nb_lignes, nb_inserees, nb_doublons, created_at "
        "FROM fec_imports ORDER BY id DESC"
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
