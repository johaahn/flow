import hashlib
import os
import re
import sqlite3

from flask import Blueprint, jsonify, redirect, render_template, request, session, url_for

auth_bp = Blueprint("auth", __name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _users_db_path(data_dir: str) -> str:
    return os.path.join(data_dir, "users.db")


def _init_users_db(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    conn = sqlite3.connect(_users_db_path(data_dir))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.commit()
    conn.close()


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
    ).hex()


def register_user(data_dir: str, username: str, password: str) -> tuple[bool, str]:
    _init_users_db(data_dir)
    if not username or len(username) < 3:
        return False, "Nom d'utilisateur trop court (3 caractères min.)"
    if not _EMAIL_RE.match(username):
        return False, "Le nom d'utilisateur doit être un email valide"
    if not password or len(password) < 8:
        return False, "Mot de passe trop court (8 caractères min.)"
    salt = os.urandom(16).hex()
    conn = sqlite3.connect(_users_db_path(data_dir))
    try:
        conn.execute(
            "INSERT INTO users (username, password_hash, salt) VALUES (?, ?, ?)",
            (username, hash_password(password, salt), salt),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return False, "Cet utilisateur existe déjà"
    conn.close()
    return True, ""


def verify_user(data_dir: str, username: str, password: str) -> bool:
    _init_users_db(data_dir)
    conn = sqlite3.connect(_users_db_path(data_dir))
    row = conn.execute(
        "SELECT password_hash, salt FROM users WHERE username = ?", (username,)
    ).fetchone()
    conn.close()
    if not row:
        return False
    return hash_password(password, row[1]) == row[0]


@auth_bp.route("/login", methods=["GET", "POST"])
def login():
    from flask import current_app

    if request.method == "POST":
        data = request.get_json(silent=True) or request.form
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        if verify_user(current_app.config["DATA_DIR"], username, password):
            session.clear()
            session["user"] = username
            if request.is_json:
                return jsonify({"ok": True, "user": username})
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
    ok, error = register_user(current_app.config["DATA_DIR"], username, password)
    if not ok:
        if request.is_json:
            return jsonify({"ok": False, "error": error}), 400
        return render_template("login.html", error=error), 400
    session.clear()
    session["user"] = username
    if request.is_json:
        return jsonify({"ok": True, "user": username})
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
    return jsonify({"ok": True, "user": session["user"]})
