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
    ecriture_num TEXT,
    piece_ref TEXT,
    fec_key TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL,
    snapshot BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS fec_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    nb_lignes INTEGER NOT NULL DEFAULT 0,
    nb_inserees INTEGER NOT NULL DEFAULT 0,
    nb_doublons INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def client_db_path(data_dir: str, username: str) -> str:
    safe = "".join(c for c in username if c.isalnum() or c in "-_@.")
    return os.path.join(data_dir, f"client_{safe}.db")


def _migrate(conn: sqlite3.Connection) -> None:
    """Ajoute les colonnes FEC aux bases créées avant leur introduction."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(ecritures)")}
    for col in ("ecriture_num", "piece_ref", "fec_key"):
        if col not in cols:
            conn.execute(f"ALTER TABLE ecritures ADD COLUMN {col} TEXT")


def ensure_schema(path: str) -> None:
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    _migrate(conn)
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_ecritures_fec_key "
        "ON ecritures(fec_key) WHERE fec_key IS NOT NULL"
    )
    conn.commit()
    conn.close()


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


def apply_change_blocks(path: str, blocks: list[dict]) -> dict:
    """Applique une liste de blocs de changement sur la base client.

    Chaque bloc : {"op": "insert_ecriture"|"delete_ecriture"|"update_ecriture",
                   "data": {...}}
    Retourne un résumé {"applied": n, "errors": [...]}.
    """
    applied = 0
    errors = []
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        for block in blocks:
            op = block.get("op")
            data = block.get("data") or {}
            try:
                if op == "insert_ecriture":
                    conn.execute(
                        """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit)
                           VALUES (?, ?, ?, ?, ?, ?)""",
                        (
                            data.get("date", ""),
                            data.get("journal_id"),
                            data.get("compte_id"),
                            data.get("libelle", ""),
                            float(data.get("debit", 0) or 0),
                            float(data.get("credit", 0) or 0),
                        ),
                    )
                elif op == "update_ecriture":
                    conn.execute(
                        """UPDATE ecritures SET date=?, journal_id=?, compte_id=?,
                           libelle=?, debit=?, credit=? WHERE id=?""",
                        (
                            data.get("date", ""),
                            data.get("journal_id"),
                            data.get("compte_id"),
                            data.get("libelle", ""),
                            float(data.get("debit", 0) or 0),
                            float(data.get("credit", 0) or 0),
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
                elif op == "insert_journal":
                    conn.execute(
                        "INSERT OR IGNORE INTO journaux (code, libelle) VALUES (?, ?)",
                        (data.get("code", ""), data.get("libelle", "")),
                    )
                else:
                    errors.append(f"Opération inconnue: {op}")
                    continue
                applied += 1
            except Exception as exc:
                errors.append(f"{op}: {exc}")
        conn.commit()
    finally:
        conn.close()
    return {"applied": applied, "errors": errors}


def dump_db(path: str) -> list[dict]:
    """Exporte le contenu de la base client en JSON (comptes, journaux, écritures)."""
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    comptes = [dict(r) for r in conn.execute("SELECT * FROM comptes ORDER BY numero")]
    journaux = [dict(r) for r in conn.execute("SELECT * FROM journaux ORDER BY code")]
    ecritures = [
        dict(r) for r in conn.execute("SELECT * FROM ecritures ORDER BY date, id")
    ]
    conn.close()
    return {"comptes": comptes, "journaux": journaux, "ecritures": ecritures}
