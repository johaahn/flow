"""PKI minimal par cabinet : certificats utilisateurs (partie publique seule), droits
d'accès user↔client et blob de clés AES par utilisateur.

La génération des paires de clés et des certificats se fait **côté client** (navigateur
de l'admin) : le serveur ne stocke jamais de clé privée. Il enregistre la partie
publique (SPKI / certificat DER), gère la révocation (CRL) et vérifie les signatures
des challenge-response à la connexion.

- `certs` : un certificat public par (cabinet, utilisateur, serial) ; `revoked_at`
  non nul = révoqué (suppression d'utilisateur ou renouvellement) ;
- `rights` : droit d'accès d'un utilisateur à un client du cabinet (actif/désactivé) —
  métadonnée de contrôle d'accès, lue en clair par le serveur pour bloquer ;
- `user_blob` : blob de clés AES de l'utilisateur, enveloppé vers la clé publique de
  son certificat — jamais déchiffrable côté serveur.
"""

import base64
import os
import sqlite3

from app.auth import _init_users_db, _users_conn, get_user_cabinet

PKI_SCHEMA = """
CREATE TABLE IF NOT EXISTS certs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cabinet_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    serial TEXT NOT NULL,
    spki_b64 TEXT NOT NULL,
    cert_der_b64 TEXT NOT NULL,
    not_after TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    revoked_at TEXT,
    UNIQUE (cabinet_id, serial)
);
CREATE TABLE IF NOT EXISTS rights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cabinet_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    client_id TEXT NOT NULL,
    actif INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (cabinet_id, username, client_id)
);
CREATE TABLE IF NOT EXISTS user_blob (
    cabinet_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    wrap_b64 TEXT NOT NULL,
    wrap_prf_b64 TEXT,  -- enveloppé AES-256-GCM vers une clé dérivée du PRF WebAuthn (clé de sécurité)
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (cabinet_id, username)
);
CREATE TABLE IF NOT EXISTS client_exercices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cabinet_id INTEGER NOT NULL,
    client_id TEXT NOT NULL,
    exercice TEXT NOT NULL,
    actif INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (cabinet_id, client_id, exercice)
);
"""


def _init_pki(data_dir: str) -> None:
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.executescript(PKI_SCHEMA)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(user_blob)")}
    if "wrap_prf_b64" not in cols:
        conn.execute("ALTER TABLE user_blob ADD COLUMN wrap_prf_b64 TEXT")
    conn.commit()
    conn.close()


# --- Registre des exercices par client (création réservée à l'expert-comptable) ---


def creer_exercice_client(
    data_dir: str, cabinet_id: int, client_id: str, exercice: str, created_by: str,
) -> tuple[bool, str]:
    """Enregistre un nouvel exercice pour un client. La clé AES de l'exercice est
    générée côté client (expert-comptable) et enveloppée vers les utilisateurs
    autorisés via leur blob — le serveur ne voit que du chiffré."""
    _init_pki(data_dir)
    if not client_id or not exercice:
        return False, "client_id et exercice requis"
    conn = _users_conn(data_dir)
    try:
        conn.execute(
            "INSERT INTO client_exercices (cabinet_id, client_id, exercice, created_by) VALUES (?, ?, ?, ?)",
            (cabinet_id, client_id, str(exercice), created_by),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Exercice déjà enregistré pour ce client"
    conn.close()
    return True, ""


def list_exercices_client(data_dir: str, cabinet_id: int, client_id: str | None = None) -> list[dict]:
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    if client_id:
        rows = conn.execute(
            "SELECT client_id, exercice, actif, created_by, created_at FROM client_exercices "
            "WHERE cabinet_id = ? AND client_id = ? ORDER BY exercice",
            (cabinet_id, client_id),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT client_id, exercice, actif, created_by, created_at FROM client_exercices "
            "WHERE cabinet_id = ? ORDER BY client_id, exercice",
            (cabinet_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def exercice_actif(data_dir: str, cabinet_id: int, client_id: str, exercice: str) -> bool:
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT actif FROM client_exercices WHERE cabinet_id = ? AND client_id = ? AND exercice = ?",
        (cabinet_id, client_id, str(exercice)),
    ).fetchone()
    conn.close()
    return bool(row and row[0])


# --- Phase 5 : réplication des métadonnées (certs publics, droits, exercices) ---


def export_meta(data_dir: str, cabinet_id: int) -> dict:
    """Métadonnées publiques de contrôle d'accès du cabinet (jamais de clé privée,
    jamais de blob chiffré) — pour réplication serveur↔serveur."""
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    certs = [dict(r) for r in conn.execute(
        "SELECT username, serial, spki_b64, cert_der_b64, not_after, revoked_at FROM certs WHERE cabinet_id = ?",
        (cabinet_id,),
    ).fetchall()]
    rights = [dict(r) for r in conn.execute(
        "SELECT username, client_id, actif FROM rights WHERE cabinet_id = ?", (cabinet_id,),
    ).fetchall()]
    exercices = [dict(r) for r in conn.execute(
        "SELECT client_id, exercice, actif, created_by FROM client_exercices WHERE cabinet_id = ?",
        (cabinet_id,),
    ).fetchall()]
    conn.close()
    return {"format": "flow-cabinet-meta", "version": 1, "certs": certs, "rights": rights, "exercices": exercices}


def import_meta(data_dir: str, cabinet_id: int, payload: dict) -> tuple[bool, str]:
    """Importe des métadonnées de contrôle d'accès (réplication multi-serveurs).
    Ignore les serials déjà présents."""
    if not isinstance(payload, dict) or payload.get("format") != "flow-cabinet-meta":
        return False, "Format inconnu (attendu : flow-cabinet-meta)"
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    for c in payload.get("certs", []):
        conn.execute(
            "INSERT OR IGNORE INTO certs (cabinet_id, username, serial, spki_b64, cert_der_b64, not_after, revoked_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (cabinet_id, c.get("username", ""), c.get("serial", ""), c.get("spki_b64", ""),
             c.get("cert_der_b64", ""), c.get("not_after", ""), c.get("revoked_at")),
        )
    for r in payload.get("rights", []):
        conn.execute(
            "INSERT INTO rights (cabinet_id, username, client_id, actif) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (cabinet_id, username, client_id) DO UPDATE SET actif = excluded.actif",
            (cabinet_id, r.get("username", ""), r.get("client_id", ""), r.get("actif", 1)),
        )
    for e in payload.get("exercices", []):
        conn.execute(
            "INSERT OR IGNORE INTO client_exercices (cabinet_id, client_id, exercice, actif, created_by) "
            "VALUES (?, ?, ?, ?, ?)",
            (cabinet_id, e.get("client_id", ""), e.get("exercice", ""), e.get("actif", 1), e.get("created_by", "")),
        )
    conn.commit()
    conn.close()
    return True, ""


def _now() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _check_same_cabinet(data_dir: str, cabinet_id: int, username: str) -> str | None:
    cab = get_user_cabinet(data_dir, username)
    # cabinet_id 0 = super-admin (aucun cabinet)
    if cabinet_id == 0:
        if cab is not None:
            return "Utilisateur d'un autre cabinet"
        return None
    if not cab or cab["id"] != cabinet_id:
        return "Utilisateur d'un autre cabinet"
    return None


# --- Certificats (partie publique) ---


def register_cert(
    data_dir: str, cabinet_id: int, username: str,
    serial: str, spki_b64: str, cert_der_b64: str, not_after: str = "",
) -> tuple[bool, str]:
    """Enregistre la partie publique d'un certificat (généré côté client)."""
    _init_pki(data_dir)
    err = _check_same_cabinet(data_dir, cabinet_id, username)
    if err:
        return False, err
    if not serial or not spki_b64 or not cert_der_b64:
        return False, "serial, spki_b64 et cert_der_b64 sont requis"
    conn = _users_conn(data_dir)
    try:
        conn.execute(
            "INSERT INTO certs (cabinet_id, username, serial, spki_b64, cert_der_b64, not_after) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (cabinet_id, username, serial, spki_b64, cert_der_b64, not_after),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Serial déjà enregistré pour ce cabinet"
    conn.close()
    return True, ""


def renew_cert(
    data_dir: str, cabinet_id: int, username: str,
    serial: str, spki_b64: str, cert_der_b64: str, not_after: str = "",
) -> tuple[bool, str]:
    """Renouvellement par l'admin : révoque le certificat actif de l'utilisateur et
    enregistre le nouveau. Les blobs côté serveur seront re-wrappés vers la nouvelle
    clé publique côté client (l'ancien certificat n'y a plus accès)."""
    _init_pki(data_dir)
    err = _check_same_cabinet(data_dir, cabinet_id, username)
    if err:
        return False, err
    conn = _users_conn(data_dir)
    conn.execute(
        "UPDATE certs SET revoked_at = ? WHERE cabinet_id = ? AND username = ? AND revoked_at IS NULL",
        (_now(), cabinet_id, username),
    )
    try:
        conn.execute(
            "INSERT INTO certs (cabinet_id, username, serial, spki_b64, cert_der_b64, not_after) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (cabinet_id, username, serial, spki_b64, cert_der_b64, not_after),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Serial déjà enregistré pour ce cabinet"
    conn.close()
    return True, ""


def revoke_cert(data_dir: str, cabinet_id: int, username: str, serial: str | None = None) -> str | None:
    """Révoque un certificat (serial précis, ou tous ceux de l'utilisateur)."""
    _init_pki(data_dir)
    err = _check_same_cabinet(data_dir, cabinet_id, username)
    if err:
        return err
    conn = _users_conn(data_dir)
    if serial:
        conn.execute(
            "UPDATE certs SET revoked_at = ? WHERE cabinet_id = ? AND username = ? AND serial = ? AND revoked_at IS NULL",
            (_now(), cabinet_id, username, serial),
        )
    else:
        conn.execute(
            "UPDATE certs SET revoked_at = ? WHERE cabinet_id = ? AND username = ? AND revoked_at IS NULL",
            (_now(), cabinet_id, username),
        )
    conn.commit()
    conn.close()
    return None


def list_crl(data_dir: str, cabinet_id: int) -> list[dict]:
    """CRL interne : serials révoqués (ou expirés) du cabinet."""
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT username, serial, not_after, revoked_at FROM certs "
        "WHERE cabinet_id = ? AND (revoked_at IS NOT NULL OR (not_after != '' AND not_after < ?))",
        (cabinet_id, _now()[:10]),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def list_certs(data_dir: str, cabinet_id: int, username: str | None = None) -> list[dict]:
    """Certificats publics du cabinet (jamais de clé privée) — pour la vue admin."""
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    if username:
        rows = conn.execute(
            "SELECT username, serial, not_after, created_at, revoked_at FROM certs "
            "WHERE cabinet_id = ? AND username = ? ORDER BY created_at DESC",
            (cabinet_id, username),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT username, serial, not_after, created_at, revoked_at FROM certs "
            "WHERE cabinet_id = ? ORDER BY username, created_at DESC",
            (cabinet_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def cert_is_active(data_dir: str, cabinet_id: int, username: str, serial: str) -> bool:
    """Un certificat est utilisable s'il est enregistré, non révoqué et non expiré."""
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT not_after, revoked_at FROM certs WHERE cabinet_id = ? AND username = ? AND serial = ?",
        (cabinet_id, username, serial),
    ).fetchone()
    conn.close()
    if not row:
        return False
    if row[1]:
        return False
    if row[0] and row[0][:10] < _now()[:10]:
        return False
    return True


def get_cert_pub(data_dir: str, cabinet_id: int, username: str, serial: str) -> str | None:
    """SPKI (base64) du certificat actif — partie publique, utilisable pour envelopper."""
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT spki_b64 FROM certs WHERE cabinet_id = ? AND username = ? AND serial = ? AND revoked_at IS NULL",
        (cabinet_id, username, serial),
    ).fetchone()
    conn.close()
    return row[0] if row else None


def verify_signature(spki_b64: str, message: str, signature_b64: str) -> bool:
    """Vérifie une signature RSA-PSS (challenge-response au login)."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    try:
        pub = serialization.load_der_public_key(base64.b64decode(spki_b64))
    except Exception:
        return False
    if not isinstance(pub, rsa.RSAPublicKey):
        return False
    try:
        pub.verify(
            base64.b64decode(signature_b64), message.encode("utf-8"),
            padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.DIGEST_LENGTH),
            hashes.SHA256(),
        )
        return True
    except Exception:
        return False


# --- Droits user↔client (métadonnées de contrôle d'accès, gérées par l'expert-comptable) ---


def set_right(data_dir: str, cabinet_id: int, username: str, client_id: str, actif: bool) -> str | None:
    _init_pki(data_dir)
    err = _check_same_cabinet(data_dir, cabinet_id, username)
    if err:
        return err
    conn = _users_conn(data_dir)
    conn.execute(
        "INSERT INTO rights (cabinet_id, username, client_id, actif, updated_at) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (cabinet_id, username, client_id) DO UPDATE SET actif = excluded.actif, updated_at = excluded.updated_at",
        (cabinet_id, username, client_id, 1 if actif else 0, _now()),
    )
    conn.commit()
    conn.close()
    return None


def get_right(data_dir: str, cabinet_id: int, username: str, client_id: str) -> bool:
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT actif FROM rights WHERE cabinet_id = ? AND username = ? AND client_id = ?",
        (cabinet_id, username, client_id),
    ).fetchone()
    conn.close()
    return bool(row and row[0])


def list_rights(data_dir: str, cabinet_id: int, username: str | None = None) -> list[dict]:
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    if username:
        rows = conn.execute(
            "SELECT username, client_id, actif, updated_at FROM rights WHERE cabinet_id = ? AND username = ?",
            (cabinet_id, username),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT username, client_id, actif, updated_at FROM rights WHERE cabinet_id = ? ORDER BY username, client_id",
            (cabinet_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# --- Blob de clés par utilisateur (enveloppé vers sa clé publique) ---


def get_user_blob(data_dir: str, cabinet_id: int, username: str) -> dict | None:
    _init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT wrap_b64, wrap_prf_b64, version, updated_at FROM user_blob WHERE cabinet_id = ? AND username = ?",
        (cabinet_id, username),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def put_user_blob(
    data_dir: str, cabinet_id: int, username: str, wrap_b64: str, expected_version: int | None = None,
    wrap_prf_b64: str | None = None,
) -> tuple[bool, str, int]:
    """Enregistre/remplace le blob chiffré de l'utilisateur. Si `expected_version` est
    fourni et ne correspond pas à la version courante → conflit (409), comme expected_hash.
    `wrap_prf_b64` : second enveloppement AES-256-GCM des mêmes clés vers une clé
    dérivée du PRF WebAuthn (clé de sécurité type YubiKey)."""
    _init_pki(data_dir)
    err = _check_same_cabinet(data_dir, cabinet_id, username)
    if err:
        return False, err, 0
    if not wrap_b64 and not wrap_prf_b64:
        return False, "wrap_b64 ou wrap_prf_b64 requis", 0
    conn = _users_conn(data_dir)
    cur = conn.execute(
        "SELECT version FROM user_blob WHERE cabinet_id = ? AND username = ?",
        (cabinet_id, username),
    ).fetchone()
    version = (cur[0] if cur else 0) + 1
    if expected_version is not None and cur and cur[0] != expected_version:
        conn.close()
        return False, "Conflit de version", cur[0]
    conn.execute(
        "INSERT INTO user_blob (cabinet_id, username, wrap_b64, wrap_prf_b64, version, updated_at) VALUES (?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (cabinet_id, username) DO UPDATE SET wrap_b64 = excluded.wrap_b64, wrap_prf_b64 = excluded.wrap_prf_b64, version = excluded.version, updated_at = excluded.updated_at",
        (cabinet_id, username, wrap_b64, wrap_prf_b64, version, _now()),
    )
    conn.commit()
    conn.close()
    return True, "", version
