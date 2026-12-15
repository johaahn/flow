"""Serveur Flow — modèle zéro connaissance + hiérarchie cabinets/clients.

Le serveur ne stocke que des blobs chiffrés AES-GCM côté client (app/vault.py),
calés sur un **client** (app/auth.py : cabinets -> users + clients) : il ne possède
jamais la clé et ne peut ni lire ni modifier les données comptables.

Deux mécanismes d'identification (EF-26) :
- **Humain (IHM)** : /login {username, password} ou {username, token} -> session ;
  header X-Flow-User-Token pour l'API d'administration (le token = mot de passe).
- **Poste/client de compta (sync, vault, EDI, OCR)** : paire de tokens
  X-Flow-Api-Key = token_client + X-Flow-Cabinet-Token = token_cabinet,
  qui doivent résoudre vers le même client.

Rôles du serveur : authentification + annuaire (users.db), stockage/synchronisation
de blobs chiffrés (vault.db), proxys zéro rétention (OCR/LLM, passerelle EDI Teledec).
La gestion des cabinets/clients (création, tokens) est LOCALe au serveur via la CLI
`tools/admin.py` — aucune route HTTP mutante.
"""

import json as _json
import time as _time

from flask import Blueprint, Response, current_app, jsonify, request, session

from app import liasse_pdf, ocr, pipeline, releve, teledec, vault
from app.auth import (
    TYPES_SOCIETE,
    delete_user,
    get_cabinet_by_token,
    create_client,
    get_client,
    get_client_by_token,
    get_user_by_any_token,
    get_user_profile,
    list_cabinets,
    list_clients,
    list_users,
    update_client,
    register_user,
    regenerate_client_token,
    regenerate_token,
    update_user,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")

VAULT_SCHEMA_VERSION = 1
MIN_VAULT_VERSION = 1


# --- Authentification ---


def _current_auth() -> tuple[str | None, str | None, int | None]:
    """(username, role, cabinet_id) : session OU header X-Flow-User-Token (token = mot de passe)."""
    if "user" in session:
        return session["user"], session.get("role", "comptable"), session.get("cabinet_id")
    token = request.headers.get("X-Flow-User-Token", "")
    if token:
        u = get_user_by_any_token(current_app.config["DATA_DIR"], token)
        if u:
            return u["username"], u.get("role") or "comptable", u.get("cabinet_id")
    return None, None, None


def _require_user():
    user, _role, _cab = _current_auth()
    if not user:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    return user, None


def _require_role(*roles):
    user, role, _cab = _current_auth()
    if not user:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    if role not in roles:
        return None, (jsonify({"ok": False, "error": "Accès réservé au rôle : " + "/".join(roles)}), 403)
    return user, None


def _require_cabinet_scope(cabinet_id: int | None = None):
    """Vérifie que l'appelant appartient au cabinet demandé.

    Un utilisateur de cabinet (cabinet_id renseigné) n'a accès qu'à son propre
    cabinet : ni annuaire ni données des autres cabinets. Un admin serveur sans
    cabinet (bootstrap) a accès global. Retourne (user, caller_cabinet_id, erreur).
    """
    user, role, caller_cab = _current_auth()
    if not user:
        return None, None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    if caller_cab is not None and cabinet_id is not None and caller_cab != cabinet_id:
        return None, caller_cab, (jsonify({"ok": False, "error": "Accès refusé : autre cabinet"}), 403)
    return user, caller_cab, None


def _current_client() -> dict | None:
    """Résout la paire de tokens (token_client + token_cabinet) -> client.

    X-Flow-Api-Key = token_client ; X-Flow-Cabinet-Token = token_cabinet.
    Les deux doivent exister et appartenir au même client.
    """
    token_client = request.headers.get("X-Flow-Api-Key", "")
    token_cabinet = request.headers.get("X-Flow-Cabinet-Token", "")
    if not token_client or not token_cabinet:
        return None
    client = get_client_by_token(current_app.config["DATA_DIR"], token_client)
    if not client:
        return None
    if client.get("token_cabinet") != token_cabinet:
        return None
    return client


def _require_client():
    client = _current_client()
    if not client:
        return None, (jsonify({"ok": False, "error": "Non authentifié (token_client + token_cabinet requis)"}), 401)
    return client, None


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


# --- Coffre-fort chiffré (vault), scoping client ---


@api_bp.route("/db")
def get_db():
    """Renvoie le blob chiffré courant du client (illisible côté serveur)."""
    client, err = _require_client()
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], client["id"])
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": "", "schema_version": VAULT_SCHEMA_VERSION})
    return jsonify({"ok": True, **v})


@api_bp.route("/sync", methods=["POST"])
def sync():
    """Reçoit un nouveau blob chiffré complet et le stocke (archivage chiffré de l'ancien)."""
    client, err = _require_client()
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
        client["id"],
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
    client, err = _require_client()
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], client["id"])
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": ""})
    return jsonify({"ok": True, "blob": v["blob"], "hash": v["hash"], "head": v["head"]})


@api_bp.route("/sync/events")
def sync_events():
    """Flux SSE : émet le nouveau hash à chaque commit (métadonnée uniquement)."""
    client, err = _require_client()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    client_id = client["id"]
    since = request.args.get("since", "")

    def stream():
        last = since
        yield ": connected\n\n"
        while True:
            v = vault.get_vault(data_dir, client_id)
            h = v["hash"] if v else ""
            if h and h != last:
                last = h
                yield f"event: commit\ndata: {_json.dumps({'hash': last})}\n\n"
            _time.sleep(1)

    return Response(stream(), mimetype="text/event-stream")


@api_bp.route("/history")
def history():
    client, err = _require_client()
    if err:
        return err
    return jsonify({"ok": True, "history": vault.list_history(current_app.config["DATA_DIR"], client["id"])})


@api_bp.route("/restore/<int:history_id>", methods=["POST"])
def restore(history_id):
    """Restaure un snapshot chiffré à l'aveugle (le serveur recopie le blob)."""
    client, err = _require_client()
    if err:
        return err
    result = vault.restore_history(current_app.config["DATA_DIR"], client["id"], history_id)
    if result is None:
        return jsonify({"ok": False, "error": "Snapshot introuvable"}), 404
    return jsonify(result)


# --- Annuaire : cabinets -> utilisateurs + clients (base users.db) ---


@api_bp.route("/cabinets", methods=["GET"])
def get_cabinets():
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    _u, caller_cab, err = _require_cabinet_scope()
    if err:
        return err
    cabinets = list_cabinets(current_app.config["DATA_DIR"])
    if caller_cab is not None:  # utilisateur de cabinet : uniquement le sien
        cabinets = [c for c in cabinets if c["id"] == caller_cab]
    return jsonify({"ok": True, "cabinets": cabinets})


@api_bp.route("/cabinets/<int:cabinet_id>/clients", methods=["GET"])
def get_cabinet_clients(cabinet_id):
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    _u, _cab, err = _require_cabinet_scope(cabinet_id)
    if err:
        return err
    return jsonify({"ok": True, "clients": list_clients(current_app.config["DATA_DIR"], cabinet_id)})


@api_bp.route("/cabinets/<int:cabinet_id>/clients", methods=["POST"])
def post_cabinet_client(cabinet_id):
    """Crée un client dans un cabinet (depuis l'IHM). Renvoie son token_client."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    _u, _cab, err = _require_cabinet_scope(cabinet_id)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    ok, error, cid, token = create_client(
        current_app.config["DATA_DIR"], cabinet_id,
        societe=data.get("societe", ""), siren=data.get("siren", ""),
        type_societe=data.get("type_societe", ""),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "client_id": cid, "token_client": token})


@api_bp.route("/clients/<int:client_id>/update", methods=["POST"])
def update_client_route(client_id):
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    cl = get_client(current_app.config["DATA_DIR"], client_id)
    if not cl:
        return jsonify({"ok": False, "error": "Client introuvable"}), 404
    _u, _cab, err = _require_cabinet_scope(cl["cabinet_id"])
    if err:
        return err
    data = request.get_json(silent=True) or {}
    error = update_client(
        current_app.config["DATA_DIR"], client_id,
        societe=data.get("societe"), siren=data.get("siren"), type_societe=data.get("type_societe"),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/clients/<int:client_id>/token/regenerate", methods=["POST"])
def regenerate_client_token_route(client_id):
    """Régénère le token_client (révocation) — admin/expert du même cabinet."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    cl = get_client(current_app.config["DATA_DIR"], client_id)
    if not cl:
        return jsonify({"ok": False, "error": "Client introuvable"}), 404
    _u, _cab, err = _require_cabinet_scope(cl["cabinet_id"])
    if err:
        return err
    ok, error, token = regenerate_client_token(current_app.config["DATA_DIR"], client_id)
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "token_client": token})


@api_bp.route("/clients")
def get_clients():
    """Liste des clients du cabinet de l'appelant (admin serveur sans cabinet : tous)."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    _u, caller_cab, err = _require_cabinet_scope()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    out = []
    for c in list_clients(data_dir, caller_cab):
        v = vault.get_vault(data_dir, c["id"])
        hist = vault.list_history(data_dir, c["id"])
        out.append({
            **c,
            "db": {
                "size_bytes": len(v["blob"]) if v else 0,
                "schema_version": v["schema_version"] if v else None,
                "last_snapshot": hist[0]["created_at"] if hist else None,
            },
        })
    return jsonify({"ok": True, "clients": out})


@api_bp.route("/users")
def get_users():
    user, err = _require_role("administrateur")
    if err:
        return err
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"])})


@api_bp.route("/users", methods=["POST"])
def create_user():
    user, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    _u, caller_cab, err = _require_cabinet_scope(data.get("cabinet_id"))
    if err:
        return err
    ok, error, token = register_user(
        current_app.config["DATA_DIR"],
        data.get("username", ""),
        data.get("password", ""),
        data.get("role", "comptable"),
        cabinet_id=caller_cab if caller_cab is not None else data.get("cabinet_id"),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    # le token est renvoyé une seule fois ici : c'est le mot de passe du nouvel utilisateur
    return jsonify({"ok": True, "token": token})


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


@api_bp.route("/users/<username>/token/regenerate", methods=["POST"])
def regenerate_user_token_route(username: str):
    """Régénère le token d'un utilisateur (révocation de l'ancien) — administrateur."""
    user, err = _require_role("administrateur")
    if err:
        return err
    ok, error, token = regenerate_token(current_app.config["DATA_DIR"], username)
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "token": token})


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
    client, err = _require_client()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    xml_msg = data.get("xml", "")
    if not xml_msg:
        return jsonify({"ok": False, "error": "Champ 'xml' manquant"}), 400
    td = teledec.TeledecClient()
    try:
        accuse = td.transmettre(cerfa_type, xml_msg)
    except teledec.TeledecNotConfigured as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": False}), 502
    except NotImplementedError as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": True}), 502
    vault.add_transmission(
        current_app.config["DATA_DIR"], client["id"], cerfa_type,
        accuse.get("id_transmission", ""), accuse.get("statut", ""),
    )
    return jsonify({"ok": True, "accuse": accuse})


@api_bp.route("/cerfa/transmissions")
def cerfa_transmissions():
    client, err = _require_client()
    if err:
        return err
    return jsonify({"ok": True, "transmissions": vault.list_transmissions(current_app.config["DATA_DIR"], client["id"])})


# --- Proxys IA zéro rétention (aucune donnée n'est conservée côté serveur) ---


@api_bp.route("/liasse/pdf-to-xml", methods=["POST"])
def liasse_pdf_to_xml():
    """OCR + LLM d'un PDF de liasse uploadé : renvoie le XML structuré, rien n'est stocké."""
    client, err = _require_client()
    if err:
        return err
    upload = request.files.get("file")
    if upload is None or upload.filename == "":
        return jsonify({"ok": False, "error": "Aucun fichier fourni (champ 'file')"}), 400
    xml_str = liasse_pdf.pdf_liasse_vers_xml(
        upload.read(),
        siren=client.get("siren", ""),
        societe=client.get("societe", ""),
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
    client, err = _require_client()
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
