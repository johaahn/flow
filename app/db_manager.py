"""Gestion des bases SQLite par client, avec historique des versions.

Chaque client possède sa propre base SQLite sur le serveur. À chaque
modification (sync), l'état précédent est archivé dans une table
d'historique afin de pouvoir restaurer un état passé.
"""

import hashlib
import json
import os
import shutil
import sqlite3
import time
from datetime import datetime, timezone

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
    etat TEXT NOT NULL DEFAULT 'brouillon',
    exercice_id INTEGER REFERENCES exercices(id),
    hash TEXT,
    document_id INTEGER REFERENCES documents(id),
    piece_ref TEXT,
    piece_binaire BLOB,
    piece_json TEXT,
    piece_hash TEXT,
    fec_key TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS exercices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date_debut TEXT NOT NULL,
    date_fin TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'ouvert',
    cloture_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (date_debut <= date_fin)
);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL UNIQUE,
    fournisseur TEXT NOT NULL DEFAULT '',
    contenu BLOB,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sync_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    op TEXT NOT NULL,
    ecriture_id INTEGER,
    data TEXT NOT NULL,
    hash TEXT NOT NULL,
    data_chiffre TEXT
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
CREATE TABLE IF NOT EXISTS fec_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    nb_lignes INTEGER NOT NULL DEFAULT 0,
    nb_inserees INTEGER NOT NULL DEFAULT 0,
    nb_doublons INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS liasses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exercice_id INTEGER NOT NULL REFERENCES exercices(id),
    type_societe TEXT NOT NULL DEFAULT '',
    cerfa TEXT NOT NULL,
    xml TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(exercice_id, cerfa)
);
CREATE TABLE IF NOT EXISTS immobilisations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compte_id INTEGER NOT NULL REFERENCES comptes(id),
    libelle TEXT NOT NULL,
    date_mise_service TEXT NOT NULL,
    valeur_origine REAL NOT NULL DEFAULT 0,
    duree_mois INTEGER NOT NULL DEFAULT 60,
    exercice_id INTEGER REFERENCES exercices(id),
    statut TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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


def client_db_path(data_dir: str, username: str) -> str:
    safe = "".join(c for c in username if c.isalnum() or c in "-_@.")
    return os.path.join(data_dir, f"client_{safe}.db")


# EF-10 : versionnage du schéma des bases client.
SCHEMA_VERSION = 11
MIN_SUPPORTED_VERSION = 1

# Règles de migration : chaque nouveau champ déclare comment le construire
# depuis l'ancienne base (valeur par défaut / NULL / calcul).
MIGRATIONS = [
    {
        "version": 11,
        "name": "audit_log",
        "description": (
            "EF-32 : ajoute la table audit_log immuable (triggers anti UPDATE/DELETE)."
        ),
        "fields": {"audit_log": "table vide + triggers immuables"},
    },
    {
        "version": 10,
        "name": "immobilisations_lettrage",
        "description": (
            "EF-33/EF-34 : ajoute la table immobilisations et les colonnes "
            "ecritures.lettrage_code / ecritures.lettrage_date (NULL par défaut)."
        ),
        "fields": {
            "immobilisations": "table vide",
            "ecritures.lettrage_code": "NULL",
            "ecritures.lettrage_date": "NULL",
        },
    },
    {
        "version": 9,
        "name": "exercices_statut_liasses",
        "description": (
            "Ajoute exercices.statut ('ouvert'/'cloture') et exercices.cloture_at, "
            "et la table liasses (liasses fiscales générées/éditées sauvegardées par exercice)."
        ),
        "fields": {
            "exercices.statut": "DEFAULT 'ouvert'",
            "exercices.cloture_at": "NULL",
            "liasses": "table vide",
        },
    },
    {
        "version": 8,
        "name": "commits_chiffres",
        "description": (
            "Ajoute sync_log.data_chiffre : quand une clé AES admin est définie (associée à "
            "l'URL du serveur), les commits sont stockés chiffrés ; les hash restent en clair."
        ),
        "fields": {"sync_log.data_chiffre": "NULL"},
    },
    {
        "version": 7,
        "name": "piece_enrichie",
        "description": (
            "Ajoute ecritures.piece_binaire (PDF NB réduit), piece_json (JSON OCR) "
            "et piece_hash (SHA-256, index unique partiel anti-duplicata)."
        ),
        "fields": {
            "ecritures.piece_ref": "NULL (nom du fichier)",
            "ecritures.piece_binaire": "NULL",
            "ecritures.piece_json": "NULL",
            "ecritures.piece_hash": "NULL (dédup par contrôle explicite hash+date+montant)",
        },
    },
    {
        "version": 6,
        "name": "documents_lien",
        "description": (
            "Ajoute la table documents (pièces jointes, fournisseur) et "
            "ecritures.document_id (lien écriture -> document)."
        ),
        "fields": {"documents": "table vide", "ecritures.document_id": "NULL"},
    },
    {
        "version": 5,
        "name": "hash_sync_log",
        "description": (
            "Ajoute ecritures.hash (hash chaîné par action, style git) et la table "
            "sync_log (journal d'actions datées pour la synchro bidirectionnelle)."
        ),
        "fields": {"ecritures.hash": "NULL", "sync_log": "table vide"},
    },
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
    log_cols = {r[1] for r in conn.execute("PRAGMA table_info(sync_log)")}
    if "data_chiffre" not in log_cols:
        conn.execute("ALTER TABLE sync_log ADD COLUMN data_chiffre TEXT")
    if "etat" not in cols:
        conn.execute(
            "ALTER TABLE ecritures ADD COLUMN etat TEXT NOT NULL DEFAULT 'brouillon'"
        )
    if "exercice_id" not in cols:
        conn.execute("ALTER TABLE ecritures ADD COLUMN exercice_id INTEGER")
    if "hash" not in cols:
        conn.execute("ALTER TABLE ecritures ADD COLUMN hash TEXT")
    if "document_id" not in cols:
        conn.execute("ALTER TABLE ecritures ADD COLUMN document_id INTEGER")
    ex_cols = {r[1] for r in conn.execute("PRAGMA table_info(exercices)")}
    if "statut" not in ex_cols:
        conn.execute("ALTER TABLE exercices ADD COLUMN statut TEXT NOT NULL DEFAULT 'ouvert'")
    if "cloture_at" not in ex_cols:
        conn.execute("ALTER TABLE exercices ADD COLUMN cloture_at TEXT")
    for col, decl in (
        ("ecriture_num", "TEXT"),
        ("piece_ref", "TEXT"),
        ("piece_binaire", "BLOB"),
        ("piece_json", "TEXT"),
        ("piece_hash", "TEXT"),
        ("fec_key", "TEXT"),
        ("lettrage_code", "TEXT"),
        ("lettrage_date", "TEXT"),
    ):
        if col not in cols:
            conn.execute(f"ALTER TABLE ecritures ADD COLUMN {col} {decl}")
    conn.execute(
        """CREATE TABLE IF NOT EXISTS immobilisations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            compte_id INTEGER NOT NULL REFERENCES comptes(id),
            libelle TEXT NOT NULL,
            date_mise_service TEXT NOT NULL,
            valeur_origine REAL NOT NULL DEFAULT 0,
            duree_mois INTEGER NOT NULL DEFAULT 60,
            exercice_id INTEGER REFERENCES exercices(id),
            statut TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )"""
    )
    from app.audit import ensure_audit_table
    ensure_audit_table(conn)


def ensure_schema(path: str) -> None:
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    _migrate(conn)
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_ecritures_fec_key "
        "ON ecritures(fec_key) WHERE fec_key IS NOT NULL"
    )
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


ETATS_ECRITURE = ("brouillon", "valide", "erreur", "doublon", "duplicata", "lettree")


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


def _head_hash(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT hash FROM sync_log ORDER BY id DESC LIMIT 1").fetchone()
    return row[0] if row else ""


def _log_action(
    conn: sqlite3.Connection, op: str, ecriture_id, data: dict, ts: str, prev_hash: str,
    key: str | None = None,
) -> str:
    """Journalise une action et renvoie son hash chaîné (style git).

    Le hash est calculé sur les données EN CLAIR (vérifiable sans clé, V-ARC-4).
    Si une clé AES est fournie, le contenu est stocké chiffré (data_chiffre) et
    `data` est vidé : les commits au repos sont illisibles sans la clé.
    """
    canonical = json.dumps(data, sort_keys=True, ensure_ascii=False)
    h = hashlib.sha1(
        f"{prev_hash}|{op}|{ecriture_id}|{canonical}|{ts}".encode("utf-8")
    ).hexdigest()
    if key:
        from app.crypto import encrypt_b64

        conn.execute(
            "INSERT INTO sync_log (ts, op, ecriture_id, data, hash, data_chiffre) "
            "VALUES (?, ?, ?, '', ?, ?)",
            (ts, op, ecriture_id, h, encrypt_b64(key, canonical)),
        )
    else:
        conn.execute(
            "INSERT INTO sync_log (ts, op, ecriture_id, data, hash) VALUES (?, ?, ?, ?, ?)",
            (ts, op, ecriture_id, canonical, h),
        )
    return h


def _last_ts_for(conn: sqlite3.Connection, ecriture_id) -> str:
    row = conn.execute(
        "SELECT ts FROM sync_log WHERE ecriture_id = ? ORDER BY id DESC LIMIT 1",
        (ecriture_id,),
    ).fetchone()
    return row[0] if row else ""


def pull_actions(path: str, since: str = "") -> dict:
    """EF-18 : renvoie les actions postérieures au hash `since` (vide = tout) + le head.

    Permet une synchro bidirectionnelle : client↔serveur ou serveur↔serveur.
    """
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    if since:
        row = conn.execute("SELECT id FROM sync_log WHERE hash = ?", (since,)).fetchone()
        after = row["id"] if row else 0
        rows = conn.execute(
            "SELECT ts, op, ecriture_id, data, hash, data_chiffre FROM sync_log WHERE id > ? ORDER BY id",
            (after,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT ts, op, ecriture_id, data, hash, data_chiffre FROM sync_log ORDER BY id"
        ).fetchall()
    head = _head_hash(conn)
    conn.close()
    return {"actions": [dict(r) for r in rows], "head": head}


def apply_change_blocks(path: str, blocks: list[dict], enc_key: str | None = None, audit_user: str = "") -> dict:
    """Applique une liste de blocs de changement sur la base client.

    Chaque bloc : {"op": ..., "data": {...}, "key": ... (optionnel), "ts": ...}.
    - dédup par « key » dans le lot (anti-duplication multi-fenêtres) ;
    - chaque action appliquée est journalisée (sync_log) avec un hash chaîné ;
    - règles de merge (EF-18) : update LWW par ts, double suppression = no-op,
      double ajout = inséré deux fois.
    Retourne {"applied", "skipped", "errors", "head"}.
    """
    applied = 0
    skipped = 0
    errors = []
    seen_keys = set()
    head = ""
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        head = _head_hash(conn)
        for block in blocks:
            op = block.get("op")
            data = block.get("data") or {}
            key = block.get("key")
            if key is not None:
                if key in seen_keys:
                    skipped += 1
                    continue
                seen_keys.add(key)
            ts = block.get("ts") or data.get("ts") or datetime.now(timezone.utc).isoformat()
            try:
                if op in ("insert_ecriture", "update_ecriture"):
                    err = _validate_ecriture(conn, data)
                    if err:
                        errors.append(f"{op}: {err}")
                        continue
                    etat = data.get("etat") or "brouillon"
                    exercice_id = data.get("exercice_id")
                    if op == "insert_ecriture":
                        # double ajout : on insère (deux ajouts identiques = deux lignes)
                        cur = conn.execute(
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
                        ecriture_id = cur.lastrowid
                    else:
                        ecriture_id = data.get("id")
                        row = conn.execute(
                            "SELECT id FROM ecritures WHERE id = ?", (ecriture_id,)
                        ).fetchone()
                        if not row:
                            skipped += 1  # update d'une écriture supprimée = no-op
                            continue
                        last_ts = _last_ts_for(conn, ecriture_id)
                        if last_ts and ts < last_ts:
                            skipped += 1  # merge LWW : on garde la plus récente
                            continue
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
                                ecriture_id,
                            ),
                        )
                    logged = {**data, "id": ecriture_id} if op == "insert_ecriture" else data
                    head = _log_action(conn, op, ecriture_id, logged, ts, head, enc_key)
                    conn.execute(
                        "UPDATE ecritures SET hash = ? WHERE id = ?", (head, ecriture_id)
                    )
                elif op == "delete_ecriture":
                    ecriture_id = data.get("id")
                    row = conn.execute(
                        "SELECT id FROM ecritures WHERE id = ?", (ecriture_id,)
                    ).fetchone()
                    if not row:
                        skipped += 1  # double suppression : no-op
                        continue
                    conn.execute("DELETE FROM ecritures WHERE id = ?", (ecriture_id,))
                    head = _log_action(conn, op, ecriture_id, data, ts, head, enc_key)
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
                elif op == "insert_immo":
                    cur = conn.execute(
                        """INSERT INTO immobilisations
                           (compte_id, libelle, date_mise_service, valeur_origine, duree_mois, exercice_id, statut)
                           VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (
                            data.get("compte_id"),
                            data.get("libelle", ""),
                            data.get("date_mise_service", ""),
                            float(data.get("valeur_origine", 0) or 0),
                            int(data.get("duree_mois", 60) or 60),
                            data.get("exercice_id"),
                            data.get("statut", "active"),
                        ),
                    )
                    data = {**data, "id": cur.lastrowid}
                elif op == "update_immo":
                    immo_id = data.get("id")
                    row = conn.execute("SELECT * FROM immobilisations WHERE id = ?", (immo_id,)).fetchone()
                    if not row:
                        skipped += 1
                        continue
                    fields = {
                        "compte_id": data.get("compte_id", row["compte_id"]),
                        "libelle": data.get("libelle", row["libelle"]),
                        "date_mise_service": data.get("date_mise_service", row["date_mise_service"]),
                        "valeur_origine": float(data.get("valeur_origine", row["valeur_origine"])),
                        "duree_mois": int(data.get("duree_mois", row["duree_mois"])),
                        "exercice_id": data.get("exercice_id", row["exercice_id"]),
                        "statut": data.get("statut", row["statut"]),
                    }
                    conn.execute(
                        """UPDATE immobilisations SET compte_id=?, libelle=?, date_mise_service=?,
                           valeur_origine=?, duree_mois=?, exercice_id=?, statut=? WHERE id=?""",
                        (*fields.values(), immo_id),
                    )
                elif op == "delete_immo":
                    conn.execute("DELETE FROM immobilisations WHERE id = ?", (data.get("id"),))
                elif op == "lettrer":
                    code = data.get("lettrage_code", "")
                    ids = data.get("ecriture_ids") or []
                    if not code or not isinstance(ids, list):
                        errors.append("lettrer: lettrage_code et ecriture_ids requis")
                        continue
                    for eid in ids:
                        conn.execute(
                            "UPDATE ecritures SET lettrage_code=?, lettrage_date=?, etat='lettree' WHERE id=?",
                            (code, data.get("lettrage_date", ""), eid),
                        )
                elif op == "delettrer":
                    ids = data.get("ecriture_ids") or []
                    for eid in ids:
                        conn.execute(
                            "UPDATE ecritures SET lettrage_code=NULL, lettrage_date=NULL, etat='valide' WHERE id=?",
                            (eid,),
                        )
                else:
                    errors.append(f"Opération inconnue: {op}")
                    continue
                if op not in ("insert_ecriture", "update_ecriture", "delete_ecriture"):
                    head = _log_action(conn, op, None, data, ts, head, enc_key)
                applied += 1
                try:
                    from app.audit import log as _audit_log
                    if op == "insert_ecriture":
                        audit_entity, audit_eid = "ecriture", ecriture_id
                    elif op in ("update_ecriture", "delete_ecriture"):
                        audit_entity, audit_eid = "ecriture", data.get("id")
                    elif op == "lettrer":
                        audit_entity, audit_eid = "ecriture", ",".join(str(i) for i in (data.get("ecriture_ids") or []))
                    else:
                        audit_entity, audit_eid = op, data.get("id")
                    _audit_log(conn, op, user=audit_user, entity=audit_entity,
                               entity_id=audit_eid,
                               details={"op": op, "ts": ts}, hash_commit=head)
                except Exception:
                    pass  # l'audit ne doit jamais bloquer l'opération
            except Exception as exc:
                errors.append(f"{op}: {exc}")
        conn.commit()
    finally:
        conn.close()
    return {"applied": applied, "skipped": skipped, "errors": errors, "head": head}


def dump_db(path: str) -> list[dict]:
    """Exporte le contenu de la base client en JSON (comptes, journaux, exercices, écritures)."""
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    comptes = [dict(r) for r in conn.execute("SELECT * FROM comptes ORDER BY numero")]
    journaux = [dict(r) for r in conn.execute("SELECT * FROM journaux ORDER BY code")]
    exercices = [
        dict(r) for r in conn.execute("SELECT * FROM exercices ORDER BY date_debut, id")
    ]
    ecritures = []
    for r in conn.execute("SELECT * FROM ecritures ORDER BY date, id"):
        d = dict(r)
        d["piece_binaire"] = None  # BLOB non sérialisable en JSON ; dispo via la pièce
        ecritures.append(d)
    immobilisations = [dict(r) for r in conn.execute("SELECT * FROM immobilisations ORDER BY id")]
    conn.close()
    return {
        "schema_version": get_schema_version(path),
        "comptes": comptes,
        "journaux": journaux,
        "exercices": exercices,
        "ecritures": ecritures,
        "immobilisations": immobilisations,
    }
