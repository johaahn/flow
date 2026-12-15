"""Coffre-fort aveugle (zéro connaissance) : le serveur stocke uniquement des
blobs chiffrés AES-GCM côté client. Il ne possède jamais la clé et ne peut ni
lire ni modifier le contenu des données comptables.

- table `vault` : un blob chiffré courant par utilisateur (+ hash SHA-256 en
  clair pour l'intégrité et la détection de conflits) ;
- table `vault_history` : snapshots chiffrés avant chaque remplacement,
  restaurables à l'aveugle (le serveur recopie un blob sans le déchiffrer) ;
- table `transmissions` : accusés EDI Teledec (métadonnées administratives,
  jamais le contenu des liasses).
"""

import hashlib
import os
import sqlite3

VAULT_SCHEMA = """
CREATE TABLE IF NOT EXISTS vault (
    client_id INTEGER PRIMARY KEY,
    blob TEXT NOT NULL,
    hash TEXT NOT NULL,
    head TEXT NOT NULL DEFAULT '',
    schema_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS vault_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    blob TEXT NOT NULL,
    hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transmissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    cerfa TEXT NOT NULL,
    id_transmission TEXT NOT NULL,
    statut TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def vault_db_path(data_dir: str) -> str:
    return os.path.join(data_dir, "vault.db")


def _conn(data_dir: str) -> sqlite3.Connection:
    os.makedirs(data_dir, exist_ok=True)
    conn = sqlite3.connect(vault_db_path(data_dir))
    conn.executescript(VAULT_SCHEMA)
    conn.row_factory = sqlite3.Row
    return conn


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def get_vault(data_dir: str, client_id: int) -> dict | None:
    """Blob chiffré courant du client, ou None si jamais synchronisé."""
    conn = _conn(data_dir)
    row = conn.execute(
        "SELECT blob, hash, head, schema_version, updated_at FROM vault WHERE client_id = ?",
        (client_id,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def put_vault(
    data_dir: str, client_id: int, blob: str, head: str = "", label: str = "",
    schema_version: int = 1, expected_hash: str | None = None,
) -> dict:
    """Remplace le blob chiffré du client.

    Si `expected_hash` est fourni et ne correspond pas au hash courant, renvoie
    un conflit (409) : le client devra tirer le blob distant et fusionner.
    L'ancien blob est archivé chiffré dans vault_history avant remplacement.
    """
    conn = _conn(data_dir)
    try:
        conn.execute("BEGIN")
        row = conn.execute(
            "SELECT blob, hash FROM vault WHERE client_id = ?", (client_id,)
        ).fetchone()
        if expected_hash and row and row["hash"] != expected_hash:
            conn.rollback()
            return {"ok": False, "conflict": True, "current_hash": row["hash"]}
        new_hash = sha256_hex(blob)
        if row:
            conn.execute(
                "INSERT INTO vault_history (client_id, label, blob, hash) VALUES (?, ?, ?, ?)",
                (client_id, label or "auto", row["blob"], row["hash"]),
            )
            conn.execute(
                "UPDATE vault SET blob = ?, hash = ?, head = ?, schema_version = ?, "
                "updated_at = datetime('now') WHERE client_id = ?",
                (blob, new_hash, head, schema_version, client_id),
            )
        else:
            conn.execute(
                "INSERT INTO vault (client_id, blob, hash, head, schema_version) VALUES (?, ?, ?, ?, ?)",
                (client_id, blob, new_hash, head, schema_version),
            )
        conn.commit()
        return {"ok": True, "hash": new_hash, "head": head}
    finally:
        conn.close()


def list_history(data_dir: str, client_id: int) -> list[dict]:
    conn = _conn(data_dir)
    rows = conn.execute(
        "SELECT id, label, hash, created_at FROM vault_history WHERE client_id = ? ORDER BY id DESC",
        (client_id,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def restore_history(data_dir: str, client_id: int, history_id: int) -> dict | None:
    """Restaure un snapshot chiffré à l'aveugle : le blob archivé devient le blob
    courant (l'actuel est archivé à son tour). Retourne le nouveau hash ou None."""
    conn = _conn(data_dir)
    try:
        conn.execute("BEGIN")
        snap = conn.execute(
            "SELECT blob, hash, label FROM vault_history WHERE id = ? AND client_id = ?",
            (history_id, client_id),
        ).fetchone()
        if not snap:
            conn.rollback()
            return None
        cur = conn.execute(
            "SELECT blob, hash FROM vault WHERE client_id = ?", (client_id,)
        ).fetchone()
        if cur:
            conn.execute(
                "INSERT INTO vault_history (client_id, label, blob, hash) VALUES (?, ?, ?, ?)",
                (client_id, "avant restauration", cur["blob"], cur["hash"]),
            )
            conn.execute(
                "UPDATE vault SET blob = ?, hash = ?, updated_at = datetime('now') WHERE client_id = ?",
                (snap["blob"], snap["hash"], client_id),
            )
        else:
            conn.execute(
                "INSERT INTO vault (client_id, blob, hash) VALUES (?, ?, ?)",
                (client_id, snap["blob"], snap["hash"]),
            )
        conn.commit()
        return {"ok": True, "hash": snap["hash"]}
    finally:
        conn.close()


def add_transmission(data_dir: str, client_id: int, cerfa: str, id_transmission: str, statut: str) -> None:
    conn = _conn(data_dir)
    conn.execute(
        "INSERT INTO transmissions (client_id, cerfa, id_transmission, statut) VALUES (?, ?, ?, ?)",
        (client_id, cerfa, id_transmission, statut),
    )
    conn.commit()
    conn.close()


def list_transmissions(data_dir: str, client_id: int) -> list[dict]:
    conn = _conn(data_dir)
    rows = conn.execute(
        "SELECT id, cerfa, id_transmission, statut, created_at FROM transmissions "
        "WHERE client_id = ? ORDER BY id DESC",
        (client_id,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
