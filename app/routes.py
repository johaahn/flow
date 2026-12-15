"""Serveur Flow — modèle zéro connaissance.

Le serveur ne stocke que des blobs chiffrés AES-GCM côté client (app/vault.py) :
il ne possède jamais la clé et ne peut ni lire ni modifier les données comptables.

Rôles du serveur :
- authentification (app/auth.py, base users.db séparée) ;
- stockage/synchronisation de blobs chiffrés + historique chiffré (vault) ;
- proxys zéro rétention : OCR/LLM (liasse PDF→XML, relevé bancaire) et
  passerelle EDI Teledec (le contenu des liasses est généré côté client) ;
- administration des utilisateurs et métadonnées publiques.
"""

import json as _json
import os as _os
import time as _time

from flask import Blueprint, Response, current_app, jsonify, request, session

from app import liasse_pdf, ocr, pipeline, releve, teledec, vault
from app.auth import (
    TYPES_SOCIETE,
    delete_user,
    get_user_profile,
    list_users,
    register_user,
    update_user,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")

VAULT_SCHEMA_VERSION = 1
MIN_VAULT_VERSION = 1


def _api_keys(data_dir: str) -> dict:
    """Annuaire des api_key acceptées (EF-26) : {api_key: {"user": ..., "features": [...]}}.

    Le fichier est relu à chaque requête : retirer une clé la révoque immédiatement
    (V-API-5). La clé de chiffrement des bases n'est jamais dans ce fichier.
    """
    try:
        with open(_os.path.join(data_dir, "api_keys.json"), encoding="utf-8") as f:
            data = _json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _current_api_key_entry():
    key = request.headers.get("X-Flow-Api-Key", "")
    if not key:
        return None
    return _api_keys(current_app.config["DATA_DIR"]).get(key)


def _require_user():
    if "user" in session:
        return session["user"], None
    entry = _current_api_key_entry()
    if entry and entry.get("user"):
        return entry["user"], None
    return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)


def _require_feature(feature: str):
    """EF-26 V-API-2 : une requête authentifiée par api_key doit avoir la feature.

    Retourne une erreur 403 si la clé courante ne déclare pas la feature
    (les sessions mot de passe restent gouvernées par les rôles, EF-11).
    """
    if "user" in session:
        return None
    entry = _current_api_key_entry()
    if entry is None:
        return None
    features = entry.get("features") or []
    if feature not in features and "*" not in features:
        return jsonify({"ok": False, "error": f"Feature '{feature}' non autorisée pour cette api_key"}), 403
    return None


def _require_role(*roles):
    user, err = _require_user()
    if err:
        return None, err
    if session.get("role", "comptable") not in roles:
        return None, (jsonify({"ok": False, "error": "Accès réservé au rôle : " + "/".join(roles)}), 403)
    return user, None


# --- Schéma (métadonnée publique) ---


@api_bp.route("/schema")
def schema():
    user, err = _require_user()
    if err:
        return err
    return jsonify({
        "ok": True,
        "schema_version": VAULT_SCHEMA_VERSION,
        "min_supported_version": MIN_VAULT_VERSION,
        "migrations": [],
    })


# --- Coffre-fort chiffré (vault) ---


@api_bp.route("/db")
def get_db():
    """Renvoie le blob chiffré courant de l'utilisateur (illisible côté serveur)."""
    user, err = _require_user()
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], user)
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": "", "schema_version": VAULT_SCHEMA_VERSION})
    return jsonify({"ok": True, **v})


@api_bp.route("/sync", methods=["POST"])
def sync():
    """Reçoit un nouveau blob chiffré complet et le stocke.

    Payload : {blob, head, label, schema_version, expected_hash (optionnel)}.
    L'ancien blob est archivé chiffré dans l'historique avant remplacement.
    """
    user, err = _require_user()
    if err:
        return err
    payload = request.get_json(silent=True) or {}
    blob = payload.get("blob")
    if not blob or not isinstance(blob, str):
        return jsonify({"ok": False, "error": "blob chiffré manquant"}), 400
    client_version = payload.get("schema_version") or MIN_VAULT_VERSION
    if client_version < MIN_VAULT_VERSION or client_version > VAULT_SCHEMA_VERSION:
        return jsonify({"ok": False, "error": "Version de schéma non supportée"}), 409
    result = vault.put_vault(
        current_app.config["DATA_DIR"],
        user,
        blob,
        head=payload.get("head", ""),
        label=payload.get("label", ""),
        schema_version=client_version,
        expected_hash=payload.get("expected_hash") or None,
    )
    if not result.get("ok"):
        return jsonify({"ok": False, "conflict": True, "current_hash": result.get("current_hash")}), 409
    return jsonify({"ok": True, "hash": result["hash"], "head": result["head"]})


@api_bp.route("/sync/pull")
def sync_pull():
    """Renvoie le blob chiffré courant + hash + head (synchro multi-postes)."""
    user, err = _require_user()
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], user)
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": ""})
    return jsonify({"ok": True, "blob": v["blob"], "hash": v["hash"], "head": v["head"]})


@api_bp.route("/sync/events")
def sync_events():
    """Flux SSE : émet le nouveau hash à chaque commit (métadonnée uniquement)."""
    user, err = _require_user()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    since = request.args.get("since", "")

    def stream():
        last = since
        yield ": connected\n\n"
        while True:
            v = vault.get_vault(data_dir, user)
            h = v["hash"] if v else ""
            if h and h != last:
                last = h
                yield f"event: commit\ndata: {_json.dumps({'hash': last})}\n\n"
            _time.sleep(1)

    return Response(stream(), mimetype="text/event-stream")


@api_bp.route("/history")
def history():
    user, err = _require_user()
    if err:
        return err
    return jsonify({"ok": True, "history": vault.list_history(current_app.config["DATA_DIR"], user)})


@api_bp.route("/restore/<int:history_id>", methods=["POST"])
def restore(history_id):
    """Restaure un snapshot chiffré à l'aveugle (le serveur recopie le blob)."""
    user, err = _require_user()
    if err:
        return err
    result = vault.restore_history(current_app.config["DATA_DIR"], user, history_id)
    if result is None:
        return jsonify({"ok": False, "error": "Snapshot introuvable"}), 404
    return jsonify(result)


# --- Administration utilisateurs / clients (base users.db, hors données compta) ---


@api_bp.route("/users")
def get_users():
    user, err = _require_role("administrateur")
    if err:
        return err
    feat_err = _require_feature("utilisateurs")
    if feat_err:
        return feat_err
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"])})


@api_bp.route("/users", methods=["POST"])
def create_user():
    user, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    ok, error = register_user(
        current_app.config["DATA_DIR"],
        data.get("username", ""),
        data.get("password", ""),
        data.get("role", "comptable"),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/users/<username>/update", methods=["POST"])
def update_user_route(username: str):
    user, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    error = update_user(
        current_app.config["DATA_DIR"],
        username,
        role=data.get("role"),
        password=data.get("password"),
        societe=data.get("societe"),
        siren=data.get("siren"),
        type_societe=data.get("type_societe"),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/users/<username>/delete", methods=["POST"])
def delete_user_route(username: str):
    user, err = _require_role("administrateur")
    if err:
        return err
    error = delete_user(current_app.config["DATA_DIR"], username, user)
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/clients")
def get_clients():
    """Liste des clients (admin/expert) avec taille du blob chiffré — jamais le contenu."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    clients = []
    for u in list_users(data_dir):
        v = vault.get_vault(data_dir, u["username"])
        hist = vault.list_history(data_dir, u["username"])
        clients.append({
            "username": u["username"],
            "role": u["role"],
            "societe": u["societe"],
            "siren": u["siren"],
            "type_societe": u.get("type_societe", ""),
            "db": {
                "size_bytes": len(v["blob"]) if v else 0,
                "schema_version": v["schema_version"] if v else None,
                "last_snapshot": hist[0]["created_at"] if hist else None,
            },
        })
    return jsonify({"ok": True, "clients": clients})


@api_bp.route("/me/profile")
def me_profile():
    user, err = _require_user()
    if err:
        return err
    profile = get_user_profile(current_app.config["DATA_DIR"], user)
    if not profile:
        return jsonify({"ok": False, "error": "Profil introuvable"}), 404
    return jsonify({"ok": True, "profile": profile})


# --- Métadonnées publiques CERFA ---


@api_bp.route("/cerfa/types-societe")
def cerfa_types_societe():
    from app.nomenclature import TYPE_SOCIETE_LABELS
    return jsonify({"ok": True, "types": [
        {"code": code, "label": TYPE_SOCIETE_LABELS[code]} for code in TYPES_SOCIETE
    ]})


# --- Passerelle EDI Teledec (zéro rétention : le XML est généré côté client) ---


@api_bp.route("/cerfa/<cerfa_type>/transmettre", methods=["POST"])
def cerfa_transmettre(cerfa_type: str):
    """Transmet au fisc le XML du cerfa fourni par le client (déjà généré localement).

    Le serveur ne stocke que l'accusé (métadonnées), jamais le contenu XML.
    """
    user, err = _require_user()
    if err:
        return err
    feat_err = _require_feature("edi")
    if feat_err:
        return feat_err
    data = request.get_json(silent=True) or {}
    xml_msg = data.get("xml", "")
    if not xml_msg:
        return jsonify({"ok": False, "error": "Champ 'xml' manquant"}), 400
    client = teledec.TeledecClient()
    try:
        accuse = client.transmettre(cerfa_type, xml_msg)
    except teledec.TeledecNotConfigured as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": False}), 502
    except NotImplementedError as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": True}), 502
    vault.add_transmission(
        current_app.config["DATA_DIR"], user, cerfa_type,
        accuse.get("id_transmission", ""), accuse.get("statut", ""),
    )
    return jsonify({"ok": True, "accuse": accuse})


@api_bp.route("/cerfa/transmissions")
def cerfa_transmissions():
    user, err = _require_user()
    if err:
        return err
    return jsonify({"ok": True, "transmissions": vault.list_transmissions(current_app.config["DATA_DIR"], user)})


# --- Proxys IA zéro rétention (aucune donnée n'est conservée côté serveur) ---


@api_bp.route("/liasse/pdf-to-xml", methods=["POST"])
def liasse_pdf_to_xml():
    """OCR + LLM d'un PDF de liasse uploadé : renvoie le XML structuré, rien n'est stocké."""
    user, err = _require_user()
    if err:
        return err
    upload = request.files.get("file")
    if upload is None or upload.filename == "":
        return jsonify({"ok": False, "error": "Aucun fichier fourni (champ 'file')"}), 400
    profile = get_user_profile(current_app.config["DATA_DIR"], user) or {}
    xml_str = liasse_pdf.pdf_liasse_vers_xml(
        upload.read(),
        siren=profile.get("siren", ""),
        societe=profile.get("societe", ""),
    )
    return Response(
        xml_str,
        mimetype="application/xml",
        headers={"Content-Disposition": f"attachment; filename=liasse-{upload.filename.rsplit('.', 1)[0]}.xml"},
    )


@api_bp.route("/banque/ocr", methods=["POST"])
def banque_ocr():
    """OCR zéro rétention d'un ou plusieurs PDF de relevé bancaire.

    Renvoie les lignes reconnues en JSON ; AUCUNE donnée n'est écrite côté
    serveur (ni document, ni ligne de relevé) — tout reste côté client.
    """
    user, err = _require_user()
    if err:
        return err
    uploads = request.files.getlist("files") or ([request.files["file"]] if request.files.get("file") else [])
    uploads = [u for u in uploads if u and u.filename]
    if not uploads:
        return jsonify({"ok": False, "error": "Aucun fichier PDF fourni (champ 'files')"}), 400
    out = []
    for upload in uploads:
        try:
            texte = ocr.extract_text_from_pdf(upload.read())
        except ocr.OcrEngineUnavailable as exc:
            return jsonify({"ok": False, "error": str(exc)}), 501
        lignes = releve.parse_releve_auto(texte, request.form.get("type_document", ""))
        for ln in lignes:
            out.append({"source": upload.filename, **ln})
        if not lignes:
            out.append({"source": upload.filename, "lignes": [], "erreur": "Aucune ligne reconnue"})
    return jsonify({"ok": True, "lignes": out})
