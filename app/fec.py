"""Import d'un fichier des écritures comptables (FEC) conforme à l'article
A.47 A-1 du livre des procédures fiscales (arrêté du 29 juillet 2013).

Deux variantes sont acceptées (VI de l'article A.47 A-1) :
- fichier à plat : texte encodé en UTF-8 (ASCII ou ISO 8859-15 tolérés), zones
  séparées par une tabulation ou « | », première ligne = noms des 18 champs
  obligatoires dans l'ordre, dates AAAAMMJJ, montants à virgule décimale ;
- fichier structuré XML conforme aux schémas XSD publiés sur impots.gouv.fr
  (racine <comptabilite> → <exercice> → <journal> → <ecriture> → <ligne>),
  dates AAAA-MM-JJ, montants en xs:float, ligne avec Debit ou Credit ou
  Montant+Sens (« D »/« +1 » = débit, « C »/« -1 » = crédit).

L'insertion est idempotente : une ligne est identifiée par la combinaison
JournalCode + EcritureNum + CompteNum (+ date, montants, libellé, pièce) et
n'est jamais insérée deux fois, quel que soit le format d'origine.
"""

import hashlib
import sqlite3
import xml.etree.ElementTree as ET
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
    """Normalise une date FEC (AAAAMMJJ en fichier à plat, AAAA-MM-JJ en XML)."""
    value = value.strip()
    if not value:
        return ""
    v = value.split("T")[0]
    for fmt in ("%Y%m%d", "%Y-%m-%d"):
        try:
            return datetime.strptime(v, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    raise ValueError(f"date invalide « {value} » (AAAAMMJJ ou AAAA-MM-JJ attendu)")


def _parse_montant(value: str) -> float:
    value = value.strip().replace(",", ".")
    if not value:
        return 0.0
    return float(value)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(elem, name: str):
    for c in elem:
        if _local(c.tag) == name:
            return c
    return None


def _text(elem, name: str, default: str = "") -> str:
    c = _child(elem, name)
    if c is None or c.text is None:
        return default
    return c.text.strip()


def _parse_fec_xml(raw: bytes) -> tuple[list[dict], str | None]:
    """Parse un FEC au format XML conforme aux XSD officiels (impots.gouv.fr).

    Structure : <comptabilite><exercice><journal><ecriture><ligne>…
    Chaque ligne produit un dict aux 18 champs FEC (valeurs brutes), identique
    à ceux du format à plat pour que le dédoublonnage soit commun.
    """
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        return [], f"XML invalide : {exc}"
    if _local(root.tag) != "comptabilite":
        return [], "Racine XML attendue : <comptabilite>"
    rows = []
    for journal in root.iter():
        if _local(journal.tag) != "journal":
            continue
        jcode = _text(journal, "JournalCode")
        jlib = _text(journal, "JournalLib")
        for ecr in journal:
            if _local(ecr.tag) != "ecriture":
                continue
            base = {
                "JournalCode": jcode,
                "JournalLib": jlib,
                "EcritureNum": _text(ecr, "EcritureNum"),
                "EcritureDate": _text(ecr, "EcritureDate"),
                "EcritureLib": _text(ecr, "EcritureLib"),
                "PieceRef": _text(ecr, "PieceRef"),
                "PieceDate": _text(ecr, "PieceDate"),
                "EcritureLet": _text(ecr, "EcritureLet"),
                "DateLet": _text(ecr, "DateLet"),
                "ValidDate": _text(ecr, "ValidDate"),
            }
            for ligne in ecr:
                if _local(ligne.tag) != "ligne":
                    continue
                row = dict(base)
                row.update(
                    {
                        "CompteNum": _text(ligne, "CompteNum"),
                        "CompteLib": _text(ligne, "CompteLib"),
                        "CompAuxNum": _text(ligne, "CompAuxNum")
                        or _text(ligne, "CompteAuxNum"),
                        "CompAuxLib": _text(ligne, "CompAuxLib")
                        or _text(ligne, "CompteAuxLib"),
                        "Montantdevise": _text(ligne, "Montantdevise"),
                        "Idevise": _text(ligne, "Idevise"),
                    }
                )
                debit = _child(ligne, "Debit")
                credit = _child(ligne, "Credit")
                montant = _child(ligne, "Montant")
                sens = _child(ligne, "Sens")
                if debit is not None:
                    row["Debit"], row["Credit"] = debit.text.strip(), "0"
                elif credit is not None:
                    row["Debit"], row["Credit"] = "0", credit.text.strip()
                elif montant is not None and sens is not None:
                    s = sens.text.strip()
                    if s in ("D", "d", "+1"):
                        row["Debit"], row["Credit"] = montant.text.strip(), "0"
                    elif s in ("C", "c", "-1"):
                        row["Debit"], row["Credit"] = "0", montant.text.strip()
                    else:
                        return [], f"Sens invalide « {s} » (attendu : D, C, +1 ou -1)"
                else:
                    return [], (
                        f"Écriture {base['EcritureNum']} : ligne sans Debit/Credit "
                        "ni Montant/Sens"
                    )
                rows.append(row)
    if not rows:
        return [], "Aucune écriture trouvée dans le XML"
    return rows, None


def parse_fec(raw: bytes) -> tuple[list[dict], str | None]:
    """Parse le contenu d'un FEC (texte à plat ou XML). Retourne (lignes, erreur_fatale).

    Chaque ligne est un dict dont les clés sont les noms des 18 champs FEC
    (valeurs brutes). Les erreurs de format d'une ligne (date, montant,
    champ vide) sont rapportées individuellement lors de l'insertion.
    """
    text = _decode(raw)
    if text.lstrip().startswith("<"):
        return _parse_fec_xml(raw)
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
