"""Gestion des bases SQLite par client, avec historique des versions.

Chaque client possède sa propre base SQLite sur le serveur. À chaque
modification (sync), l'état précédent est archivé dans une table
d'historique afin de pouvoir restaurer un état passé.
"""

import os
import shutil
import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS comptes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    numero TEXT NOT NULL UNIQUE,
    libelle TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journaux (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    libelle TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ecritures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    journal_id INTEGER NOT NULL REFERENCES journaux(id),
    compte_id INTEGER NOT NULL REFERENCES comptes(id),
    libelle TEXT NOT NULL,
    debit REAL NOT NULL DEFAULT 0,
    credit REAL NOT NULL DEFAULT 0,
    etat TEXT NOT NULL DEFAULT 'brouillon',
    exercice_id INTEGER REFERENCES exercices(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS exercices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date_debut TEXT NOT NULL,
    date_fin TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (date_debut <= date_fin)
);
CREATE TABLE IF NOT EXISTS releve_lignes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    libelle TEXT NOT NULL,
    montant REAL NOT NULL DEFAULT 0,
    compte_id INTEGER,
    confiance REAL NOT NULL DEFAULT 0,
    ecriture_id INTEGER,
    statut TEXT NOT NULL DEFAULT 'propose',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS apprentissage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label_norm TEXT NOT NULL,
    compte_id INTEGER NOT NULL,
    nb INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(label_norm, compte_id)
);
CREATE TABLE IF NOT EXISTS transmissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cerfa TEXT NOT NULL,
    id_transmission TEXT NOT NULL,
    statut TEXT NOT NULL,
    payload TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL,
    snapshot BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def client_db_path(data_dir: str, username: str) -> str:
    safe = "".join(c for c in username if c.isalnum() or c in "-_@.")
    return os.path.join(data_dir, f"client_{safe}.db")


# EF-10 : versionnage du schéma des bases client.
SCHEMA_VERSION = 4
MIN_SUPPORTED_VERSION = 1

# Règles de migration : chaque nouveau champ déclare comment le construire
# depuis l'ancienne base (valeur par défaut / NULL / calcul).
MIGRATIONS = [
    {
        "version": 4,
        "name": "banque_releve",
        "description": (
            "Ajoute releve_lignes (lignes de relevé proposées) et apprentissage "
            "(libellé normalisé -> compte, compteur de validations)."
        ),
        "fields": {"releve_lignes": "table vide", "apprentissage": "table vide"},
    },
    {
        "version": 3,
        "name": "transmissions_edi",
        "description": "Ajoute la table transmissions (accusés de réception EDI Teledec).",
        "fields": {"transmissions": "table vide"},
    },
    {
        "version": 2,
        "name": "etat_exercice",
        "description": (
            "Ajoute ecritures.etat (règle : 'brouillon' par défaut), "
            "ecritures.exercice_id (règle : NULL) et la table exercices."
        ),
        "fields": {
            "ecritures.etat": "DEFAULT 'brouillon'",
            "ecritures.exercice_id": "NULL",
            "exercices": "table vide",
        },
    },
]


def _migrate(conn: sqlite3.Connection) -> None:
    """Applique les migrations manquantes (bases d'anciennes versions)."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(ecritures)")}
    if "etat" not in cols:
        conn.execute(
            "ALTER TABLE ecritures ADD COLUMN etat TEXT NOT NULL DEFAULT 'brouillon'"
        )
    if "exercice_id" not in cols:
        conn.execute("ALTER TABLE ecritures ADD COLUMN exercice_id INTEGER")


def ensure_schema(path: str) -> None:
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    _migrate(conn)
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version < SCHEMA_VERSION:
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    conn.commit()
    conn.close()


def get_schema_version(path: str) -> int:
    """Version de schéma d'une base client (les bases d'avant le versionnage = v1)."""
    conn = sqlite3.connect(path)
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    conn.close()
    return version if version >= MIN_SUPPORTED_VERSION else MIN_SUPPORTED_VERSION


def init_client_db(path: str) -> None:
    ensure_schema(path)


def get_client_db(data_dir: str, username: str) -> str:
    path = client_db_path(data_dir, username)
    if not os.path.exists(path):
        init_client_db(path)
    else:
        ensure_schema(path)
    return path


def save_history_snapshot(path: str, label: str) -> int:
    conn = sqlite3.connect(path)
    row = conn.execute(
        "SELECT COUNT(*) FROM ecritures"
    ).fetchone()
    count = row[0] if row else 0
    label = label or f"Snapshot ({count} écritures)"
    backup = path + ".hist"
    shutil.copy2(path, backup)
    with open(backup, "rb") as f:
        blob = f.read()
    cur = conn.execute(
        "INSERT INTO history (label, snapshot) VALUES (?, ?)", (label, blob)
    )
    conn.commit()
    hist_id = cur.lastrowid
    conn.close()
    os.remove(backup)
    return hist_id


def list_history(path: str) -> list[dict]:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT id, label, created_at FROM history ORDER BY id DESC"
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def restore_history(path: str, history_id: int) -> bool:
    conn = sqlite3.connect(path)
    row = conn.execute(
        "SELECT snapshot FROM history WHERE id = ?", (history_id,)
    ).fetchone()
    conn.close()
    if not row:
        return False
    tmp = path + ".restore"
    with open(tmp, "wb") as f:
        f.write(row[0])
    shutil.move(tmp, path)
    return True


ETATS_ECRITURE = ("brouillon", "valide", "erreur")


def _validate_ecriture(conn: sqlite3.Connection, data: dict) -> str | None:
    """Valide l'état et la cohérence date/exercice d'une écriture."""
    etat = data.get("etat") or "brouillon"
    if etat not in ETATS_ECRITURE:
        return f"état invalide : {etat} (attendu : {'/'.join(ETATS_ECRITURE)})"
    exercice_id = data.get("exercice_id")
    if exercice_id is not None:
        row = conn.execute(
            "SELECT date_debut, date_fin FROM exercices WHERE id = ?", (exercice_id,)
        ).fetchone()
        if not row:
            return f"exercice #{exercice_id} introuvable"
        date = data.get("date", "")
        if date and not (row["date_debut"] <= date <= row["date_fin"]):
            return (
                f"date {date} hors des bornes de l'exercice "
                f"({row['date_debut']}..{row['date_fin']})"
            )
    return None


def _validate_exercice(data: dict) -> str | None:
    debut = (data.get("date_debut") or "").strip()
    fin = (data.get("date_fin") or "").strip()
    if not debut or not fin:
        return "date_debut et date_fin sont obligatoires"
    if debut > fin:
        return f"date_debut ({debut}) postérieure à date_fin ({fin})"
    return None


def apply_change_blocks(path: str, blocks: list[dict]) -> dict:
    """Applique une liste de blocs de changement sur la base client.

    Chaque bloc : {"op": ..., "data": {...}, "key": ... (optionnel)}.
    Un bloc portant une « key » déjà rencontrée dans le même lot est ignoré
    (anti-duplication multi-fenêtres).
    Retourne un résumé {"applied": n, "skipped": n, "errors": [...]}.
    """
    applied = 0
    skipped = 0
    errors = []
    seen_keys = set()
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        for block in blocks:
            op = block.get("op")
            data = block.get("data") or {}
            key = block.get("key")
            if key is not None:
                if key in seen_keys:
                    skipped += 1
                    continue
                seen_keys.add(key)
            try:
                if op in ("insert_ecriture", "update_ecriture"):
                    err = _validate_ecriture(conn, data)
                    if err:
                        errors.append(f"{op}: {err}")
                        continue
                    etat = data.get("etat") or "brouillon"
                    exercice_id = data.get("exercice_id")
                    if op == "insert_ecriture":
                        conn.execute(
                            """INSERT INTO ecritures (date, journal_id, compte_id, libelle,
                               debit, credit, etat, exercice_id)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                            (
                                data.get("date", ""),
                                data.get("journal_id"),
                                data.get("compte_id"),
                                data.get("libelle", ""),
                                float(data.get("debit", 0) or 0),
                                float(data.get("credit", 0) or 0),
                                etat,
                                exercice_id,
                            ),
                        )
                    else:
                        conn.execute(
                            """UPDATE ecritures SET date=?, journal_id=?, compte_id=?,
                               libelle=?, debit=?, credit=?, etat=?, exercice_id=?
                               WHERE id=?""",
                            (
                                data.get("date", ""),
                                data.get("journal_id"),
                                data.get("compte_id"),
                                data.get("libelle", ""),
                                float(data.get("debit", 0) or 0),
                                float(data.get("credit", 0) or 0),
                                etat,
                                exercice_id,
                                data.get("id"),
                            ),
                        )
                elif op == "delete_ecriture":
                    conn.execute(
                        "DELETE FROM ecritures WHERE id = ?", (data.get("id"),)
                    )
                elif op == "insert_compte":
                    conn.execute(
                        "INSERT OR IGNORE INTO comptes (numero, libelle) VALUES (?, ?)",
                        (data.get("numero", ""), data.get("libelle", "")),
                    )
                elif op == "update_compte":
                    conn.execute(
                        "UPDATE comptes SET numero=?, libelle=? WHERE id=?",
                        (data.get("numero", ""), data.get("libelle", ""), data.get("id")),
                    )
                elif op == "delete_compte":
                    n = conn.execute(
                        "SELECT COUNT(*) AS n FROM ecritures WHERE compte_id = ?",
                        (data.get("id"),),
                    ).fetchone()["n"]
                    if n:
                        errors.append(
                            f"delete_compte: compte #{data.get('id')} référencé "
                            f"par {n} écriture(s)"
                        )
                        continue
                    conn.execute("DELETE FROM comptes WHERE id = ?", (data.get("id"),))
                elif op == "insert_journal":
                    conn.execute(
                        "INSERT OR IGNORE INTO journaux (code, libelle) VALUES (?, ?)",
                        (data.get("code", ""), data.get("libelle", "")),
                    )
                elif op == "insert_exercice":
                    err = _validate_exercice(data)
                    if err:
                        errors.append(f"insert_exercice: {err}")
                        continue
                    conn.execute(
                        "INSERT INTO exercices (date_debut, date_fin) VALUES (?, ?)",
                        (data["date_debut"].strip(), data["date_fin"].strip()),
                    )
                elif op == "update_exercice":
                    err = _validate_exercice(data)
                    if err:
                        errors.append(f"update_exercice: {err}")
                        continue
                    conn.execute(
                        "UPDATE exercices SET date_debut=?, date_fin=? WHERE id=?",
                        (data["date_debut"].strip(), data["date_fin"].strip(), data.get("id")),
                    )
                elif op == "delete_exercice":
                    n = conn.execute(
                        "SELECT COUNT(*) AS n FROM ecritures WHERE exercice_id = ?",
                        (data.get("id"),),
                    ).fetchone()["n"]
                    if n:
                        errors.append(
                            f"delete_exercice: exercice #{data.get('id')} référencé "
                            f"par {n} écriture(s)"
                        )
                        continue
                    conn.execute("DELETE FROM exercices WHERE id = ?", (data.get("id"),))
                else:
                    errors.append(f"Opération inconnue: {op}")
                    continue
                applied += 1
            except Exception as exc:
                errors.append(f"{op}: {exc}")
        conn.commit()
    finally:
        conn.close()
    return {"applied": applied, "skipped": skipped, "errors": errors}


def dump_db(path: str) -> list[dict]:
    """Exporte le contenu de la base client en JSON (comptes, journaux, exercices, écritures)."""
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    comptes = [dict(r) for r in conn.execute("SELECT * FROM comptes ORDER BY numero")]
    journaux = [dict(r) for r in conn.execute("SELECT * FROM journaux ORDER BY code")]
    exercices = [
        dict(r) for r in conn.execute("SELECT * FROM exercices ORDER BY date_debut, id")
    ]
    ecritures = [
        dict(r) for r in conn.execute("SELECT * FROM ecritures ORDER BY date, id")
    ]
    conn.close()
    return {
        "schema_version": get_schema_version(path),
        "comptes": comptes,
        "journaux": journaux,
        "exercices": exercices,
        "ecritures": ecritures,
    }
