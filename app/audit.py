"""EF-32 : journal d'audit immuable à deux niveaux.

- users.db (serveur, clair) : accès, auth, commits (hash).
- base client (exercice_<id>_<année>.db) : détail métier des opérations.

Immuabilité : trigger BEFORE UPDATE/DELETE -> RAISE(ABORT). INSERT seul autorisé.
"""

import json
import sqlite3
from datetime import datetime, timezone

AUDIT_SCHEMA = """
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    entity TEXT NOT NULL DEFAULT '',
    entity_id TEXT,
    details TEXT,
    hash_commit TEXT,
    ip TEXT
);
CREATE TRIGGER IF NOT EXISTS audit_log_immutable_update
BEFORE UPDATE ON audit_log
BEGIN
    SELECT RAISE(ABORT, 'audit_log est immuable : UPDATE interdit');
END;
CREATE TRIGGER IF NOT EXISTS audit_log_immutable_delete
BEFORE DELETE ON audit_log
BEGIN
    SELECT RAISE(ABORT, 'audit_log est immuable : DELETE interdit');
END;
"""


def ensure_audit_table(conn: sqlite3.Connection) -> None:
    conn.executescript(AUDIT_SCHEMA)
    conn.commit()


def log(conn: sqlite3.Connection, action: str, user: str = "", entity: str = "",
        entity_id=None, details=None, hash_commit: str = "", ip: str = "") -> int:
    """Ajoute une entrée d'audit. `details` peut être un dict (sérialisé en JSON)."""
    if isinstance(details, (dict, list)):
        details = json.dumps(details, ensure_ascii=False, sort_keys=True)
    ts = datetime.now(timezone.utc).isoformat()
    cur = conn.execute(
        """INSERT INTO audit_log (ts, user, action, entity, entity_id, details, hash_commit, ip)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (ts, user, action, entity, str(entity_id) if entity_id is not None else None,
         details, hash_commit, ip),
    )
    conn.commit()
    return cur.lastrowid


def list_audit(conn: sqlite3.Connection, user: str = "", action: str = "",
               date_debut: str = "", date_fin: str = "", limit: int = 500) -> list[dict]:
    q = "SELECT id, ts, user, action, entity, entity_id, details, hash_commit, ip FROM audit_log WHERE 1=1"
    params = []
    if user:
        q += " AND user LIKE ?"
        params.append(f"%{user}%")
    if action:
        q += " AND action = ?"
        params.append(action)
    if date_debut:
        q += " AND ts >= ?"
        params.append(date_debut)
    if date_fin:
        q += " AND ts <= ?"
        params.append(date_fin)
    q += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    conn.row_factory = sqlite3.Row
    return [dict(r) for r in conn.execute(q, params).fetchall()]


def export_csv(rows: list[dict]) -> bytes:
    import csv
    import io

    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";")
    writer.writerow(["id", "ts", "user", "action", "entity", "entity_id", "details", "hash_commit", "ip"])
    for r in rows:
        writer.writerow([r.get(k, "") for k in ("id", "ts", "user", "action", "entity", "entity_id", "details", "hash_commit", "ip")])
    return buf.getvalue().encode("utf-8")
