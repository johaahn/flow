import os

from flask import Blueprint, current_app, jsonify, request, send_file, session

from app.db_manager import (
    apply_change_blocks,
    dump_db,
    get_client_db,
    list_history,
    restore_history,
    save_history_snapshot,
)
from app.fec import apply_fec, list_fec_imports, parse_fec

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


@api_bp.route("/sync", methods=["POST"])
def sync():
    """Reçoit les blocs de changement du client et les applique.

    Avant d'appliquer, un snapshot de l'état courant est archivé dans
    l'historique pour permettre une restauration ultérieure.
    """
    user, err = _require_user()
    if err:
        return err
    payload = request.get_json(silent=True) or {}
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


@api_bp.route("/fec/import", methods=["POST"])
def fec_import():
    """Importe un fichier FEC (multipart, champ « file") dans la base client.

    Deux formats acceptés (article A.47 A-1 du LPF) : fichier à plat (séparateur
    tabulation ou « | », 18 champs, dates AAAAMMJJ, montants à virgule décimale)
    ou XML conforme aux XSD officiels publiés sur impots.gouv.fr.
    L'insertion ignore les doublons (même JournalCode + EcritureNum + CompteNum
    + montant + libellé, quel que soit le format) et le fichier est archivé
    dans fec_imports.
    """
    user, err = _require_user()
    if err:
        return err
    upload = request.files.get("file")
    if upload is None or upload.filename == "":
        return jsonify({"ok": False, "error": "Aucun fichier fourni"}), 400
    raw = upload.read()
    rows, parse_error = parse_fec(raw)
    if parse_error:
        return jsonify({"ok": False, "error": parse_error}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    save_history_snapshot(path, f"Import FEC — {upload.filename}")
    result = apply_fec(path, rows, upload.filename)
    return jsonify({"ok": True, "result": result, "data": dump_db(path)})


@api_bp.route("/fec/imports")
def fec_imports():
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return jsonify({"ok": True, "imports": list_fec_imports(path)})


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
