"""Espace super-admin : administration multi-cabinets SANS accès aux données.

Le super-admin voit uniquement des métadonnées (cabinets, utilisateurs, tailles
de fichiers, logs de sécurité). Les vaults restent des blobs chiffrés AES-GCM :
aucune route ici ne déchiffre quoi que ce soit. Le compte est créé à
l'installation via FLOW_SUPERADMIN_EMAIL / FLOW_SUPERADMIN_PASSWORD.
"""

import os
import shutil
import sqlite3

from flask import Blueprint, current_app, jsonify, request, send_file, session

from app.auth import _users_conn, create_cabinet
from app.security_log import log_event, read_events
from app.vault import client_vault_dir

superadmin_bp = Blueprint("superadmin", __name__, url_prefix="/api/superadmin")


def _require_superadmin():
    if session.get("role") != "super-admin":
        return jsonify({"ok": False, "error": "Accès réservé au rôle super-admin"}), 403
    return None


def _dir_size(path: str) -> int:
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total


def _cabinets_root(data_dir: str) -> str:
    return os.path.join(data_dir, "cabinets")


def _list_cabinets(data_dir: str) -> list[dict]:
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    cabinets = [dict(r) for r in conn.execute("SELECT id, name, created_at FROM cabinets ORDER BY id")]
    users_count = {
        r["cabinet_id"]: r["n"]
        for r in conn.execute(
            "SELECT cabinet_id, COUNT(*) AS n FROM users WHERE cabinet_id IS NOT NULL GROUP BY cabinet_id"
        )
    }
    clients_count = {
        r["cabinet_id"]: r["n"]
        for r in conn.execute(
            "SELECT cabinet_id, COUNT(*) AS n FROM clients GROUP BY cabinet_id"
        )
    }
    conn.close()
    out = []
    for cab in cabinets:
        cid = cab["id"]
        cab_dir = os.path.join(_cabinets_root(data_dir), str(cid))
        out.append({
            **cab,
            "users": users_count.get(cid, 0),
            "clients": clients_count.get(cid, 0),
            "size_bytes": _dir_size(cab_dir) if os.path.isdir(cab_dir) else 0,
        })
    return out


@superadmin_bp.route("/cabinets")
def list_cabinets():
    err = _require_superadmin()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    return jsonify({"ok": True, "cabinets": _list_cabinets(data_dir),
                    "total_size_bytes": _dir_size(_cabinets_root(data_dir))})


@superadmin_bp.route("/cabinets/<int:cabinet_id>")
def cabinet_detail(cabinet_id: int):
    err = _require_superadmin()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    cab = conn.execute("SELECT id, name, created_at FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone()
    if not cab:
        conn.close()
        return jsonify({"ok": False, "error": "Cabinet introuvable"}), 404
    users = [dict(r) for r in conn.execute(
        "SELECT username, role, societe, siren, type_societe, created_at FROM users "
        "WHERE cabinet_id = ? ORDER BY username", (cabinet_id,))]
    clients = [dict(r) for r in conn.execute(
        "SELECT id, societe, siren, type_societe, created_at FROM clients "
        "WHERE cabinet_id = ? ORDER BY societe", (cabinet_id,))]
    conn.close()
    clients_out = []
    for c in clients:
        cdir = client_vault_dir(data_dir, cabinet_id, c["id"])
        clients_out.append({**c, "size_bytes": _dir_size(cdir) if os.path.isdir(cdir) else 0})
    cab_dir = os.path.join(_cabinets_root(data_dir), str(cabinet_id))
    return jsonify({
        "ok": True,
        "cabinet": dict(cab),
        "users": users,
        "clients": clients_out,
        "size_bytes": _dir_size(cab_dir) if os.path.isdir(cab_dir) else 0,
    })


@superadmin_bp.route("/cabinets/<int:cabinet_id>/logs")
def cabinet_logs(cabinet_id: int):
    err = _require_superadmin()
    if err:
        return err
    limit = min(int(request.args.get("limit", "200")), 2000)
    events = read_events(current_app.config["DATA_DIR"], cabinet_id=cabinet_id, limit=limit)
    return jsonify({"ok": True, "events": events})


@superadmin_bp.route("/cabinets", methods=["POST"])
def create_cabinet_route():
    err = _require_superadmin()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    name = (request.get_json(silent=True) or {}).get("name", "")
    cid = create_cabinet(data_dir, name)
    log_event(data_dir, "cabinet_created", user=session.get("user", ""), cabinet_id=cid, detail=name)
    return jsonify({"ok": True, "id": cid})


@superadmin_bp.route("/cabinets/<int:cabinet_id>/delete", methods=["POST"])
def delete_cabinet_route(cabinet_id: int):
    err = _require_superadmin()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    conn = _users_conn(data_dir)
    cab = conn.execute("SELECT id FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone()
    if not cab:
        conn.close()
        return jsonify({"ok": False, "error": "Cabinet introuvable"}), 404
    conn.execute("DELETE FROM clients WHERE cabinet_id = ?", (cabinet_id,))
    conn.execute("DELETE FROM users WHERE cabinet_id = ?", (cabinet_id,))
    conn.execute("DELETE FROM cabinets WHERE id = ?", (cabinet_id,))
    conn.commit()
    conn.close()
    cab_dir = os.path.join(_cabinets_root(data_dir), str(cabinet_id))
    if os.path.isdir(cab_dir):
        shutil.rmtree(cab_dir)
    log_event(data_dir, "cabinet_deleted", user=session.get("user", ""), cabinet_id=cabinet_id)
    return jsonify({"ok": True})


@superadmin_bp.route("/cabinets/<int:cabinet_id>/backup", methods=["POST"])
def backup_cabinet(cabinet_id: int):
    """Archive ZIP du répertoire du cabinet (blobs chiffrés copiés tels quels)."""
    err = _require_superadmin()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    cab_dir = os.path.join(_cabinets_root(data_dir), str(cabinet_id))
    if not os.path.isdir(cab_dir):
        return jsonify({"ok": False, "error": "Cabinet introuvable"}), 404
    backups_dir = os.path.join(data_dir, "backups")
    os.makedirs(backups_dir, exist_ok=True)
    from datetime import datetime, timezone
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    base = os.path.join(backups_dir, f"cabinet-{cabinet_id}-{stamp}")
    archive = shutil.make_archive(base, "zip", root_dir=_cabinets_root(data_dir), base_dir=str(cabinet_id))
    log_event(data_dir, "cabinet_backup", user=session.get("user", ""), cabinet_id=cabinet_id,
              detail=os.path.basename(archive))
    return jsonify({"ok": True, "file": os.path.basename(archive),
                    "size_bytes": os.path.getsize(archive)})


@superadmin_bp.route("/backups")
def list_backups():
    err = _require_superadmin()
    if err:
        return err
    backups_dir = os.path.join(current_app.config["DATA_DIR"], "backups")
    out = []
    if os.path.isdir(backups_dir):
        for name in sorted(os.listdir(backups_dir)):
            if name.endswith(".zip"):
                p = os.path.join(backups_dir, name)
                out.append({"file": name, "size_bytes": os.path.getsize(p)})
    return jsonify({"ok": True, "backups": out})


@superadmin_bp.route("/backups/<path:filename>")
def download_backup(filename: str):
    err = _require_superadmin()
    if err:
        return err
    if "/" in filename or ".." in filename:
        return jsonify({"ok": False, "error": "Nom de fichier invalide"}), 400
    backups_dir = os.path.join(current_app.config["DATA_DIR"], "backups")
    p = os.path.join(backups_dir, filename)
    if not os.path.isfile(p):
        return jsonify({"ok": False, "error": "Backup introuvable"}), 404
    return send_file(p, as_attachment=True, download_name=filename)



# --- Onboarding manuel d'un cabinet : le super-admin enregistre la clé publique ---
# L'admin du cabinet envoie sa clé PUBLIQUE (SPKI + cert DER) au super-admin du
# serveur, qui crée le cabinet + le compte admin + enregistre le certificat.
# Ensuite l'admin se connecte avec son PKCS#12 (clé privée côté client).


@superadmin_bp.route("/cabinets/onboard", methods=["POST"])
def onboard_cabinet():
    err = _require_superadmin()
    if err:
        return err
    from app import pki
    from app.auth import register_user
    data_dir = current_app.config["DATA_DIR"]
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    admin_username = (data.get("admin_username") or "").strip()
    serial = str(data.get("serial") or "")
    spki_b64 = str(data.get("spki_b64") or "")
    cert_der_b64 = str(data.get("cert_der_b64") or "")
    if not name or not admin_username or not serial or not spki_b64 or not cert_der_b64:
        return jsonify({"ok": False, "error": "name, admin_username, serial, spki_b64, cert_der_b64 requis"}), 400
    cid = create_cabinet(data_dir, name)
    # compte admin SANS mot de passe : authentification par certificat uniquement
    ok, uerr = register_user(data_dir, admin_username, "cert-only-" + os.urandom(8).hex(), role="administrateur", cabinet_id=cid)
    if not ok:
        return jsonify({"ok": False, "error": uerr}), 400
    ok, cerr = pki.register_cert(data_dir, cid, admin_username, serial, spki_b64, cert_der_b64)
    if not ok:
        return jsonify({"ok": False, "error": cerr}), 400
    log_event(data_dir, "cabinet_onboarded", user=session.get("user", ""), cabinet_id=cid, detail=name)
    return jsonify({"ok": True, "cabinet_id": cid, "admin": admin_username})


@superadmin_bp.route("/cabinets/<int:cabinet_id>/empty")
def cabinet_empty(cabinet_id: int):
    """Sonde multi-serveurs : ce serveur indique si le cabinet est vierge ici.
    En mode multi-serveurs, la restauration n'est autorisée que si TOUS les
    serveurs répondent empty=true pour ce cabinet."""
    err = _require_superadmin()
    if err:
        return err
    from app import backup
    data_dir = current_app.config["DATA_DIR"]
    return jsonify({"ok": True, "cabinet_id": cabinet_id,
                    "empty": backup.cabinet_is_empty(data_dir, cabinet_id, ignore_certs=True)})


@superadmin_bp.route("/cabinets/<int:cabinet_id>/restore", methods=["POST"])
def restore_cabinet(cabinet_id: int):
    """Restaure une sauvegarde dans un cabinet — décision du super-admin.
    Autorisé UNIQUEMENT si le cabinet est vierge sur ce serveur (et, en
    multi-serveurs, si tous les peers ont répondu empty=true via /empty)."""
    err = _require_superadmin()
    if err:
        return err
    import json as _json
    from app import backup
    data_dir = current_app.config["DATA_DIR"]
    upload = request.files.get("file")
    if upload is not None and upload.filename:
        try:
            payload = _json.loads(upload.read().decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return jsonify({"ok": False, "error": "Fichier de sauvegarde JSON invalide"}), 400
    else:
        payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"ok": False, "error": "Aucun fichier 'file' ni corps JSON fourni"}), 400
    ok, error = backup.fill_cabinet(data_dir, cabinet_id, payload)
    if not ok:
        status = 409 if "non vierge" in error else 400
        return jsonify({"ok": False, "error": error}), status
    log_event(data_dir, "cabinet_restored", user=session.get("user", ""), cabinet_id=cabinet_id)
    return jsonify({"ok": True, "cabinet_id": cabinet_id})
