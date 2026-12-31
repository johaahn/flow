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
import os
import time as _time

from flask import Blueprint, Response, current_app, jsonify, request, session

from app import backup, llm, liasse_pdf, ocr, pipeline, pki, releve, teledec, vault, vision
from app.auth import (
    TYPES_SOCIETE,
    create_client,
    delete_client,
    delete_user,
    get_user_cabinet,
    get_user_client_id,
    get_user_profile,
    list_clients,
    list_users,
    register_user,
    update_client,
    update_user,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")

VAULT_SCHEMA_VERSION = 1
MIN_VAULT_VERSION = 1

# Version de l'API de synchronisation/vault, INDÉPENDANTE de la version du
# logiciel (APP_VERSION) : le logiciel peut évoluer (nouvelles vues, nouveaux
# écrans) tant que la fonction vault — blob chiffré poussé/tiré tel quel — est
# inchangée, l'API reste à la même version. Un client refuse de se connecter à
# un serveur dont l'api_version est inférieure à MIN_API_VERSION.
API_VERSION = 1
MIN_API_VERSION = 1

DEFAULT_CLIENT = "default"


def _require_user():
    if "user" not in session:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    return session["user"], None


def _require_cabinet():
    """EF-48 : (user, cabinet_id). Le cabinet vient TOUJOURS de la session
    (token cabinet+utilisateur), jamais de la requête : un client ne peut donc
    jamais adresser les fichiers d'un autre cabinet."""
    user, err = _require_user()
    if err:
        return None, None, err
    cabinet = get_user_cabinet(current_app.config["DATA_DIR"], user)
    if not cabinet:
        return None, None, (jsonify({"ok": False, "error": "Cabinet introuvable"}), 404)
    return user, cabinet["id"], None


def _client_param(payload=None) -> str:
    """Client courant de la synchro (paramètre `client`, défaut 'default')."""
    if payload and payload.get("client"):
        return str(payload["client"])
    return request.args.get("client") or DEFAULT_CLIENT


def _exercice_param(payload=None) -> str | None:
    """Phase 1 : exercice courant de la synchro (paramètre `exercice`, défaut None
    = blob global du client)."""
    if payload and payload.get("exercice"):
        return str(payload["exercice"])
    v = request.args.get("exercice")
    return str(v) if v else None


def _check_data_access(cabinet_id: int, client: str, exercice: str | None = None):
    """Phase 3 — middleware d'autorisation centralisé sur les routes de données :
    - certificat de session révoqué/expiré → 403 ;
    - mode droits actif pour l'utilisateur (au moins une ligne `rights`) → le client
      demandé doit être actif, sinon 403 (révocation = blocage serveur) ;
    - exercice demandé enregistré et inactif → 403."""
    data_dir = current_app.config["DATA_DIR"]
    user = session["user"]
    serial = session.get("cert_serial")
    if serial and not pki.cert_is_active(data_dir, cabinet_id, user, serial):
        return jsonify({"ok": False, "error": "Certificat révoqué ou expiré", "code": "cert_revoked"}), 403
    if pki.list_rights(data_dir, cabinet_id, user) and not pki.get_right(data_dir, cabinet_id, user, client):
        return jsonify({"ok": False, "error": "Accès à ce client désactivé", "code": "access_disabled"}), 403
    if exercice:
        exs = pki.list_exercices_client(data_dir, cabinet_id, client)
        if exs and not pki.exercice_actif(data_dir, cabinet_id, client, exercice):
            return jsonify({"ok": False, "error": "Exercice inactif pour ce client", "code": "exercice_inactif"}), 403
    return None


def _client_access_error(client: str):
    """EF-66 : un utilisateur de rôle « client » ou « salarié » n'accède qu'à son
    propre dossier (client_id lié à son compte, défaut 'default') — jamais à un
    autre client du cabinet, même en forgeant le paramètre `client` de la requête."""
    if session.get("role", "comptable") not in ("client", "salarie"):
        return None
    bound = get_user_client_id(current_app.config["DATA_DIR"], session["user"]) or DEFAULT_CLIENT
    if client != bound:
        return jsonify({
            "ok": False,
            "error": "Accès réservé au dossier de l'utilisateur client",
        }), 403
    return None


def _require_compta_role():
    """EF-66 : les routes comptables / EDI / administration sont interdites aux
    rôles « client » et « salarié » (vues comptable et expert-comptable)."""
    if session.get("role", "comptable") in ("client", "salarie"):
        return jsonify({
            "ok": False,
            "error": "Accès réservé aux rôles administrateur/expert-comptable/comptable",
        }), 403
    return None


@api_bp.route("/csrf-token")
def csrf_token():
    """Renvoie le jeton CSRF de la session (GET, sans protection CSRF)."""
    from app.csrf import ensure_csrf_token
    return jsonify({"ok": True, "token": ensure_csrf_token()})


@api_bp.route("/version")
def app_version():
    """Versions déployées côté serveur (métadonnées publiques, aucune donnée compta).

    - `version` : version du logiciel (peut évoluer indépendamment de l'API) ;
    - `api_version` : version de l'API vault/sync (inchangée tant que la fonction
      vault — blob chiffré poussé/tiré tel quel — est inchangée) ;
    - `min_api_version` : api_version minimale acceptée par ce serveur.
    Un client doit refuser de se connecter si `api_version < son minimum supporté`.
    """
    return jsonify({
        "ok": True,
        "version": current_app.config.get("APP_VERSION", "0.0.0"),
        "api_version": API_VERSION,
        "min_api_version": MIN_API_VERSION,
    })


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
        "api_version": API_VERSION,
        "min_api_version": MIN_API_VERSION,
        "migrations": [],
    })


# --- Coffre-fort chiffré (vault) ---


@api_bp.route("/db")
def get_db():
    """Renvoie le blob chiffré courant du client demandé (illisible côté serveur)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    client = _client_param()
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param()
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], cabinet_id, client, exercice)
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": "", "schema_version": VAULT_SCHEMA_VERSION})
    return jsonify({"ok": True, **v})


@api_bp.route("/sync", methods=["POST"])
def sync():
    """Reçoit un nouveau blob chiffré complet et le stocke (un fichier par client).

    Payload : {blob, head, label, schema_version, expected_hash (optionnel),
               client (optionnel, défaut 'default')}.
    L'ancien blob est archivé chiffré dans l'historique avant remplacement.
    """
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    payload = request.get_json(silent=True) or {}
    blob = payload.get("blob")
    if not blob or not isinstance(blob, str):
        return jsonify({"ok": False, "error": "blob chiffré manquant"}), 400
    client = _client_param(payload)
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param(payload)
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    client_version = payload.get("schema_version") or MIN_VAULT_VERSION
    if client_version < MIN_VAULT_VERSION or client_version > VAULT_SCHEMA_VERSION:
        return jsonify({"ok": False, "error": "Version de schéma non supportée"}), 409
    result = vault.put_vault(
        current_app.config["DATA_DIR"],
        cabinet_id,
        client,
        blob,
        head=payload.get("head", ""),
        label=payload.get("label", ""),
        schema_version=client_version,
        expected_hash=payload.get("expected_hash") or None,
        exercice=exercice,
    )
    if not result.get("ok"):
        return jsonify({"ok": False, "conflict": True, "current_hash": result.get("current_hash")}), 409
    return jsonify({"ok": True, "hash": result["hash"], "head": result["head"]})


@api_bp.route("/sync/pull")
def sync_pull():
    """Renvoie le blob chiffré courant du client + hash + head (synchro multi-postes)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    client = _client_param()
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param()
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    v = vault.get_vault(current_app.config["DATA_DIR"], cabinet_id, client, exercice)
    if not v:
        return jsonify({"ok": True, "blob": None, "hash": None, "head": ""})
    return jsonify({"ok": True, "blob": v["blob"], "hash": v["hash"], "head": v["head"]})


@api_bp.route("/sync/events")
def sync_events():
    """Flux SSE : émet le nouveau hash à chaque commit (métadonnée uniquement)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    client = _client_param()
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param()
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    since = request.args.get("since", "")

    def stream():
        last = since
        yield ": connected\n\n"
        while True:
            v = vault.get_vault(data_dir, cabinet_id, client, exercice)
            h = v["hash"] if v else ""
            if h and h != last:
                last = h
                yield f"event: commit\ndata: {_json.dumps({'hash': last})}\n\n"
            _time.sleep(1)

    return Response(stream(), mimetype="text/event-stream")


@api_bp.route("/history")
def history():
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    client = _client_param()
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param()
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    return jsonify({"ok": True, "history": vault.list_history(current_app.config["DATA_DIR"], cabinet_id, client, exercice)})


@api_bp.route("/restore/<int:history_id>", methods=["POST"])
def restore(history_id):
    """Restaure un snapshot chiffré à l'aveugle (le serveur recopie le blob).

    Réservé au rôle **expert-comptable** (rollback du serveur sur un client) :
    un comptable ou un client ne peut pas faire revenir le serveur en arrière.
    """
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") not in ("expert-comptable", "administrateur"):
        return jsonify({"ok": False, "error": "Restauration réservée au rôle expert-comptable"}), 403
    client = _client_param()
    err = _client_access_error(client)
    if err:
        return err
    exercice = _exercice_param()
    err = _check_data_access(cabinet_id, client, exercice)
    if err:
        return err
    result = vault.restore_history(current_app.config["DATA_DIR"], cabinet_id, client, history_id, exercice)
    if result is None:
        return jsonify({"ok": False, "error": "Snapshot introuvable"}), 404
    return jsonify(result)


# --- Administration utilisateurs / clients (base users.db, hors données compta) ---


@api_bp.route("/users")
def get_users():
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") != "administrateur":
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur"}), 403
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"], cabinet_id)})


@api_bp.route("/users", methods=["POST"])
def create_user():
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") != "administrateur":
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur"}), 403
    data = request.get_json(silent=True) or {}
    # EF-48 : un utilisateur créé par l'administrateur rejoint le même cabinet.
    # Aucun mot de passe : l'identification se fait par certificat ou clé de sécurité.
    ok, error = register_user(
        current_app.config["DATA_DIR"],
        data.get("username", ""),
        data.get("role", "comptable"),
        cabinet_id=cabinet_id,
        client_id=data.get("client_id"),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


def _same_cabinet(username: str, cabinet_id: int) -> bool:
    cab = get_user_cabinet(current_app.config["DATA_DIR"], username)
    return bool(cab) and cab["id"] == cabinet_id


@api_bp.route("/users/<username>/update", methods=["POST"])
def update_user_route(username: str):
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") != "administrateur":
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur"}), 403
    if not _same_cabinet(username, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    data = request.get_json(silent=True) or {}
    error = update_user(
        current_app.config["DATA_DIR"],
        username,
        role=data.get("role"),
        societe=data.get("societe"),
        siren=data.get("siren"),
        type_societe=data.get("type_societe"),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/users/<username>/delete", methods=["POST"])
def delete_user_route(username: str):
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") != "administrateur":
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur"}), 403
    if not _same_cabinet(username, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    error = delete_user(current_app.config["DATA_DIR"], username, user)
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


# --- Clients du cabinet (EF-48) ---


@api_bp.route("/me/clients")
def me_clients():
    """Liste des clients du propre cabinet — accessible à tout utilisateur
    authentifié (sélecteur de client de l'IHM, V-CAB-8)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    all_clients = list_clients(current_app.config["DATA_DIR"], cabinet_id)
    if session.get("role", "comptable") in ("client", "salarie"):
        # EF-66 : un client/salarié ne voit pas les autres clients du cabinet
        bound = get_user_client_id(current_app.config["DATA_DIR"], user) or DEFAULT_CLIENT
        all_clients = [c for c in all_clients if str(c["id"]) == bound]
    clients = [
        {"id": c["id"], "societe": c["societe"], "siren": c["siren"],
         "type_societe": c["type_societe"]}
        for c in all_clients
    ]
    return jsonify({"ok": True, "clients": clients})


@api_bp.route("/clients")
def get_clients():
    """Liste des clients du cabinet (admin/expert) avec état de la base chiffrée
    de chaque client — jamais le contenu (V-CAB-5 : scoping serveur systématique)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") not in ("administrateur", "expert-comptable"):
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur/expert-comptable"}), 403
    data_dir = current_app.config["DATA_DIR"]
    clients = []
    for c in list_clients(data_dir, cabinet_id):
        v = vault.get_vault(data_dir, cabinet_id, c["id"])
        hist = vault.list_history(data_dir, cabinet_id, c["id"])
        clients.append({
            "id": c["id"],
            "societe": c["societe"],
            "siren": c["siren"],
            "type_societe": c["type_societe"],
            "db": {
                "size_bytes": len(v["blob"]) if v else 0,
                "schema_version": v["schema_version"] if v else None,
                "last_snapshot": hist[0]["created_at"] if hist else None,
            },
        })
    return jsonify({"ok": True, "clients": clients})


@api_bp.route("/clients", methods=["POST"])
def create_client_route():
    """Crée un client dans le cabinet — administrateur ou expert-comptable (V-CAB-6)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") not in ("administrateur", "expert-comptable"):
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur/expert-comptable"}), 403
    data = request.get_json(silent=True) or {}
    cid, error = create_client(
        current_app.config["DATA_DIR"], cabinet_id,
        societe=data.get("societe", ""), siren=data.get("siren", ""),
        type_societe=data.get("type_societe", ""),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "id": cid})


@api_bp.route("/clients/<client_id>/update", methods=["POST"])
def update_client_route(client_id: str):
    """Modifie un client du cabinet — administrateur ou expert-comptable (V-CAB-6)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") not in ("administrateur", "expert-comptable"):
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur/expert-comptable"}), 403
    data = request.get_json(silent=True) or {}
    error = update_client(
        current_app.config["DATA_DIR"], cabinet_id, client_id,
        societe=data.get("societe"), siren=data.get("siren"),
        type_societe=data.get("type_societe"),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/clients/<client_id>/delete", methods=["POST"])
def delete_client_route(client_id: str):
    """Supprime un client du cabinet — administrateur uniquement (V-CAB-6)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role", "comptable") != "administrateur":
        return jsonify({"ok": False, "error": "Accès réservé au rôle : administrateur"}), 403
    error = delete_client(current_app.config["DATA_DIR"], cabinet_id, client_id)
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/me/profile")
def me_profile():
    user, err = _require_user()
    if err:
        return err
    profile = get_user_profile(current_app.config["DATA_DIR"], user)
    if not profile:
        return jsonify({"ok": False, "error": "Profil introuvable"}), 404
    return jsonify({"ok": True, "profile": profile})


# --- PKI : certificats (partie publique), droits user↔client, blob de clés ---


def _require_role(*roles: str):
    user, cabinet_id, err = _require_cabinet()
    if err:
        return None, None, err
    if session.get("role", "comptable") not in roles:
        return None, None, (jsonify({
            "ok": False,
            "error": f"Accès réservé aux rôles : {'/'.join(roles)}",
        }), 403)
    return user, cabinet_id, None


def _target_username(data: dict, self_user: str) -> str:
    """Utilisateur cible d'une requête PKI : soi-même par défaut, ou un autre
    utilisateur du même cabinet (admin/expert uniquement, vérifié par _same_cabinet)."""
    return data.get("username") or self_user


@api_bp.route("/pki/register", methods=["POST"])
def pki_register():
    """Enregistre la partie publique d'un certificat généré côté client (admin)."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = _target_username(data, user)
    if target != user and not _same_cabinet(target, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    ok, error = pki.register_cert(
        current_app.config["DATA_DIR"], cabinet_id, target,
        str(data.get("serial", "")), str(data.get("spki_b64", "")),
        str(data.get("cert_der_b64", "")), str(data.get("not_after", "")),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/pki/renew", methods=["POST"])
def pki_renew():
    """Renouvellement (admin) : révoque le certificat actif de l'utilisateur et
    enregistre le nouveau (généré côté client dans la vue admin)."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = _target_username(data, user)
    if target != user and not _same_cabinet(target, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    ok, error = pki.renew_cert(
        current_app.config["DATA_DIR"], cabinet_id, target,
        str(data.get("serial", "")), str(data.get("spki_b64", "")),
        str(data.get("cert_der_b64", "")), str(data.get("not_after", "")),
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/pki/revoke", methods=["POST"])
def pki_revoke():
    """Révoque un certificat (admin) : serial précis, ou tous ceux de l'utilisateur."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = _target_username(data, user)
    if target != user and not _same_cabinet(target, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    error = pki.revoke_cert(current_app.config["DATA_DIR"], cabinet_id, target, data.get("serial") or None)
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/pki/certs")
def pki_certs():
    """Liste des certificats publics du cabinet (admin) — pour la vue admin."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    return jsonify({"ok": True, "certs": pki.list_certs(
        current_app.config["DATA_DIR"], cabinet_id, request.args.get("username") or None,
    )})


@api_bp.route("/pki/crl")
def pki_crl():
    """CRL interne du cabinet : certificats révoqués ou expirés (serials)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    return jsonify({"ok": True, "crl": pki.list_crl(current_app.config["DATA_DIR"], cabinet_id)})


@api_bp.route("/keys/blob", methods=["GET"])
def keys_blob_get():
    """Blob chiffré de clés de l'utilisateur connecté (enveloppé vers sa clé publique)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    target = request.args.get("username") or user
    if target != user:
        if session.get("role", "comptable") not in ("administrateur", "expert-comptable"):
            return jsonify({"ok": False, "error": "Lecture réservée à soi-même, à l'admin ou à l'expert-comptable"}), 403
        if not _same_cabinet(target, cabinet_id):
            return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    blob = pki.get_user_blob(current_app.config["DATA_DIR"], cabinet_id, target)
    if not blob:
        return jsonify({"ok": True, "wrap_b64": None, "wrap_prf_b64": None, "version": 0})
    return jsonify({
        "ok": True, "wrap_b64": blob["wrap_b64"],
        "wrap_prf_b64": blob.get("wrap_prf_b64"), "version": blob["version"],
    })


@api_bp.route("/keys/blob", methods=["PUT"])
def keys_blob_put():
    """Enregistre/remplace le blob chiffré de l'utilisateur (soi-même, ou admin/expert
    pour un utilisateur du même cabinet). `expected_version` optionnel → 409 si conflit."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = _target_username(data, user)
    if target != user:
        if session.get("role", "comptable") not in ("administrateur", "expert-comptable"):
            return jsonify({"ok": False, "error": "Écriture réservée à soi-même, à l'admin ou à l'expert-comptable"}), 403
        if not _same_cabinet(target, cabinet_id):
            return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    ok, error, version = pki.put_user_blob(
        current_app.config["DATA_DIR"], cabinet_id, target,
        str(data.get("wrap_b64", "")),
        data.get("expected_version"),
        wrap_prf_b64=str(data.get("wrap_prf_b64") or "") or None,
    )
    if not ok:
        if error == "Conflit de version":
            return jsonify({"ok": False, "conflict": True, "current_version": version}), 409
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "version": version})


@api_bp.route("/rights", methods=["GET"])
def rights_get():
    """Droits d'accès user↔client du cabinet (métadonnées de contrôle d'accès)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    return jsonify({"ok": True, "rights": pki.list_rights(
        current_app.config["DATA_DIR"], cabinet_id, request.args.get("username") or None,
    )})


@api_bp.route("/rights", methods=["PUT"])
def rights_put():
    """Attache/détache un client à un utilisateur — géré par l'expert-comptable."""
    user, cabinet_id, err = _require_role("expert-comptable")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = _target_username(data, user)
    if not _same_cabinet(target, cabinet_id):
        return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    client_id = str(data.get("client_id", ""))
    if not client_id:
        return jsonify({"ok": False, "error": "client_id requis"}), 400
    error = pki.set_right(
        current_app.config["DATA_DIR"], cabinet_id, target, client_id,
        bool(data.get("actif", True)),
    )
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


# --- Phase 1 : exercices par client (création réservée à l'expert-comptable) ---


@api_bp.route("/exercices/creer", methods=["POST"])
def exercice_creer():
    """Crée un nouvel exercice pour un client. Réservé à l'expert-comptable :
    la clé AES de l'exercice est générée côté client et enveloppée vers les
    utilisateurs autorisés (leur blob) — le serveur ne stocke que du chiffré."""
    user, cabinet_id, err = _require_role("expert-comptable")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    client_id = str(data.get("client_id", ""))
    exercice = str(data.get("exercice", ""))
    if not client_id or not exercice:
        return jsonify({"ok": False, "error": "client_id et exercice requis"}), 400
    ok, error = pki.creer_exercice_client(
        current_app.config["DATA_DIR"], cabinet_id, client_id, exercice, user,
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


@api_bp.route("/exercices/registre")
def exercices_list():
    """Liste les exercices enregistrés du cabinet (par client si client_id fourni)."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    err = _require_compta_role()
    if err:
        return err
    return jsonify({"ok": True, "exercices": pki.list_exercices_client(
        current_app.config["DATA_DIR"], cabinet_id, request.args.get("client_id") or None,
    )})


# --- Phase 2 : authentification par certificat (challenge-response signé) ---


@api_bp.route("/auth/challenge")
def auth_challenge():
    """Émet un challenge (nonce) pour le login par certificat. Le nonce est conservé
    en session et devra être signé par la clé privée du certificat."""
    username = (request.args.get("username") or "").strip()
    serial = str(request.args.get("serial") or "")
    if not username:
        return jsonify({"ok": False, "error": "username requis"}), 400
    if not serial:
        # serial omis : on prend l'unique certificat actif de l'utilisateur
        data_dir = current_app.config["DATA_DIR"]
        cabinet = get_user_cabinet(data_dir, username)
        cab_id = cabinet["id"] if cabinet else 0
        active = [c for c in pki.list_certs(data_dir, cab_id, username) if pki.cert_is_active(data_dir, cab_id, username, c["serial"])]
        if len(active) != 1:
            return jsonify({"ok": False, "error": "serial requis (plusieurs certificats actifs)"}), 400
        serial = active[0]["serial"]
    import secrets
    nonce = secrets.token_hex(16)
    session["auth_challenge"] = nonce
    session["auth_user"] = username
    session["auth_serial"] = serial
    return jsonify({"ok": True, "challenge": nonce, "serial": serial})


@api_bp.route("/auth/cert-login", methods=["POST"])
def auth_cert_login():
    """Login par certificat : vérifie la signature du challenge avec la clé publique
    enregistrée, refuse si le certificat est révoqué/expiré, puis ouvre la session."""
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or session.get("auth_user") or "").strip()
    serial = str(data.get("serial") or session.get("auth_serial") or "")
    signature = str(data.get("signature") or "")
    challenge = session.get("auth_challenge") or ""
    if not username or not serial or not signature:
        return jsonify({"ok": False, "error": "username, serial et signature requis"}), 400
    if not challenge:
        return jsonify({"ok": False, "error": "Challenge manquant (GET /api/auth/challenge d'abord)"}), 400
    data_dir = current_app.config["DATA_DIR"]
    cabinet = get_user_cabinet(data_dir, username)
    if not cabinet:
        # super-admin : aucun cabinet, certificat enregistré avec cabinet_id = 0
        profile = get_user_profile(data_dir, username) or {}
        if profile.get("role") != "super-admin":
            return jsonify({"ok": False, "error": "Utilisateur introuvable"}), 401
        cab_id = 0
    else:
        cab_id = cabinet["id"]
    if not pki.cert_is_active(data_dir, cab_id, username, serial):
        return jsonify({"ok": False, "error": "Certificat révoqué ou expiré"}), 403
    spki = pki.get_cert_pub(data_dir, cab_id, username, serial)
    if not spki or not pki.verify_signature(spki, challenge, signature):
        return jsonify({"ok": False, "error": "Signature invalide"}), 401
    profile = get_user_profile(data_dir, username) or {}
    from app.security_log import log_event
    log_event(data_dir, "login_ok", user=username,
              cabinet_id=cabinet["id"] if cabinet else None, detail="cert")
    session.clear()
    session["user"] = username
    session["role"] = profile.get("role") or "comptable"
    session["cabinet_id"] = cabinet["id"] if cabinet else None
    session["cert_serial"] = serial
    session["auth_method"] = "cert"
    return jsonify({
        "ok": True, "user": username, "role": session["role"],
    })


# --- Phase 5 : réplication des métadonnées de contrôle d'accès entre serveurs (admin) ---


@api_bp.route("/admin/replication/export")
def replication_export():
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    return jsonify({"ok": True, **pki.export_meta(current_app.config["DATA_DIR"], cabinet_id)})


@api_bp.route("/admin/replication/import", methods=["POST"])
def replication_import():
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"ok": False, "error": "Corps JSON requis"}), 400
    ok, error = pki.import_meta(current_app.config["DATA_DIR"], cabinet_id, payload)
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True})


# --- Phase 6 : sauvegarde/restauration du cabinet (modèle certificats, admin) ---


@api_bp.route("/admin/backup")
def admin_backup_export():
    """Exporte le cabinet : métadonnées publiques (certs/rights/exercices) + blobs
    chiffrés (vaults par client/exercice, blobs utilisateurs). Aucune clé privée."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
    payload = backup.export_cabinet(current_app.config["DATA_DIR"], cabinet_id)
    if not payload:
        return jsonify({"ok": False, "error": "Cabinet introuvable"}), 404
    import datetime
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    return Response(
        _json.dumps(payload, ensure_ascii=False, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": f"attachment; filename=flow-cabinet-{cabinet_id}-{stamp}.json"},
    )


@api_bp.route("/admin/backup/import", methods=["POST"])
def admin_backup_import():
    """Restaure une sauvegarde de cabinet sur cette instance (vierge de préférence)."""
    user, cabinet_id, err = _require_role("administrateur")
    if err:
        return err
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
    ok, error, new_cabinet_id = backup.import_cabinet(current_app.config["DATA_DIR"], payload)
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "cabinet_id": new_cabinet_id})


@api_bp.route("/sync/backup-push", methods=["POST"])
def sync_backup_push():
    """Push d'une sauvegarde vers le cabinet de la session, PRÉ-CRÉÉ et VIERGE
    (onboarding manuel : le super-admin du serveur a enregistré la clé publique
    de l'admin). Modèle `git push` sur un remote vide. Réservé aux rôles
    administrateur / expert-comptable du cabinet. Aucun écrasement : cabinet
    non vierge -> 409."""
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    if session.get("role") not in ("administrateur", "expert-comptable"):
        return jsonify({"ok": False, "error": "Push réservé aux rôles administrateur/expert-comptable du cabinet"}), 403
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

    data_dir = current_app.config["DATA_DIR"]
    ok, error = backup.fill_cabinet(data_dir, cabinet_id, payload)
    if not ok:
        status = 409 if "non vierge" in error else 400
        return jsonify({"ok": False, "error": error}), status
    return jsonify({"ok": True, "cabinet_id": cabinet_id})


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
    err = _require_compta_role()
    if err:
        return err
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


@api_bp.route("/teledec/token", methods=["POST"])
def teledec_token():
    """EF-49 : échange les credentials OAuth2 (client_credentials) contre un jeton.

    Le secret ne quitte jamais le serveur ; le navigateur reçoit un jeton à durée
    limitée et appelle TELEDEC directement (zéro connaissance sur les déclarations).
    """
    user, err = _require_user()
    if err:
        return err
    err = _require_compta_role()
    if err:
        return err
    import os
    import urllib.request

    auth_url = os.environ.get("TELEDEC_AUTH_URL", "https://auth.partners.teledec.fr/oauth2/token")
    client_id = os.environ.get("TELEDEC_CLIENT_ID", "")
    client_secret = os.environ.get("TELEDEC_CLIENT_SECRET", "")
    env = os.environ.get("TELEDEC_ENV", "stage")
    if not client_id or not client_secret:
        return jsonify({"ok": False, "error": "TELEDEC_CLIENT_ID/SECRET non configurés"}), 502
    import base64
    body = f"grant_type=client_credentials&scope={env}/liasse+{env}/marque-blanche+{env}/declaration-status+{env}/liste-declarations"
    req = urllib.request.Request(
        auth_url,
        data=body.encode(),
        headers={
            "Authorization": "Basic " + base64.b64encode(f"{client_id}:{client_secret}".encode()).decode(),
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            import json as _json
            return jsonify({"ok": True, **_json.loads(resp.read())})
    except Exception as exc:
        return jsonify({"ok": False, "error": f"auth TELEDEC: {exc}"}), 502


@api_bp.route("/cerfa/transmissions")
def cerfa_transmissions():
    user, err = _require_user()
    if err:
        return err
    err = _require_compta_role()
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


@api_bp.route("/documents/extract", methods=["POST"])
def documents_extract():
    """Extraction multimodale zéro rétention : OCR optionnel + LLM recevant
    l'image des pages ET la sortie OCR (ancrage factuel des chiffres).

    Champs form : `ocr` = "on"|"off" (défaut "on"), `backend` = backend OCR
    forcé (auto|mistral|paddle). Renvoie le JSON structuré par document ;
    AUCUNE donnée n'est écrite côté serveur.
    """
    user, err = _require_user()
    if err:
        return err
    uploads = request.files.getlist("files") or ([request.files["file"]] if request.files.get("file") else [])
    uploads = [u for u in uploads if u and u.filename]
    if not uploads:
        return jsonify({"ok": False, "error": "Aucun fichier fourni (champ 'files')"}), 400
    ocr_on = request.form.get("ocr", "on").lower() != "off"
    backend = request.form.get("backend") or None
    out = []
    for upload in uploads:
        try:
            result = vision.extract_document(
                upload.read(), upload.filename, ocr_enabled=ocr_on, backend_ocr=backend
            )
        except (ocr.OcrEngineUnavailable, llm.LlmUnavailable, vision.VisionUnavailable) as exc:
            return jsonify({"ok": False, "error": str(exc)}), 501
        out.append(result)
    return jsonify({"ok": True, "documents": out})


def _http_post_form(url: str, body: str, headers: dict) -> dict:
    import urllib.request

    req = urllib.request.Request(url, data=body.encode(), headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=15) as resp:
        return _json.loads(resp.read())


@api_bp.route("/connecteurs/superpdp/authorize-url", methods=["GET"])
def connecteur_superpdp_authorize_url():
    """EF-51 V-CONN-3 : URL d'autorisation OAuth2.1 de l'app « master » Flow pour le
    provisioning mode 'flow'. Le secret de l'app ne sort jamais du serveur."""
    user, err = _require_user()
    if err:
        return err
    import os
    from urllib.parse import urlencode

    client_id = os.environ.get("SUPERPDP_CLIENT_ID", "")
    redirect_uri = os.environ.get("SUPERPDP_REDIRECT_URI", "")
    base = os.environ.get("SUPERPDP_BASE_URL", "https://api.superpdp.tech").rstrip("/")
    if not client_id or not redirect_uri:
        return jsonify({"ok": False, "error": "SUPERPDP_CLIENT_ID/REDIRECT_URI non configurés"}), 502
    query = urlencode({
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "login_hint": request.args.get("login_hint", ""),
    })
    return jsonify({"ok": True, "authorize_url": f"{base}/oauth2/authorize?{query}"})


@api_bp.route("/connecteurs/superpdp/token", methods=["POST"])
def connecteur_superpdp_token():
    """EF-51 V-CONN-3 : échange UNIQUE du code OAuth contre les tokens, côté serveur
    (env SUPERPDP_CLIENT_SECRET, jamais exposé). Les tokens sont renvoyés une seule
    fois au navigateur (enregistrement mode 'flow' dans le coffre chiffré client)
    puis oubliés — proxy zéro rétention."""
    user, err = _require_user()
    if err:
        return err
    import os
    from urllib.parse import urlencode

    code = (request.get_json(silent=True) or {}).get("code", "")
    if not code:
        return jsonify({"ok": False, "error": "Champ 'code' manquant"}), 400
    client_id = os.environ.get("SUPERPDP_CLIENT_ID", "")
    client_secret = os.environ.get("SUPERPDP_CLIENT_SECRET", "")
    redirect_uri = os.environ.get("SUPERPDP_REDIRECT_URI", "")
    base = os.environ.get("SUPERPDP_BASE_URL", "https://api.superpdp.tech").rstrip("/")
    if not client_id or not client_secret or not redirect_uri:
        return jsonify({"ok": False, "error": "SUPERPDP_CLIENT_ID/SECRET/REDIRECT_URI non configurés"}), 502
    body = urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "client_id": client_id,
        "client_secret": client_secret,
    })
    try:
        tokens = _http_post_form(
            f"{base}/oauth2/token", body,
            {"Content-Type": "application/x-www-form-urlencoded"},
        )
    except Exception as exc:
        return jsonify({"ok": False, "error": f"échange code SuperPDP: {exc}"}), 502
    return jsonify({"ok": True, "tokens": tokens, "app_client_id": client_id})


@api_bp.route("/connecteurs/powens/user", methods=["POST"])
def connecteur_powens_user():
    """EF-51 V-CONN-4 : crée un utilisateur Powens sous l'app console Flow et renvoie
    son access token permanent UNE fois au navigateur (mode 'flow', coffre chiffré client).
    Zéro rétention serveur. Le consentement bancaire reste dans la webview Powens (DSP2)."""
    user, err = _require_user()
    if err:
        return err
    import os
    from urllib.parse import urlencode

    client_id = os.environ.get("POWENS_CLIENT_ID", "")
    client_secret = os.environ.get("POWENS_CLIENT_SECRET", "")
    base = os.environ.get("POWENS_BASE_URL", "https://api.powens.com").rstrip("/")
    token_path = os.environ.get("POWENS_TOKEN_PATH", "/auth/access_token")
    if not client_id or not client_secret:
        return jsonify({"ok": False, "error": "POWENS_CLIENT_ID/SECRET non configurés"}), 502
    body = urlencode({
        "grant_type": "client_credentials",
        "client_id": client_id,
        "client_secret": client_secret,
    })
    try:
        tokens = _http_post_form(
            f"{base}{token_path}", body,
            {"Content-Type": "application/x-www-form-urlencoded"},
        )
    except Exception as exc:
        return jsonify({"ok": False, "error": f"création utilisateur Powens: {exc}"}), 502
    return jsonify({"ok": True, "access_token": tokens.get("access_token", ""), "app_client_id": client_id})


# --- Test uniquement (E2E) : délivrance d'un certificat à la volée ---

_TEST_CERTS: dict = {}

@api_bp.route("/test/cert-login", methods=["POST"])
def test_cert_login():
    """Réservé aux tests (TESTING=1) : crée l'utilisateur si besoin, génère un
    certificat RSA côté serveur, l'enregistre, et renvoie la clé privée (PKCS#8)
    pour que le navigateur de test puisse faire le vrai login challenge-response.
    Aucun mot de passe n'est impliqué."""
    if not current_app.config.get("TESTING"):
        return jsonify({"ok": False, "error": "réservé aux tests"}), 403
    import base64 as _b64
    from cryptography.hazmat.primitives.asymmetric import rsa as _rsa
    from cryptography.hazmat.primitives import serialization as _ser
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    role = data.get("role") or "comptable"
    if not username:
        return jsonify({"ok": False, "error": "username requis"}), 400
    data_dir = current_app.config["DATA_DIR"]
    # Test : un même utilisateur réutilise TOUJOURS le même certificat (sinon le
    # blob de clés, enveloppé vers la première clé publique, serait illisible
    # depuis un second poste — cf. test multi-postes).
    cached = _TEST_CERTS.get(username)
    if cached:
        return jsonify({"ok": True, "username": username, **cached})
    cab = get_user_cabinet(data_dir, username)
    if not cab:
        ok, err = register_user(data_dir, username, role=role)
        if not ok:
            return jsonify({"ok": False, "error": err}), 400
        cab = get_user_cabinet(data_dir, username)
    cab_id = cab["id"] if cab else 0
    key = _rsa.generate_private_key(public_exponent=65537, key_size=2048)
    serial = _b64.b16encode(os.urandom(8)).decode()
    spki = _b64.b64encode(key.public_key().public_bytes(
        _ser.Encoding.DER, _ser.PublicFormat.SubjectPublicKeyInfo)).decode()
    pkcs8 = _b64.b64encode(key.private_bytes(
        _ser.Encoding.DER, _ser.PrivateFormat.PKCS8, _ser.NoEncryption())).decode()
    ok, err = pki.register_cert(data_dir, cab_id, username, serial, spki, spki, "2030-01-01")
    if not ok:
        return jsonify({"ok": False, "error": err}), 400
    _TEST_CERTS[username] = {"serial": serial, "spki_b64": spki, "pkcs8_b64": pkcs8}
    return jsonify({"ok": True, "username": username, "serial": serial,
                    "spki_b64": spki, "pkcs8_b64": pkcs8})
