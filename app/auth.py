import hashlib
import os
import re
import secrets
import sqlite3

from flask import Blueprint, jsonify, redirect, render_template, request, session, url_for

auth_bp = Blueprint("auth", __name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _users_db_path(data_dir: str) -> str:
    return os.path.join(data_dir, "users.db")


ROLES = ("administrateur", "expert-comptable", "comptable")

TYPES_SOCIETE = ("SCI_IR", "SCI_IS", "SAS_IS")


def _init_users_db(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS cabinets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nom TEXT NOT NULL,
            token TEXT UNIQUE,               -- token_cabinet
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS clients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cabinet_id INTEGER NOT NULL REFERENCES cabinets(id),
            societe TEXT NOT NULL DEFAULT '',
            siren TEXT NOT NULL DEFAULT '',
            type_societe TEXT NOT NULL DEFAULT '',
            token TEXT UNIQUE,               -- token_client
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
            cabinet_id INTEGER REFERENCES cabinets(id),
            societe TEXT NOT NULL DEFAULT '',
            siren TEXT NOT NULL DEFAULT '',
            type_societe TEXT NOT NULL DEFAULT '',
            token TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    for col, decl in (
        ("role", "TEXT NOT NULL DEFAULT 'comptable'"),
        ("cabinet_id", "INTEGER"),
        ("societe", "TEXT NOT NULL DEFAULT ''"),
        ("siren", "TEXT NOT NULL DEFAULT ''"),
        ("type_societe", "TEXT NOT NULL DEFAULT ''"),
        ("token", "TEXT"),
    ):
        if col not in cols:
            conn.execute(f"ALTER TABLE users ADD COLUMN {col} {decl}")
    conn.commit()
    conn.close()


def new_token() -> str:
    """Token d'accès par utilisateur (EF-26) : sert de mot de passe."""
    return secrets.token_urlsafe(32)


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
    ).hex()


def register_user(
    data_dir: str, username: str, password: str, role: str = "comptable",
    cabinet_id: int | None = None,
) -> tuple[bool, str, str]:
    """Crée un utilisateur (éventuellement rattaché à un cabinet).

    Retourne (ok, erreur, token) — le token sert de mot de passe.
    """
    _init_users_db(data_dir)
    if not username or len(username) < 3:
        return False, "Nom d'utilisateur trop court (3 caractères min.)", ""
    if not _EMAIL_RE.match(username):
        return False, "Le nom d'utilisateur doit être un email valide", ""
    if not password or len(password) < 8:
        return False, "Mot de passe trop court (8 caractères min.)", ""
    if role not in ROLES:
        return False, f"Rôle invalide (attendu : {'/'.join(ROLES)})", ""
    conn = sqlite3.connect(_users_db_path(data_dir))
    count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if count == 0:
        role = "administrateur"  # le premier inscrit est administrateur
    salt = os.urandom(16).hex()
    token = new_token()
    try:
        conn.execute(
            "INSERT INTO users (username, password_hash, salt, role, cabinet_id, token) VALUES (?, ?, ?, ?, ?, ?)",
            (username, hash_password(password, salt), salt, role, cabinet_id, token),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Cet utilisateur existe déjà", ""
    conn.close()
    return True, "", token


def _user_count(data_dir: str) -> int:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    conn.close()
    return count


def list_users(data_dir: str) -> list[dict]:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT username, role, cabinet_id, societe, siren, type_societe, created_at FROM users ORDER BY username"
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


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
    if password is not None and len(password) < 8:
        return "Mot de passe trop court (8 caractères min.)"
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute("SELECT role FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        conn.close()
        return "Utilisateur introuvable"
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
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute("SELECT role FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        conn.close()
        return "Utilisateur introuvable"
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
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT username, role, cabinet_id, societe, siren, type_societe FROM users WHERE username = ?",
        (username,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def verify_user(data_dir: str, username: str, password: str) -> str | None:
    """Retourne le rôle de l'utilisateur si les identifiants sont valides, sinon None."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute(
        "SELECT password_hash, salt, role FROM users WHERE username = ?", (username,)
    ).fetchone()
    conn.close()
    if not row:
        return None
    if hash_password(password, row[1]) != row[0]:
        return None
    return row[2] or "comptable"


def get_user_by_token(data_dir: str, token: str) -> dict | None:
    """Retourne l'utilisateur porteur de ce token (EF-26 : le token sert de mot de passe)."""
    if not token:
        return None
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT username, role, cabinet_id, societe, siren, type_societe FROM users WHERE token = ?",
        (token,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def verify_user_token(data_dir: str, username: str, token: str) -> str | None:
    """Vérifie le couple (username, token). Retourne le rôle si valide, sinon None."""
    u = get_user_by_token(data_dir, token)
    if u and u["username"] == username:
        return u["role"] or "comptable"
    return None


def regenerate_token(data_dir: str, username: str) -> tuple[bool, str, str]:
    """Régénère le token d'un utilisateur (révocation de l'ancien). Retourne (ok, err, token)."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute("SELECT username FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        conn.close()
        return False, "Utilisateur introuvable", ""
    token = new_token()
    conn.execute("UPDATE users SET token = ? WHERE username = ?", (token, username))
    conn.commit()
    conn.close()
    return True, "", token


# --- Cabinets et clients (hiérarchie serveur : cabinets -> users + clients) ---


def create_cabinet(data_dir: str, nom: str) -> tuple[bool, str, int | None, str]:
    """Crée un cabinet. Retourne (ok, err, cabinet_id, token_cabinet)."""
    _init_users_db(data_dir)
    if not nom or not nom.strip():
        return False, "Nom de cabinet requis", None, ""
    conn = sqlite3.connect(_users_db_path(data_dir))
    token = new_token()
    try:
        cur = conn.execute(
            "INSERT INTO cabinets (nom, token) VALUES (?, ?)", (nom.strip(), token)
        )
        conn.commit()
        cid = cur.lastrowid
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Erreur de création", None, ""
    conn.close()
    return True, "", cid, token


def list_cabinets(data_dir: str) -> list[dict]:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """SELECT c.id, c.nom, c.created_at,
                  (SELECT COUNT(*) FROM users u WHERE u.cabinet_id = c.id) AS nb_users,
                  (SELECT COUNT(*) FROM clients cl WHERE cl.cabinet_id = c.id) AS nb_clients
           FROM cabinets c ORDER BY c.id"""
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_cabinet_by_token(data_dir: str, token: str) -> dict | None:
    """Résout un token_cabinet -> cabinet (le token_cabinet identifie le cabinet)."""
    if not token:
        return None
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT id, nom, token FROM cabinets WHERE token = ?", (token,)).fetchone()
    conn.close()
    return dict(row) if row else None


def create_client(
    data_dir: str, cabinet_id: int, societe: str = "", siren: str = "", type_societe: str = ""
) -> tuple[bool, str, int | None, str]:
    """Crée un client dans un cabinet. Retourne (ok, err, client_id, token_client)."""
    _init_users_db(data_dir)
    if type_societe and type_societe not in ("", *TYPES_SOCIETE):
        return False, f"Type de société invalide (attendu : {'/'.join(TYPES_SOCIETE)})", None, ""
    conn = sqlite3.connect(_users_db_path(data_dir))
    if not conn.execute("SELECT id FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone():
        conn.close()
        return False, "Cabinet introuvable", None, ""
    token = new_token()
    cur = conn.execute(
        "INSERT INTO clients (cabinet_id, societe, siren, type_societe, token) VALUES (?, ?, ?, ?, ?)",
        (cabinet_id, societe, siren, type_societe, token),
    )
    conn.commit()
    cid = cur.lastrowid
    conn.close()
    return True, "", cid, token


def list_clients(data_dir: str, cabinet_id: int | None = None) -> list[dict]:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    if cabinet_id is None:
        rows = conn.execute(
            "SELECT id, cabinet_id, societe, siren, type_societe, created_at FROM clients ORDER BY id"
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, cabinet_id, societe, siren, type_societe, created_at FROM clients WHERE cabinet_id = ? ORDER BY id",
            (cabinet_id,),
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_client(data_dir: str, client_id: int) -> dict | None:
    """Retourne un client par id (avec son cabinet)."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, cabinet_id, societe, siren, type_societe FROM clients WHERE id = ?",
        (client_id,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def get_client_by_token(data_dir: str, token_client: str) -> dict | None:
    """Résout un token_client -> client + son cabinet (token_cabinet)."""
    if not token_client:
        return None
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        """SELECT cl.id, cl.cabinet_id, cl.societe, cl.siren, cl.type_societe,
                  cl.token AS token_client, c.token AS token_cabinet, c.nom AS cabinet_nom
           FROM clients cl JOIN cabinets c ON c.id = cl.cabinet_id
           WHERE cl.token = ?""",
        (token_client,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def regenerate_client_token(data_dir: str, client_id: int) -> tuple[bool, str, str]:
    """Régénère le token_client (révocation de l'ancien). Retourne (ok, err, token)."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    if not conn.execute("SELECT id FROM clients WHERE id = ?", (client_id,)).fetchone():
        conn.close()
        return False, "Client introuvable", ""
    token = new_token()
    conn.execute("UPDATE clients SET token = ? WHERE id = ?", (token, client_id))
    conn.commit()
    conn.close()
    return True, "", token


def regenerate_cabinet_token(data_dir: str, cabinet_id: int) -> tuple[bool, str, str]:
    """Régénère le token_cabinet (révoque l'ancien). Retourne (ok, err, token)."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    if not conn.execute("SELECT id FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone():
        conn.close()
        return False, "Cabinet introuvable", ""
    token = new_token()
    conn.execute("UPDATE cabinets SET token = ? WHERE id = ?", (token, cabinet_id))
    conn.commit()
    conn.close()
    return True, "", token


def delete_cabinet(data_dir: str, cabinet_id: int) -> str | None:
    """Supprime un cabinet VIDE (aucun utilisateur ni client). Retourne une erreur ou None."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    if not conn.execute("SELECT id FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone():
        conn.close()
        return "Cabinet introuvable"
    nb_u = conn.execute("SELECT COUNT(*) FROM users WHERE cabinet_id = ?", (cabinet_id,)).fetchone()[0]
    nb_c = conn.execute("SELECT COUNT(*) FROM clients WHERE cabinet_id = ?", (cabinet_id,)).fetchone()[0]
    if nb_u or nb_c:
        conn.close()
        return f"Cabinet non vide ({nb_u} utilisateur(s), {nb_c} client(s)) : supprimer d'abord son contenu"
    conn.execute("DELETE FROM cabinets WHERE id = ?", (cabinet_id,))
    conn.commit()
    conn.close()
    return None


def update_client(
    data_dir: str, client_id: int, societe: str | None = None, siren: str | None = None,
    type_societe: str | None = None,
) -> str | None:
    """Modifie les infos légales d'un client. Retourne une erreur ou None si OK."""
    _init_users_db(data_dir)
    if type_societe is not None and type_societe not in ("", *TYPES_SOCIETE):
        return f"Type de société invalide (attendu : {'/'.join(TYPES_SOCIETE)})"
    conn = sqlite3.connect(_users_db_path(data_dir))
    if not conn.execute("SELECT id FROM clients WHERE id = ?", (client_id,)).fetchone():
        conn.close()
        return "Client introuvable"
    if societe is not None:
        conn.execute("UPDATE clients SET societe = ? WHERE id = ?", (societe, client_id))
    if siren is not None:
        conn.execute("UPDATE clients SET siren = ? WHERE id = ?", (siren, client_id))
    if type_societe is not None:
        conn.execute("UPDATE clients SET type_societe = ? WHERE id = ?", (type_societe, client_id))
    conn.commit()
    conn.close()
    return None


def get_cabinet_by_id(data_dir: str, cabinet_id: int) -> dict | None:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT id, nom, token FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def parse_combined_token(data_dir: str, combined: str) -> tuple[dict | None, dict | None]:
    """Décompose un token fusionné « [token_cabinet]-[token_user] ».

    Les tokens urlsafe pouvant contenir '-', on teste chaque token_cabinet connu
    comme préfixe suivi de '-'. Retourne (cabinet, user) ou (None, None).
    """
    if not combined:
        return None, None
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.row_factory = sqlite3.Row
    for cab in conn.execute("SELECT id, nom, token FROM cabinets WHERE token IS NOT NULL").fetchall():
        prefix = cab["token"] + "-"
        if combined.startswith(prefix):
            user_token = combined[len(prefix):]
            u = conn.execute(
                "SELECT username, role, cabinet_id FROM users WHERE token = ?", (user_token,)
            ).fetchone()
            conn.close()
            if u and u["cabinet_id"] == cab["id"]:
                return dict(cab), dict(u)
            return None, None
    conn.close()
    return None, None


def verify_combined_token(data_dir: str, username: str, combined: str) -> tuple[str | None, dict | None]:
    """Vérifie le token fusionné : retourne (role, cabinet) si valide, sinon (None, None)."""
    cab, u = parse_combined_token(data_dir, combined)
    if u and u["username"] == username:
        return (u.get("role") or "comptable"), cab
    return None, None


def get_user_by_any_token(data_dir: str, token: str) -> dict | None:
    """Accepte le token utilisateur seul OU le token fusionné [token_cabinet]-[token_user]."""
    u = get_user_by_token(data_dir, token)
    if u:
        return u
    _cab, cu = parse_combined_token(data_dir, token)
    if cu:
        return get_user_profile(data_dir, cu["username"])
    return None


def get_user_salt(data_dir: str, username: str) -> str | None:
    """Sel PBKDF2 public de l'utilisateur (non secret) pour la dérivation de clé côté client."""
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute("SELECT salt FROM users WHERE username = ?", (username,)).fetchone()
    conn.close()
    return row[0] if row else None


@auth_bp.route("/login", methods=["GET", "POST"])
def login():
    from flask import current_app

    if request.method == "POST":
        data = request.get_json(silent=True) or request.form
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        token = data.get("token") or ""
        # EF-26 : le token sert de mot de passe — on accepte le token utilisateur seul
        # OU le token fusionné « [token_cabinet]-[token_user] ».
        cabinet = None
        if token:
            role, cabinet = verify_combined_token(current_app.config["DATA_DIR"], username, token)
            if role is None:
                role = verify_user_token(current_app.config["DATA_DIR"], username, token)
        else:
            role = verify_user(current_app.config["DATA_DIR"], username, password)
        if role:
            session.clear()
            session["user"] = username
            session["role"] = role
            profile = get_user_profile(current_app.config["DATA_DIR"], username)
            session["cabinet_id"] = profile.get("cabinet_id") if profile else None
            if request.is_json:
                # nom de session = « nom cabinet - nom utilisateur » (renvoyé par le serveur)
                session_name = None
                token_cabinet = None
                if cabinet:
                    session_name = f"{cabinet['nom']} - {username}"
                    token_cabinet = cabinet["token"]
                elif profile and profile.get("cabinet_id"):
                    cab = get_cabinet_by_id(current_app.config["DATA_DIR"], profile["cabinet_id"])
                    if cab:
                        session_name = f"{cab['nom']} - {username}"
                        token_cabinet = cab["token"]
                return jsonify({
                    "ok": True, "user": username, "role": role,
                    "salt": get_user_salt(current_app.config["DATA_DIR"], username),
                    "session_name": session_name, "token_cabinet": token_cabinet,
                })
            return redirect(url_for("index"))
        if request.is_json:
            return jsonify({"ok": False, "error": "Identifiants invalides"}), 401
        return render_template("login.html", error="Identifiants invalides"), 401
    if "user" in session:
        return redirect(url_for("index"))
    return render_template("login.html")


@auth_bp.route("/register", methods=["POST"])
def register():
    from flask import current_app

    data = request.get_json(silent=True) or request.form
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    ok, error, token = register_user(current_app.config["DATA_DIR"], username, password)
    if not ok:
        if request.is_json:
            return jsonify({"ok": False, "error": error}), 400
        return render_template("login.html", error=error), 400
    session.clear()
    session["user"] = username
    session["role"] = "administrateur" if _user_count(current_app.config["DATA_DIR"]) == 1 else "comptable"
    session["cabinet_id"] = None
    if request.is_json:
        return jsonify({
            "ok": True, "user": username, "token": token,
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
    from flask import current_app
    if "user" in session:
        username, role, cabinet_id = session["user"], session.get("role", "comptable"), session.get("cabinet_id")
    else:
        u = get_user_by_any_token(current_app.config["DATA_DIR"], request.headers.get("X-Flow-User-Token", ""))
        if not u:
            return jsonify({"ok": False, "error": "Non authentifié"}), 401
        username, role, cabinet_id = u["username"], u.get("role") or "comptable", u.get("cabinet_id")
    return jsonify({
        "ok": True, "user": username, "role": role, "cabinet_id": cabinet_id,
        "salt": get_user_salt(current_app.config["DATA_DIR"], username),
    })
