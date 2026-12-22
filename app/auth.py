import hashlib
import os
import re
import sqlite3
import uuid

from flask import Blueprint, jsonify, redirect, render_template, request, session, url_for

from app.rate_limit import rate_limited

auth_bp = Blueprint("auth", __name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _users_db_path(data_dir: str) -> str:
    return os.path.join(data_dir, "users.db")


def _users_conn(data_dir: str) -> sqlite3.Connection:
    from .db_manager import connect
    return connect(_users_db_path(data_dir))



# EF-51 (MVP client) : le rôle « client » (dirigeant) rejoint le périmètre facturation/tiers/banque.
# Rôle « salarié » : interface limitée à ses propres notes de frais (dépôt de
# justificatifs, indications, comptes analytiques, soumission) — jamais la compta.
ROLES = ("super-admin", "administrateur", "expert-comptable", "comptable", "client", "salarie")

TYPES_SOCIETE = ("SCI_IR", "SCI_IS", "SAS_IS")


def _init_users_db(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    conn = _users_conn(data_dir)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS cabinets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'comptable',
            societe TEXT NOT NULL DEFAULT '',
            siren TEXT NOT NULL DEFAULT '',
            type_societe TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS clients (
            id TEXT PRIMARY KEY,
            cabinet_id INTEGER NOT NULL,
            societe TEXT NOT NULL DEFAULT '',
            siren TEXT NOT NULL DEFAULT '',
            type_societe TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    for col, decl in (
        ("role", "TEXT NOT NULL DEFAULT 'comptable'"),
        ("societe", "TEXT NOT NULL DEFAULT ''"),
        ("siren", "TEXT NOT NULL DEFAULT ''"),
        ("type_societe", "TEXT NOT NULL DEFAULT ''"),
        ("cabinet_id", "INTEGER"),
        ("client_id", "TEXT"),  # EF-66 : dossier (client du cabinet) bound au rôle client
    ):
        if col not in cols:
            conn.execute(f"ALTER TABLE users ADD COLUMN {col} {decl}")
    # EF-48 : les utilisateurs historiques sans cabinet rejoignent chacun un
    # cabinet dédié (migration paresseuse, une fois).
    orphans = conn.execute(
        "SELECT username FROM users WHERE cabinet_id IS NULL AND role != 'super-admin'"
    ).fetchall()
    for (username,) in orphans:
        cur = conn.execute(
            "INSERT INTO cabinets (name) VALUES (?)", (f"cabinet-{username}",)
        )
        conn.execute(
            "UPDATE users SET cabinet_id = ? WHERE username = ?", (cur.lastrowid, username)
        )
    conn.commit()
    conn.close()


def create_cabinet(data_dir: str, name: str = "") -> int:
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    cur = conn.execute("INSERT INTO cabinets (name) VALUES (?)", (name,))
    conn.commit()
    cid = cur.lastrowid
    conn.close()
    return cid


def get_user_cabinet(data_dir: str, username: str) -> dict | None:
    """Cabinet auquel appartient l'utilisateur (token = couple cabinet + utilisateur)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT c.id, c.name FROM users u JOIN cabinets c ON c.id = u.cabinet_id "
        "WHERE u.username = ?",
        (username,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
    ).hex()


_MIN_PASSWORD_LEN = 10
_PASSWORD_BLACKLIST = {
    "password", "motdepasse", "qwertyuiop", "azertyuiop", "123456789",
    "12345678910", "adminadmin", "aaaaaaaaaa", "mot de passe",
}


def _validate_password(password: str) -> str | None:
    if not password or len(password) < _MIN_PASSWORD_LEN:
        return f"Mot de passe trop court ({_MIN_PASSWORD_LEN} caractères min.)"
    if password.lower() in _PASSWORD_BLACKLIST:
        return "Mot de passe trop courant, choisissez-en un autre"
    return None


def register_user(
    data_dir: str,
    username: str,
    password: str,
    role: str = "comptable",
    cabinet_id: int | None = None,
    client_id: str | None = None,
    allow_superadmin: bool = False,
) -> tuple[bool, str]:
    _init_users_db(data_dir)
    if not username or len(username) < 3:
        return False, "Nom d'utilisateur trop court (3 caractères min.)"
    if not _EMAIL_RE.match(username):
        return False, "Le nom d'utilisateur doit être un email valide"
    pwd_err = _validate_password(password)
    if pwd_err:
        return False, pwd_err
    if role not in ROLES:
        return False, f"Rôle invalide (attendu : {'/'.join(ROLES)})"
    if role == "super-admin" and not allow_superadmin:
        return False, "Le rôle super-admin ne peut être créé que lors de l'installation (variables d'environnement)"
    conn = _users_conn(data_dir)
    count = conn.execute(
        "SELECT COUNT(*) FROM users WHERE role != 'super-admin'"
    ).fetchone()[0]
    if count == 0 and role != "super-admin":
        role = "administrateur"  # le premier inscrit (hors super-admin) est administrateur
    if cabinet_id is None and role != "super-admin":
        # EF-48 : un nouvel inscrit hors administration fonde son propre cabinet
        cur = conn.execute("INSERT INTO cabinets (name) VALUES (?)", (f"cabinet-{username}",))
        cabinet_id = cur.lastrowid
    salt = os.urandom(16).hex()
    try:
        conn.execute(
            "INSERT INTO users (username, password_hash, salt, role, cabinet_id, client_id) VALUES (?, ?, ?, ?, ?, ?)",
            (username, hash_password(password, salt), salt, role, cabinet_id, client_id),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Cet utilisateur existe déjà"
    conn.close()
    return True, ""


def _user_count(data_dir: str) -> int:
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    count = conn.execute(
        "SELECT COUNT(*) FROM users WHERE role != 'super-admin'"
    ).fetchone()[0]
    conn.close()
    return count


def ensure_superadmin_from_env(data_dir: str) -> bool:
    """Crée le compte super-admin à l'installation si les variables
    FLOW_SUPERADMIN_EMAIL + FLOW_SUPERADMIN_PASSWORD sont définies.
    Le super-admin n'appartient à aucun cabinet (cabinet_id NULL) et son
    mot de passe est configuré à l'installation, jamais via l'API."""
    email = os.environ.get("FLOW_SUPERADMIN_EMAIL", "").strip()
    password = os.environ.get("FLOW_SUPERADMIN_PASSWORD", "")
    if not email or not password:
        return False
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT role FROM users WHERE username = ?", (email,)
    ).fetchone()
    conn.close()
    if row:
        return row[0] == "super-admin"
    ok, err = register_user(
        data_dir, email, password, role="super-admin", allow_superadmin=True,
    )
    return ok


def list_users(data_dir: str, cabinet_id: int | None = None) -> list[dict]:
    """Utilisateurs, scoping EF-48 : si cabinet_id est fourni, seulement ce cabinet."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    if cabinet_id is None:
        rows = conn.execute(
            "SELECT username, role, societe, siren, type_societe, created_at FROM users ORDER BY username"
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT username, role, societe, siren, type_societe, created_at FROM users "
            "WHERE cabinet_id = ? ORDER BY username",
            (cabinet_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# --- Clients d'un cabinet (EF-48) ---


def list_clients(data_dir: str, cabinet_id: int) -> list[dict]:
    """Clients du cabinet — scoping serveur systématique (V-CAB-5)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT id, cabinet_id, societe, siren, type_societe, created_at FROM clients "
        "WHERE cabinet_id = ? ORDER BY societe, id",
        (cabinet_id,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_client(data_dir: str, cabinet_id: int, client_id: str) -> dict | None:
    """Un client, uniquement s'il appartient bien au cabinet (sinon None)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, cabinet_id, societe, siren, type_societe, created_at FROM clients "
        "WHERE id = ? AND cabinet_id = ?",
        (client_id, cabinet_id),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def _validate_type_societe(type_societe: str) -> str | None:
    if type_societe not in ("", *TYPES_SOCIETE):
        return f"Type de société invalide (attendu : {'/'.join(TYPES_SOCIETE)})"
    return None


def create_client(
    data_dir: str,
    cabinet_id: int,
    societe: str = "",
    siren: str = "",
    type_societe: str = "",
) -> tuple[str | None, str]:
    """Crée un client dans le cabinet. Retourne (id, erreur)."""
    _init_users_db(data_dir)
    err = _validate_type_societe(type_societe)
    if err:
        return None, err
    cid = "c-" + uuid.uuid4().hex[:16]
    conn = _users_conn(data_dir)
    conn.execute(
        "INSERT INTO clients (id, cabinet_id, societe, siren, type_societe) VALUES (?, ?, ?, ?, ?)",
        (cid, cabinet_id, societe or "", siren or "", type_societe or ""),
    )
    conn.commit()
    conn.close()
    return cid, ""


def update_client(
    data_dir: str,
    cabinet_id: int,
    client_id: str,
    societe: str | None = None,
    siren: str | None = None,
    type_societe: str | None = None,
) -> str | None:
    """Modifie un client du cabinet. Retourne une erreur ou None si OK."""
    _init_users_db(data_dir)
    if type_societe is not None:
        err = _validate_type_societe(type_societe)
        if err:
            return err
    if get_client(data_dir, cabinet_id, client_id) is None:
        return "Client introuvable dans ce cabinet"
    conn = _users_conn(data_dir)
    if societe is not None:
        conn.execute("UPDATE clients SET societe = ? WHERE id = ? AND cabinet_id = ?",
                     (societe, client_id, cabinet_id))
    if siren is not None:
        conn.execute("UPDATE clients SET siren = ? WHERE id = ? AND cabinet_id = ?",
                     (siren, client_id, cabinet_id))
    if type_societe is not None:
        conn.execute("UPDATE clients SET type_societe = ? WHERE id = ? AND cabinet_id = ?",
                     (type_societe, client_id, cabinet_id))
    conn.commit()
    conn.close()
    return None


def delete_client(data_dir: str, cabinet_id: int, client_id: str) -> str | None:
    if get_client(data_dir, cabinet_id, client_id) is None:
        return "Client introuvable dans ce cabinet"
    conn = _users_conn(data_dir)
    conn.execute("DELETE FROM clients WHERE id = ? AND cabinet_id = ?", (client_id, cabinet_id))
    conn.commit()
    conn.close()
    return None


def update_user(
    data_dir: str,
    username: str,
    role: str | None = None,
    password: str | None = None,
    societe: str | None = None,
    siren: str | None = None,
    type_societe: str | None = None,
) -> str | None:
    """Modifie un utilisateur. Retourne une erreur ou None si OK."""
    _init_users_db(data_dir)
    if role is not None and role not in ROLES:
        return f"Rôle invalide (attendu : {'/'.join(ROLES)})"
    if role == "super-admin":
        return "Le rôle super-admin ne peut pas être attribué depuis l'application"
    if password is not None:
        pwd_err = _validate_password(password)
        if pwd_err:
            return pwd_err
    conn = _users_conn(data_dir)
    row = conn.execute("SELECT role FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        conn.close()
        return "Utilisateur introuvable"
    if row[0] == "super-admin":
        conn.close()
        return "Impossible de modifier un compte super-admin"
    if role is not None and row[0] == "administrateur" and role != "administrateur":
        admins = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'administrateur'"
        ).fetchone()[0]
        if admins <= 1:
            conn.close()
            return "Impossible de rétrograder le dernier administrateur"
    if role is not None:
        conn.execute("UPDATE users SET role = ? WHERE username = ?", (role, username))
    if password is not None:
        salt = os.urandom(16).hex()
        conn.execute(
            "UPDATE users SET password_hash = ?, salt = ? WHERE username = ?",
            (hash_password(password, salt), salt, username),
        )
    if societe is not None:
        conn.execute("UPDATE users SET societe = ? WHERE username = ?", (societe, username))
    if siren is not None:
        conn.execute("UPDATE users SET siren = ? WHERE username = ?", (siren, username))
    if type_societe is not None:
        if type_societe not in ("", *TYPES_SOCIETE):
            conn.close()
            return f"Type de société invalide (attendu : {'/'.join(TYPES_SOCIETE)})"
        conn.execute("UPDATE users SET type_societe = ? WHERE username = ?", (type_societe, username))
    conn.commit()
    conn.close()
    return None


def delete_user(data_dir: str, username: str, current: str) -> str | None:
    _init_users_db(data_dir)
    if username == current:
        return "Impossible de supprimer son propre compte"
    conn = _users_conn(data_dir)
    row = conn.execute("SELECT role FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        conn.close()
        return "Utilisateur introuvable"
    if row[0] == "super-admin":
        conn.close()
        return "Impossible de supprimer un compte super-admin"
    if row[0] == "administrateur":
        admins = conn.execute(
            "SELECT COUNT(*) FROM users WHERE role = 'administrateur'"
        ).fetchone()[0]
        if admins <= 1:
            conn.close()
            return "Impossible de supprimer le dernier administrateur"
    conn.execute("DELETE FROM users WHERE username = ?", (username,))
    conn.commit()
    conn.close()
    return None


def get_user_profile(data_dir: str, username: str) -> dict | None:
    """Retourne le profil complet d'un utilisateur (rôle, société, SIREN, type de société)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT username, role, societe, siren, type_societe FROM users WHERE username = ?",
        (username,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def verify_user(data_dir: str, username: str, password: str) -> str | None:
    """Retourne le rôle de l'utilisateur si les identifiants sont valides, sinon None."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute(
        "SELECT password_hash, salt, role FROM users WHERE username = ?", (username,)
    ).fetchone()
    conn.close()
    if not row:
        return None
    if hash_password(password, row[1]) != row[0]:
        return None
    return row[2] or "comptable"


def get_user_salt(data_dir: str, username: str) -> str | None:
    """Sel PBKDF2 public de l'utilisateur (non secret) pour la dérivation de clé côté client."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    row = conn.execute("SELECT salt FROM users WHERE username = ?", (username,)).fetchone()
    conn.close()
    return row[0] if row else None


def get_user_client_id(data_dir: str, username: str) -> str | None:
    """EF-66 : dossier (client du cabinet) auquel l'utilisateur est lié (rôle client)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    if "client_id" not in cols:
        conn.close()
        return None
    row = conn.execute("SELECT client_id FROM users WHERE username = ?", (username,)).fetchone()
    conn.close()
    return row[0] if row else None


@auth_bp.route("/login", methods=["GET", "POST"])
@rate_limited
def login():
    from flask import current_app

    if request.method == "POST":
        data = request.get_json(silent=True) or request.form
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        role = verify_user(current_app.config["DATA_DIR"], username, password)
        from app.security_log import log_event
        if role:
            cab = get_user_cabinet(current_app.config["DATA_DIR"], username)
            log_event(current_app.config["DATA_DIR"], "login_ok", user=username,
                      cabinet_id=cab["id"] if cab else None)
        else:
            log_event(current_app.config["DATA_DIR"], "login_failed", user=username,
                      detail=request.remote_addr or "")
        if role:
            cabinet = get_user_cabinet(current_app.config["DATA_DIR"], username)
            session.clear()
            session.permanent = True
            session["user"] = username
            session["role"] = role
            session["cabinet_id"] = cabinet["id"] if cabinet else None
            if request.is_json:
                return jsonify({
                    "ok": True, "user": username, "role": role,
                    "salt": get_user_salt(current_app.config["DATA_DIR"], username),
                })
            return redirect(url_for("index"))
        if request.is_json:
            return jsonify({"ok": False, "error": "Identifiants invalides"}), 401
        return render_template("login.html", error="Identifiants invalides"), 401
    if "user" in session:
        return redirect(url_for("index"))
    return render_template("login.html")


@auth_bp.route("/register", methods=["POST"])
@rate_limited
def register():
    from flask import current_app

    import os
    production = os.environ.get("FLOW_PRODUCTION") == "1" or os.environ.get("FLASK_ENV") == "production"
    open_registration = os.environ.get("FLOW_OPEN_REGISTRATION") == "1"
    if production and not open_registration and _user_count(current_app.config["DATA_DIR"]) > 0:
        msg = "Inscription fermée : contacter l'administrateur"
        if request.is_json:
            return jsonify({"ok": False, "error": msg}), 403
        return render_template("login.html", error=msg), 403

    data = request.get_json(silent=True) or request.form
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    ok, error = register_user(current_app.config["DATA_DIR"], username, password)
    if ok:
        from app.security_log import log_event
        cab = get_user_cabinet(current_app.config["DATA_DIR"], username)
        log_event(current_app.config["DATA_DIR"], "register", user=username,
                  cabinet_id=cab["id"] if cab else None)
    if not ok:
        if request.is_json:
            return jsonify({"ok": False, "error": error}), 400
        return render_template("login.html", error=error), 400
    cabinet = get_user_cabinet(current_app.config["DATA_DIR"], username)
    session.clear()
    session.permanent = True
    session["user"] = username
    session["role"] = "administrateur" if _user_count(current_app.config["DATA_DIR"]) == 1 else "comptable"
    session["cabinet_id"] = cabinet["id"] if cabinet else None
    if request.is_json:
        return jsonify({
            "ok": True, "user": username,
            "salt": get_user_salt(current_app.config["DATA_DIR"], username),
        })
    return redirect(url_for("index"))


@auth_bp.route("/logout", methods=["POST", "GET"])
def logout():
    session.clear()
    if request.is_json:
        return jsonify({"ok": True})
    return redirect(url_for("auth.login"))


@auth_bp.route("/api/me")
def me():
    if "user" not in session:
        return jsonify({"ok": False, "error": "Non authentifié"}), 401
    from flask import current_app
    cabinet = get_user_cabinet(current_app.config["DATA_DIR"], session["user"])
    return jsonify({
        "ok": True, "user": session["user"], "role": session.get("role", "comptable"),
        "salt": get_user_salt(current_app.config["DATA_DIR"], session["user"]),
        "cabinet": cabinet,
    })
