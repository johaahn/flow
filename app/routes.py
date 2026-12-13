import os

from flask import Blueprint, current_app, jsonify, request, send_file, session

from app.db_manager import (
    MIGRATIONS,
    MIN_SUPPORTED_VERSION,
    SCHEMA_VERSION,
    apply_change_blocks,
    dump_db,
    get_client_db,
    get_schema_version,
    list_history,
    restore_history,
    save_history_snapshot,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")


def _require_user():
    if "user" not in session:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    return session["user"], None


@api_bp.route("/db")
def get_db():
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return jsonify({"ok": True, "data": dump_db(path)})


@api_bp.route("/db/download")
def download_db():
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return send_file(path, as_attachment=True, download_name=f"{user}.db")


@api_bp.route("/schema")
def schema():
    """Version courante du schéma et migrations (règles de construction des champs)."""
    user, err = _require_user()
    if err:
        return err
    return jsonify(
        {
            "ok": True,
            "schema_version": SCHEMA_VERSION,
            "min_supported_version": MIN_SUPPORTED_VERSION,
            "migrations": [
                {
                    "version": m["version"],
                    "name": m["name"],
                    "description": m["description"],
                    "fields": m["fields"],
                }
                for m in MIGRATIONS
            ],
        }
    )


def _check_schema_version(payload: dict):
    """EF-10 : négociation synchrone. Un client d'une ancienne version qui pousserait
    des incréments se les voit refuser : il doit d'abord passer à la mise à jour."""
    client_version = payload.get("schema_version")
    if client_version is None:
        client_version = MIN_SUPPORTED_VERSION
    if client_version < MIN_SUPPORTED_VERSION or client_version > SCHEMA_VERSION:
        return (
            jsonify(
                {
                    "ok": False,
                    "error": "Version de schéma non supportée",
                    "upgrade_required": client_version < SCHEMA_VERSION,
                    "client_version": client_version,
                    "server_version": SCHEMA_VERSION,
                    "min_supported_version": MIN_SUPPORTED_VERSION,
                }
            ),
            409,
        )
    if client_version < SCHEMA_VERSION:
        return (
            jsonify(
                {
                    "ok": False,
                    "error": (
                        "Version de schéma obsolète : appliquez la mise à jour "
                        "(GET /api/schema) avant de synchroniser"
                    ),
                    "upgrade_required": True,
                    "client_version": client_version,
                    "server_version": SCHEMA_VERSION,
                }
            ),
            409,
        )
    return None


@api_bp.route("/sync", methods=["POST"])
def sync():
    """Reçoit les blocs de changement du client et les applique.

    Avant d'appliquer, un snapshot de l'état courant est archivé dans
    l'historique pour permettre une restauration ultérieure.
    La version de schéma du client est vérifiée : tout bloc d'une ancienne
    version est refusé (409) tant que le client n'a pas été mis à jour.
    """
    user, err = _require_user()
    if err:
        return err
    payload = request.get_json(silent=True) or {}
    version_err = _check_schema_version(payload)
    if version_err:
        return version_err
    blocks = payload.get("blocks", [])
    if not isinstance(blocks, list):
        return jsonify({"ok": False, "error": "blocks doit être une liste"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    if blocks:
        save_history_snapshot(path, payload.get("label", ""))
        result = apply_change_blocks(path, blocks)
    else:
        result = {"applied": 0, "errors": []}
    return jsonify({"ok": True, "result": result, "data": dump_db(path)})


@api_bp.route("/history")
def history():
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return jsonify({"ok": True, "history": list_history(path)})


@api_bp.route("/restore/<int:history_id>", methods=["POST"])
def restore(history_id: int):
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    save_history_snapshot(path, f"Avant restauration #{history_id}")
    ok = restore_history(path, history_id)
    if not ok:
        return jsonify({"ok": False, "error": "Snapshot introuvable"}), 404
    return jsonify({"ok": True, "data": dump_db(path), "history": list_history(path)})
