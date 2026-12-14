import os
import sqlite3
from datetime import datetime, timezone

from flask import Blueprint, Response, current_app, jsonify, request, send_file, session

import hashlib
import json as _json

from app import crypto, image, impot_societes, liasse, liasse_fiscale, liasse_pdf, models, ocr, pipeline, releve, teledec
from app import tva as tva_mod
from app.auth import (
    ROLES,
    TYPES_SOCIETE,
    delete_user,
    get_user_profile,
    list_users,
    register_user,
    update_user,
)

from app import exporter
from app.fec import apply_fec, list_fec_imports, parse_fec
from app.db_manager import (
    MIGRATIONS,
    MIN_SUPPORTED_VERSION,
    SCHEMA_VERSION,
    apply_change_blocks,
    dump_db,
    pull_actions,
    get_client_db,
    get_schema_version,
    list_history,
    restore_history,
    save_history_snapshot,
)

api_bp = Blueprint("api", __name__, url_prefix="/api")


def _api_keys(data_dir: str) -> dict:
    """EF-26 : annuaire des api_key acceptées (fichier JSON serveur, api_key -> features)."""
    path = os.path.join(data_dir, "api_keys.json")
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return _json.load(f).get("keys", {})
    return {}


def _api_key_features(data_dir: str, key: str) -> list[str] | None:
    entry = _api_keys(data_dir).get(key)
    if not entry:
        return None
    return entry.get("features", [])


def _require_user():
    # EF-26 : identification par flow_api_key (header X-Flow-Api-Key)
    api_key = request.headers.get("X-Flow-Api-Key", "")
    if api_key:
        features = _api_key_features(current_app.config["DATA_DIR"], api_key)
        if features is None:
            return None, (jsonify({"ok": False, "error": "api_key invalide"}), 401)
        session["user"] = f"api:{api_key[:8]}…"
        session["features"] = features
        return session["user"], None
    if "user" not in session:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    return session["user"], None


def _require_feature(feature: str):
    """EF-26 V-API-2 : vérifie la feature métier autorisée pour l'api_key courante."""
    user, err = _require_user()
    if err:
        return err
    features = session.get("features")
    if features is not None and feature not in features:
        return jsonify({"ok": False, "error": f"feature non autorisée : {feature}"}), 403
    return None


def _require_role(*roles):
    """EF-11 : vérifie le rôle de l'utilisateur connecté."""
    user, err = _require_user()
    if err:
        return None, err
    if session.get("role", "comptable") not in roles:
        return None, (jsonify({"ok": False, "error": "Accès réservé au rôle : " + "/".join(roles)}), 403)
    return user, None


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
        conn = sqlite3.connect(path)
        actif = conn.execute(
            "SELECT id, statut FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        conn.close()
        ops_ecritures = {"insert_ecriture", "update_ecriture", "delete_ecriture", "valider_ecriture", "devalider_ecriture"}
        if actif is None:
            if any(b.get("op") in ops_ecritures for b in blocks):
                return jsonify({"ok": False, "error": "Aucun exercice ouvert : modification d'écritures interdite. Créez un exercice."}), 403
        save_history_snapshot(path, payload.get("label", ""))
        key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
        result = apply_change_blocks(path, blocks, enc_key=key, audit_user=user)
        if actif is not None:
            conn = sqlite3.connect(path)
            exercices_mod.marquer_erreurs_hors_range(conn)
            conn.close()
    else:
        result = {"applied": 0, "errors": []}
    return jsonify({"ok": True, "result": result, "data": dump_db(path)})


@api_bp.route("/sync/events")
def sync_events():
    """EF-28 V-SSE-1 : flux SSE — émet le nouveau head à chaque commit (hash uniquement)."""
    user, err = _require_user()
    if err:
        return err
    since = request.args.get("since", "")
    path = get_client_db(current_app.config["DATA_DIR"], user)

    def stream():
        last = since
        import time as _time

        yield ": connected\n\n"  # heartbeat immédiat pour ouvrir le flux
        while True:
            body = pull_actions(path, last)
            if body["head"] and body["head"] != last:
                last = body["head"]
                yield f"event: commit\ndata: {_json.dumps({'head': last})}\n\n"
            _time.sleep(1)

    return Response(stream(), mimetype="text/event-stream")


@api_bp.route("/sync/pull")
def sync_pull():
    """EF-18 : pull des actions postérieures au hash `since` + head (sync bidirectionnelle)."""
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return jsonify({"ok": True, **pull_actions(path, request.args.get("since", ""))})


@api_bp.route("/history")
def history():
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    return jsonify({"ok": True, "history": list_history(path)})

@api_bp.route("/fec/import", methods=["POST"])
def fec_import():
    """Importe un fichier FEC (multipart, champ « file ») dans la base client.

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


@api_bp.route("/export/fec")
def export_fec_route():
    """EF-31 : export FEC plat (18 champs, tabulations, dates AAAAMMJJ) — art. A.47 A-1 LPF."""
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return Response(
        exporter.export_fec(data),
        mimetype="text/plain",
        headers={"Content-Disposition": "attachment; filename=export-fec.txt"},
    )


@api_bp.route("/export/ascii")
def export_ascii_route():
    """EF-31 : export ASCII plat (point-virgule) pour import dans un autre logiciel."""
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return Response(
        exporter.export_ascii(data),
        mimetype="text/plain",
        headers={"Content-Disposition": "attachment; filename=export-ecritures.csv"},
    )


@api_bp.route("/export/xls")
def export_xls_route():
    """EF-31 : export Excel .xlsx pour échange avec l'expert-comptable."""
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return Response(
        exporter.export_xls(data),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=export-ecritures.xlsx"},
    )


# --- EF-33 : immobilisations ---


@api_bp.route("/immobilisations")
def get_immobilisations():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return jsonify({"ok": True, "immobilisations": data.get("immobilisations", [])})


@api_bp.route("/immobilisations", methods=["POST"])
def create_immo():
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    compte_id = data.get("compte_id")
    row = conn.execute("SELECT numero FROM comptes WHERE id = ?", (compte_id,)).fetchone()
    if not row or not str(row[0]).startswith("2"):
        conn.close()
        return jsonify({"ok": False, "error": "Le compte doit être de classe 2"}), 400
    conn.close()
    save_history_snapshot(path, f"Immo — {data.get('libelle', '')}")
    key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
    result = apply_change_blocks(path, [{
        "op": "insert_immo",
        "key": f"ins:immo:{data.get('libelle', '')}:{data.get('date_mise_service', '')}",
        "data": {
            "compte_id": compte_id,
            "libelle": data.get("libelle", ""),
            "date_mise_service": data.get("date_mise_service", ""),
            "valeur_origine": float(data.get("valeur_origine", 0) or 0),
            "duree_mois": int(data.get("duree_mois", 60) or 60),
            "exercice_id": data.get("exercice_id"),
            "statut": data.get("statut", "active"),
        },
    }], enc_key=key)
    if result["errors"]:
        return jsonify({"ok": False, "error": "; ".join(result["errors"])}), 400
    data = dump_db(path)
    return jsonify({"ok": True, "immobilisations": data.get("immobilisations", []), "result": result})


@api_bp.route("/immobilisations/<int:immo_id>", methods=["POST"])
def update_immo(immo_id: int):
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    path = get_client_db(current_app.config["DATA_DIR"], user)
    save_history_snapshot(path, f"Modif immo #{immo_id}")
    key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
    result = apply_change_blocks(path, [{
        "op": "update_immo",
        "key": f"upd:immo:{immo_id}",
        "data": {"id": immo_id, **data},
    }], enc_key=key)
    if result["errors"]:
        return jsonify({"ok": False, "error": "; ".join(result["errors"])}), 400
    return jsonify({"ok": True, "immobilisations": dump_db(path).get("immobilisations", [])})


@api_bp.route("/immobilisations/<int:immo_id>/delete", methods=["POST"])
def delete_immo(immo_id: int):
    user, err = _require_role("administrateur")
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    save_history_snapshot(path, f"Suppr immo #{immo_id}")
    key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
    apply_change_blocks(path, [{"op": "delete_immo", "key": f"del:immo:{immo_id}", "data": {"id": immo_id}}], enc_key=key)
    return jsonify({"ok": True, "immobilisations": dump_db(path).get("immobilisations", [])})


@api_bp.route("/immobilisations/amortir", methods=["POST"])
def amortir_immobilisations():
    """Génère les écritures d'amortissement linéaire (681 -> 28x) pour les immos actives."""
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    date = data.get("date", "")
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    immos = conn.execute("SELECT * FROM immobilisations WHERE statut = 'active'").fetchall()
    journal_id = conn.execute("SELECT id FROM journaux WHERE code = 'OD'").fetchone()
    if not journal_id:
        cur = conn.execute("INSERT INTO journaux (code, libelle) VALUES ('OD', 'Opérations diverses')")
        journal_id = {"id": cur.lastrowid}
    else:
        journal_id = {"id": journal_id["id"]}
    compte_68 = conn.execute("SELECT id FROM comptes WHERE numero LIKE '68%' ORDER BY numero LIMIT 1").fetchone()
    if not compte_68:
        cur = conn.execute("INSERT INTO comptes (numero, libelle) VALUES ('681', 'Dotations aux amortissements')")
        compte_68 = {"id": cur.lastrowid}
    else:
        compte_68 = {"id": compte_68["id"]}
    nb = 0
    for immo in immos:
        dotation = round(immo["valeur_origine"] / immo["duree_mois"], 2)
        if dotation <= 0:
            continue
        compte_dap = conn.execute(
            "SELECT id FROM comptes WHERE numero = ?", (f"28{immo['compte_id']}",)
        ).fetchone()
        if not compte_dap:
            compte_row = conn.execute("SELECT numero FROM comptes WHERE id = ?", (immo["compte_id"],)).fetchone()
            cur = conn.execute(
                "INSERT INTO comptes (numero, libelle) VALUES (?, ?)",
                (f"28{compte_row['numero']}", f"Amort. {compte_row['numero']}"),
            )
            compte_dap = {"id": cur.lastrowid}
        else:
            compte_dap = {"id": compte_dap["id"]}
        conn.execute(
            """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat)
               VALUES (?, ?, ?, ?, ?, 0, 'brouillon')""",
            (date, journal_id["id"], compte_68["id"], f"Amort. {immo['libelle']}", dotation),
        )
        conn.execute(
            """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat)
               VALUES (?, ?, ?, ?, 0, ?, 'brouillon')""",
            (date, journal_id["id"], compte_dap["id"], f"Amort. {immo['libelle']}", dotation),
        )
        nb += 1
    conn.commit()
    conn.close()
    return jsonify({"ok": True, "nb_immos": nb})


# --- EF-34 : lettrage ---


def _next_lettrage_code(path: str) -> str:
    conn = sqlite3.connect(path)
    year = datetime.now(timezone.utc).year
    row = conn.execute(
        "SELECT lettrage_code FROM ecritures WHERE lettrage_code LIKE ? ORDER BY lettrage_code DESC LIMIT 1",
        (f"LTR-{year}-%",),
    ).fetchone()
    conn.close()
    seq = 1
    if row:
        try:
            seq = int(row[0].rsplit("-", 1)[1]) + 1
        except (ValueError, IndexError):
            seq = 1
    return f"LTR-{year}-{seq:03d}"


@api_bp.route("/ecritures/lettrer", methods=["POST"])
def lettrer_ecritures():
    """EF-34 : valide un lettrage sur une sélection d'écritures (génère le code LTR)."""
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    ids = data.get("ecriture_ids") or []
    if not isinstance(ids, list) or len(ids) < 2:
        return jsonify({"ok": False, "error": "ecriture_ids : liste d'au moins 2 id requise"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    code = _next_lettrage_code(path)
    date_let = datetime.now(timezone.utc).date().isoformat()
    save_history_snapshot(path, f"Lettrage {code}")
    key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
    result = apply_change_blocks(path, [{
        "op": "lettrer",
        "key": f"ltr:{code}",
        "data": {"lettrage_code": code, "lettrage_date": date_let, "ecriture_ids": ids},
    }], enc_key=key)
    if result["errors"]:
        return jsonify({"ok": False, "error": "; ".join(result["errors"])}), 400
    return jsonify({"ok": True, "lettrage_code": code, "data": dump_db(path)})


@api_bp.route("/ecritures/delettrer", methods=["POST"])
def delettrer_ecritures():
    """EF-34 : annulation de lettrage (admin uniquement)."""
    user, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    ids = data.get("ecriture_ids") or []
    if not isinstance(ids, list) or not ids:
        return jsonify({"ok": False, "error": "ecriture_ids requis"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    save_history_snapshot(path, f"Délettrage {ids}")
    key = crypto.get_encryption_key(current_app.config["DATA_DIR"])
    result = apply_change_blocks(path, [{
        "op": "delettrer",
        "key": f"deltr:{','.join(str(i) for i in ids)}",
        "data": {"ecriture_ids": ids},
    }], enc_key=key)
    return jsonify({"ok": True, "result": result, "data": dump_db(path)})


# --- EF-32 : consultation du journal d'audit (base client) ---


@api_bp.route("/audit")
def audit_list():
    """EF-32 : liste des entrées d'audit de la base client (admin/expert-comptable)."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    from app.audit import list_audit
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    rows = list_audit(
        conn,
        user=request.args.get("user", ""),
        action=request.args.get("action", ""),
        date_debut=request.args.get("date_debut", ""),
        date_fin=request.args.get("date_fin", ""),
        limit=int(request.args.get("limit", "500")),
    )
    conn.close()
    return jsonify({"ok": True, "entries": rows})


@api_bp.route("/audit/export")
def audit_export():
    """EF-32 : export CSV du journal d'audit (mêmes filtres que /api/audit)."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    from app.audit import list_audit, export_csv
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    rows = list_audit(conn, user=request.args.get("user", ""), action=request.args.get("action", ""),
                      date_debut=request.args.get("date_debut", ""), date_fin=request.args.get("date_fin", ""))
    conn.close()
    return Response(export_csv(rows), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=audit-log.csv"})


@api_bp.route("/audit/entity/<entity>/<entity_id>")
def audit_entity(entity: str, entity_id: str):
    """EF-32 : historique d'audit d'une entité métier (ex: ecriture/42)."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    from app.audit import list_audit
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    all_rows = list_audit(conn, limit=10000)
    conn.close()
    rows = [r for r in all_rows if r["entity"] == entity and str(r["entity_id"]) == str(entity_id)]
    return jsonify({"ok": True, "entries": rows})


@api_bp.route("/admin/audit")
def admin_audit():
    """EF-32 : audit global serveur (users.db) — connexions par user/cabinet (admin)."""
    user, err = _require_role("administrateur")
    if err:
        return err
    from app.auth import _users_db_path
    from app.audit import list_audit
    conn = sqlite3.connect(_users_db_path(current_app.config["DATA_DIR"]))
    rows = list_audit(conn, user=request.args.get("user", ""), action=request.args.get("action", ""),
                      limit=int(request.args.get("limit", "500")))
    conn.close()
    return jsonify({"ok": True, "entries": rows})


@api_bp.route("/ecritures/rapprochement")
def rapprochement():
    """EF-34 : propose les écritures soldant le solde des ids donnés (même compte, non lettrées)."""
    user, err = _require_user()
    if err:
        return err
    ids = [int(x) for x in request.args.getlist("ids")]
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        f"SELECT * FROM ecritures WHERE id IN ({','.join('?' * len(ids))})", ids
    ).fetchall() if ids else []
    if not rows:
        conn.close()
        return jsonify({"ok": True, "propositions": []})
    compte_id = rows[0]["compte_id"]
    solde = sum((r["debit"] or 0) - (r["credit"] or 0) for r in rows)
    propositions = conn.execute(
        """SELECT * FROM ecritures WHERE compte_id = ? AND etat != 'lettree'
           AND id NOT IN (%s) AND (debit - credit) * ? < 0 ORDER BY date"""
        % (",".join("?" * len(ids)),),
        (compte_id, *ids, solde),
    ).fetchall()
    conn.close()
    return jsonify({"ok": True, "solde": solde, "propositions": [dict(p) for p in propositions]})


# --- EF-11 : gestion des utilisateurs (administrateur) et des clients ---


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
    ok, error = register_user(
        current_app.config["DATA_DIR"],
        (data.get("username") or "").strip(),
        data.get("password") or "",
        data.get("role") or "comptable",
    )
    if not ok:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"])})


@api_bp.route("/users/<username>/update", methods=["POST"])
def update_user_route(username: str):
    """Administrateur : modifie tout. Expert-comptable : infos légales du client uniquement."""
    user, err = _require_user()
    if err:
        return err
    role = session.get("role", "comptable")
    data = request.get_json(silent=True) or {}
    if role == "administrateur":
        error = update_user(
            current_app.config["DATA_DIR"],
            username,
            role=data.get("role"),
            password=data.get("password"),
            societe=data.get("societe"),
            siren=data.get("siren"),
            type_societe=data.get("type_societe"),
        )
    elif role == "expert-comptable":
        if "role" in data or "password" in data:
            return jsonify({"ok": False, "error": "L'expert-comptable ne peut modifier que les informations légales"}), 403
        error = update_user(
            current_app.config["DATA_DIR"],
            username,
            societe=data.get("societe"),
            siren=data.get("siren"),
            type_societe=data.get("type_societe"),
        )
    else:
        return jsonify({"ok": False, "error": "Accès réservé à l'administrateur ou à l'expert-comptable"}), 403
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"])})


@api_bp.route("/users/<username>/delete", methods=["POST"])
def delete_user_route(username: str):
    user, err = _require_role("administrateur")
    if err:
        return err
    error = delete_user(current_app.config["DATA_DIR"], username, user)
    if error:
        return jsonify({"ok": False, "error": error}), 400
    return jsonify({"ok": True, "users": list_users(current_app.config["DATA_DIR"])})


@api_bp.route("/clients")
def get_clients():
    """Liste des clients avec informations légales et état de leur base (admin + expert-comptable)."""
    user, err = _require_role("administrateur", "expert-comptable")
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    clients = []
    for u in list_users(data_dir):
        db_path = get_client_db(data_dir, u["username"])
        size = os.path.getsize(db_path) if os.path.exists(db_path) else 0
        conn = sqlite3.connect(db_path)
        nb_ecritures = conn.execute("SELECT COUNT(*) FROM ecritures").fetchone()[0]
        version = conn.execute("PRAGMA user_version").fetchone()[0] or 1
        last_hist = conn.execute(
            "SELECT created_at FROM history ORDER BY id DESC LIMIT 1"
        ).fetchone()
        conn.close()
        clients.append(
            {
                "username": u["username"],
                "role": u["role"],
                "societe": u["societe"],
                "siren": u["siren"],
                "type_societe": u.get("type_societe", ""),
                "db": {
                    "size_bytes": size,
                    "nb_ecritures": nb_ecritures,
                    "schema_version": version,
                    "last_snapshot": last_hist[0] if last_hist else None,
                },
            }
        )
    return jsonify({"ok": True, "clients": clients})


# --- EF-13 / EF-14 : vue Traitement et vue Cerfa & EDI ---

CERFA_BUILDERS = {
    "liasse": (liasse.liasse_cerfa_xml, liasse.liasse_pdf),
    "is": (impot_societes.cerfa_2065_xml, impot_societes.cerfa_2065_pdf),
    "tva": (tva_mod.cerfa_3310_xml, tva_mod.cerfa_3310_pdf),
}


@api_bp.route("/me/profile")
def me_profile():
    """Profil complet du client connecté (inclut type_societe)."""
    user, err = _require_user()
    if err:
        return err
    profile = get_user_profile(current_app.config["DATA_DIR"], user)
    if not profile:
        return jsonify({"ok": False, "error": "Profil introuvable"}), 404
    return jsonify({"ok": True, "profile": profile})


@api_bp.route("/cerfa/types-societe")
def cerfa_types_societe():
    """Liste les types de société supportés pour la génération de liasse."""
    from app.nomenclature import TYPE_SOCIETE_LABELS
    return jsonify({"ok": True, "types": [
        {"code": code, "label": TYPE_SOCIETE_LABELS[code]} for code in TYPES_SOCIETE
    ]})


def _serve_doc(xml_str: str, pdf_bytes: bytes, fmt: str, filename_base: str):
    if fmt == "pdf":
        return Response(
            pdf_bytes,
            mimetype="application/pdf",
            headers={"Content-Disposition": f"attachment; filename={filename_base}.pdf"},
        )
    return Response(
        xml_str,
        mimetype="application/xml",
        headers={"Content-Disposition": f"attachment; filename={filename_base}.xml"},
    )


def _data_exercice_actif(user: str):
    """Dumpe la base client en ne retenant que les écritures de l'exercice actif.
    Marque au passage les écritures hors range en 'erreur'."""
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    exercices_mod.marquer_erreurs_hors_range(conn)
    conn.row_factory = sqlite3.Row
    actif = conn.execute(
        "SELECT id, date_debut, date_fin FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    conn.close()
    data = dump_db(path)
    if actif:
        ex_id = actif["id"]
        data["ecritures"] = [
            e for e in data["ecritures"]
            if (e.get("exercice_id") in (None, ex_id))
            and actif["date_debut"] <= e.get("date", "") <= actif["date_fin"]
            and e.get("etat") != "erreur"
        ]
        data["exercice_actif"] = dict(actif)
    return data


@api_bp.route("/traitement/grand-livre")
def traitement_grand_livre():
    user, err = _require_user()
    if err:
        return err
    data = _data_exercice_actif(user)
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.grand_livre_xml(data), liasse.grand_livre_pdf(data), fmt, "grand-livre")


@api_bp.route("/traitement/compte-resultat")
def traitement_compte_resultat():
    user, err = _require_user()
    if err:
        return err
    data = _data_exercice_actif(user)
    cr = liasse.compte_resultat(data)
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.compte_resultat_xml(cr), liasse.compte_resultat_pdf(cr), fmt, "compte-de-resultat")


@api_bp.route("/traitement/plaquette")
def traitement_plaquette():
    user, err = _require_user()
    if err:
        return err
    data = _data_exercice_actif(user)
    pl = liasse.plaquette(data)
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.plaquette_xml(pl), liasse.plaquette_pdf(pl), fmt, "plaquette")


@api_bp.route("/traitement/is")
def traitement_is():
    user, err = _require_user()
    if err:
        return err
    data = _data_exercice_actif(user)
    return jsonify({"ok": True, "is": impot_societes.calcul_is(data)})


@api_bp.route("/traitement/tva")
def traitement_tva():
    user, err = _require_user()
    if err:
        return err
    data = _data_exercice_actif(user)
    return jsonify({"ok": True, "tva": tva_mod.calcul_tva(data)})


@api_bp.route("/cerfa/<cerfa_type>")
def cerfa_download(cerfa_type: str):
    user, err = _require_user()
    if err:
        return err
    if cerfa_type not in CERFA_BUILDERS and cerfa_type != "liasse_fiscale":
        return jsonify({"ok": False, "error": "Type de cerfa inconnu"}), 404
    data_dir = current_app.config["DATA_DIR"]
    path = get_client_db(data_dir, user)
    data = dump_db(path)
    fmt = request.args.get("format", "xml")

    if cerfa_type == "liasse_fiscale":
        profile = get_user_profile(data_dir, user) or {}
        type_societe = profile.get("type_societe", "")
        siren = profile.get("siren", "")
        societe = profile.get("societe", "")
        xml_str = liasse_fiscale.generer_liasse_xml(type_societe, data, siren=siren, societe=societe)
        return Response(
            xml_str,
            mimetype="application/xml",
            headers={"Content-Disposition": f"attachment; filename=liasse-fiscale-{type_societe or 'IS'}.xml"},
        )

    xml_str, pdf_fn = CERFA_BUILDERS[cerfa_type]
    return _serve_doc(xml_str(data), pdf_fn(data), fmt, f"cerfa-{cerfa_type}")


@api_bp.route("/cerfa/<cerfa_type>/transmettre", methods=["POST"])
def cerfa_transmettre(cerfa_type: str):
    """Transmission EDI du cerfa via Teledec (API fournie ultérieurement)."""
    user, err = _require_user()
    if err:
        return err
    if cerfa_type not in CERFA_BUILDERS:
        return jsonify({"ok": False, "error": "Type de cerfa inconnu"}), 404
    path = get_client_db(current_app.config["DATA_DIR"], user)
    data = dump_db(path)
    xml_msg = CERFA_BUILDERS[cerfa_type][0](data)
    client = teledec.TeledecClient()
    try:
        accuse = client.transmettre(cerfa_type, xml_msg)
    except teledec.TeledecNotConfigured as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": False}), 502
    except NotImplementedError as exc:
        return jsonify({"ok": False, "error": str(exc), "teledec_configured": True}), 502
    conn = sqlite3.connect(path)
    conn.execute(
        "INSERT INTO transmissions (cerfa, id_transmission, statut, payload) VALUES (?, ?, ?, ?)",
        (cerfa_type, accuse.get("id_transmission", ""), accuse.get("statut", ""), xml_msg),
    )
    conn.commit()
    conn.close()
    return jsonify({"ok": True, "accuse": accuse})


@api_bp.route("/cerfa/transmissions")
def cerfa_transmissions():
    user, err = _require_user()
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT id, cerfa, id_transmission, statut, created_at FROM transmissions ORDER BY id DESC"
    ).fetchall()
    conn.close()
    return jsonify({"ok": True, "transmissions": [dict(r) for r in rows]})


@api_bp.route("/liasse/pdf-to-xml", methods=["POST"])
def liasse_pdf_to_xml():
    """Convertit un PDF de liasse fiscale uploadé en XML structuré (numéros de cases)."""
    user, err = _require_user()
    if err:
        return err
    upload = request.files.get("file")
    if upload is None or upload.filename == "":
        return jsonify({"ok": False, "error": "Aucun fichier fourni (champ 'file')"}), 400
    data_dir = current_app.config["DATA_DIR"]
    profile = get_user_profile(data_dir, user) or {}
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


# --- Gestion des exercices (EF-28) et liasses sauvegardées ---

from app import exercices as exercices_mod


@api_bp.route("/exercices")
def get_exercices():
    user, err = _require_user()
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    exs = exercices_mod.list_exercices(conn)
    conn.close()
    return jsonify({"ok": True, "exercices": exs})


@api_bp.route("/exercices/actif")
def get_exercice_actif():
    user, err = _require_user()
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    conn.row_factory = sqlite3.Row
    actif = conn.execute(
        "SELECT * FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    nb_err = 0
    if actif:
        nb_err = conn.execute(
            "SELECT COUNT(*) FROM ecritures WHERE etat = 'erreur'"
        ).fetchone()[0]
    conn.close()
    return jsonify({
        "ok": True,
        "exercice": dict(actif) if actif else None,
        "nb_erreurs": nb_err,
    })


@api_bp.route("/exercices/creer", methods=["POST"])
def creer_exercice_route():
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    if data.get("mode") == "suivant":
        ok, msg, ex_id = exercices_mod.creer_exercice_suivant(conn)
    else:
        ok, msg, ex_id = exercices_mod.creer_exercice(conn, data.get("date_debut", ""), data.get("date_fin", ""))
    conn.close()
    if not ok:
        return jsonify({"ok": False, "error": msg}), 400
    return jsonify({"ok": True, "exercice_id": ex_id})


@api_bp.route("/exercices/<int:exercice_id>/cloturer", methods=["POST"])
def cloturer_exercice_route(exercice_id: int):
    user, err = _require_user()
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    ok, msg = exercices_mod.cloturer_exercice(conn, exercice_id)
    conn.close()
    if not ok:
        return jsonify({"ok": False, "error": msg}), 400
    return jsonify({"ok": True})


@api_bp.route("/exercices/<int:exercice_id>/reouvrir", methods=["POST"])
def reouvrir_exercice_route(exercice_id: int):
    user, err = _require_role("administrateur")
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    ok, msg = exercices_mod.reouvrir_exercice(conn, exercice_id)
    conn.close()
    if not ok:
        return jsonify({"ok": False, "error": msg}), 400
    return jsonify({"ok": True})


@api_bp.route("/liasses/<cerfa>/sauvegarder", methods=["POST"])
def sauvegarder_liasse_route(cerfa: str):
    """Sauvegarde la liasse XML éditée pour l'exercice actif."""
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    xml = data.get("xml", "")
    if not xml:
        return jsonify({"ok": False, "error": "XML vide"}), 400
    data_dir = current_app.config["DATA_DIR"]
    conn = sqlite3.connect(get_client_db(data_dir, user))
    conn.row_factory = sqlite3.Row
    actif = conn.execute(
        "SELECT id FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if not actif:
        conn.close()
        return jsonify({"ok": False, "error": "Aucun exercice ouvert"}), 400
    profile = get_user_profile(data_dir, user) or {}
    exercices_mod.sauvegarder_liasse(conn, actif["id"], profile.get("type_societe", ""), cerfa, xml)
    conn.close()
    return jsonify({"ok": True})


@api_bp.route("/liasses/<cerfa>")
def charger_liasse_route(cerfa: str):
    """Retourne la liasse sauvegardée (édition) ou la génère si absente."""
    user, err = _require_user()
    if err:
        return err
    data_dir = current_app.config["DATA_DIR"]
    conn = sqlite3.connect(get_client_db(data_dir, user))
    conn.row_factory = sqlite3.Row
    actif = conn.execute(
        "SELECT id FROM exercices WHERE statut = 'ouvert' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if actif:
        xml = exercices_mod.charger_liasse(conn, actif["id"], cerfa)
        if xml:
            conn.close()
            return Response(xml, mimetype="application/xml")
    conn.close()
    data = dump_db(get_client_db(data_dir, user))
    profile = get_user_profile(data_dir, user) or {}
    xml = liasse_fiscale.generer_liasse_xml(profile.get("type_societe", ""), data, siren=profile.get("siren", ""), societe=profile.get("societe", ""))
    return Response(xml, mimetype="application/xml")


# --- EF-17 : section Banque (transformation de PDF uploadés en écritures à valider) ---


def _journal_banque(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT id FROM journaux WHERE code = 'BQ'").fetchone()
    if row:
        return row[0]
    cur = conn.execute("INSERT INTO journaux (code, libelle) VALUES ('BQ', 'Banque')")
    return cur.lastrowid


def _compte_banque(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT id FROM comptes WHERE numero = '512'").fetchone()
    if row:
        return row[0]
    cur = conn.execute("INSERT INTO comptes (numero, libelle) VALUES ('512', 'Banque')")
    return cur.lastrowid


@api_bp.route("/traitement/documents", methods=["POST"])
def traitement_documents():
    """EF-19 : dépose multi-documents -> pipeline OCR -> LLM (tools) -> lignes proposées (brouillons)."""
    user, err = _require_user()
    if err:
        return err
    uploads = [u for u in request.files.getlist("files") if u and u.filename]
    if not uploads:
        return jsonify({"ok": False, "error": "Aucun fichier fourni (champ 'files')"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    fichiers = [(u.filename, u.read()) for u in uploads]
    for nom, contenu in fichiers:
        conn.execute(
            "INSERT OR IGNORE INTO documents (filename, contenu) VALUES (?, ?)", (nom, contenu)
        )
    try:
        lignes = pipeline.run_pipeline(conn, fichiers, request.form.get("type_document", ""))
        conn.commit()
    except Exception as exc:
        conn.close()
        return jsonify({"ok": False, "error": str(exc)}), 500
    conn.close()
    return jsonify({"ok": True, "lignes": lignes})


@api_bp.route("/admin/encryption", methods=["GET"])
def admin_encryption_get():
    """V-ARC-4 : état du chiffrement serveur (url + key_set) — jamais la clé (admin)."""
    ferr = _require_feature("admin")
    if ferr:
        return ferr
    user, err = _require_role("administrateur")
    if err:
        return err
    return jsonify({"ok": True, **crypto.get_encryption(current_app.config["DATA_DIR"])})


@api_bp.route("/admin/encryption", methods=["POST"])
def admin_encryption_set():
    """V-ARC-4 : définit la clé AES associée à l'URL du serveur (admin uniquement)."""
    ferr = _require_feature("admin")
    if ferr:
        return ferr
    user, err = _require_role("administrateur")
    if err:
        return err
    data = request.get_json(silent=True) or {}
    url = data.get("url", "")
    key = data.get("key", "")
    if not url or not key:
        return jsonify({"ok": False, "error": "url et key requis"}), 400
    crypto.set_encryption_key(current_app.config["DATA_DIR"], url, key)
    return jsonify({"ok": True, "url": url, "key_set": True})


@api_bp.route("/models")
def models_status():
    """EF-25 V-MDL-1 : état des poids LLM/OCR (not_downloaded/downloading/ready/error + %)."""
    user, err = _require_user()
    if err:
        return err
    return jsonify({"ok": True, "models": models.get_models_status(current_app.config["DATA_DIR"])})


@api_bp.route("/models/<name>/download", methods=["POST"])
def models_download(name: str):
    """EF-25 V-MDL-2 : lance le téléchargement d'un poids en arrière-plan (ignoré si en cours)."""
    user, err = _require_user()
    if err:
        return err
    result = models.start_download(current_app.config["DATA_DIR"], name)
    return jsonify(result)


@api_bp.route("/banque/ocr", methods=["POST"])
def banque_ocr():
    """OCR serveur de un ou plusieurs PDF de relevé (champ 'files', multi-fichiers).

    Ne crée AUCUNE écriture : produit des lignes proposées (releve_lignes, statut
    'propose') avec compte proposé par apprentissage. L'insertion en compta se fait
    à la validation par l'opérateur.
    """
    user, err = _require_user()
    if err:
        return err
    uploads = request.files.getlist("files") or ([request.files["file"]] if request.files.get("file") else [])
    uploads = [u for u in uploads if u and u.filename]
    if not uploads:
        return jsonify({"ok": False, "error": "Aucun fichier PDF fourni (champ 'files')"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    compte_defaut = _compte_banque(conn)
    out = []
    for upload in uploads:
        contenu = upload.read()
        conn.execute(
            "INSERT OR IGNORE INTO documents (filename, contenu) VALUES (?, ?)",
            (upload.filename, contenu),
        )
        try:
            texte = ocr.extract_text_from_pdf(contenu)
        except ocr.OcrEngineUnavailable as exc:
            conn.close()
            return jsonify({"ok": False, "error": str(exc)}), 501
        lignes = releve.parse_releve_auto(texte, request.form.get("type_document", ""))
        if not lignes:
            out.append({"source": upload.filename, "lignes": [], "erreur": "Aucune ligne reconnue"})
            continue
        for ln in lignes:
            compte_id, confiance = releve.proposer_compte(conn, ln["libelle"])
            if compte_id is None:
                compte_id, confiance = compte_defaut, 0.0
            conn.execute(
                """INSERT INTO releve_lignes (source, date, libelle, montant, compte_id, confiance)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (upload.filename, ln["date"], ln["libelle"], ln["montant"], compte_id, confiance),
            )
            out.append({
                "source": upload.filename, "id": conn.execute("SELECT last_insert_rowid()").fetchone()[0],
                **ln, "compte_id": compte_id, "confiance": confiance,
            })
    conn.commit()
    conn.close()
    return jsonify({"ok": True, "lignes": out})


@api_bp.route("/banque/lignes")
def banque_lignes():
    user, err = _require_user()
    if err:
        return err
    conn = sqlite3.connect(get_client_db(current_app.config["DATA_DIR"], user))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """SELECT r.id, r.source, r.date, r.libelle, r.montant, r.compte_id, r.confiance,
                  r.statut, r.ecriture_id, e.etat, c.numero AS compte_numero
           FROM releve_lignes r
           LEFT JOIN ecritures e ON e.id = r.ecriture_id
           LEFT JOIN comptes c ON c.id = r.compte_id
           ORDER BY r.id"""
    ).fetchall()
    conn.close()
    return jsonify({"ok": True, "lignes": [dict(r) for r in rows]})


@api_bp.route("/banque/lignes/<int:ligne_id>/update", methods=["POST"])
def banque_ligne_update(ligne_id: int):
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM releve_lignes WHERE id = ?", (ligne_id,)).fetchone()
    if not row:
        conn.close()
        return jsonify({"ok": False, "error": "Ligne introuvable"}), 404
    date = data.get("date", row["date"])
    libelle = data.get("libelle", row["libelle"])
    montant = float(data.get("montant", row["montant"]))
    compte_id = data.get("compte_id", row["compte_id"])
    confiance = row["confiance"]
    if "compte_id" in data:
        _, confiance = releve.proposer_compte(conn, libelle)
    conn.execute(
        "UPDATE releve_lignes SET date=?, libelle=?, montant=?, compte_id=?, confiance=? WHERE id=?",
        (date, libelle, montant, compte_id, confiance, ligne_id),
    )
    conn.commit()
    conn.close()
    return banque_lignes()


@api_bp.route("/banque/lignes/<int:ligne_id>/etat", methods=["POST"])
def banque_ligne_etat(ligne_id: int):
    """Passe l'écriture en validé / brouillon / erroné (EF-22)."""
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    etat = data.get("etat")
    from app.db_manager import ETATS_ECRITURE

    if etat not in ETATS_ECRITURE:
        return jsonify({"ok": False, "error": f"état invalide (attendu : {'/'.join(ETATS_ECRITURE)})"}), 400
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM releve_lignes WHERE id = ?", (ligne_id,)).fetchone()
    if not row or not row["ecriture_id"]:
        conn.close()
        return jsonify({"ok": False, "error": "Ligne ou écriture introuvable"}), 404
    conn.execute("UPDATE ecritures SET etat = ? WHERE id = ?", (etat, row["ecriture_id"]))
    conn.execute("UPDATE releve_lignes SET statut = ? WHERE id = ?", (etat, ligne_id))
    conn.commit()
    conn.close()
    return banque_lignes()


@api_bp.route("/banque/lignes/<int:ligne_id>/piece")
def banque_ligne_piece(ligne_id: int):
    """Renvoie la pièce jointe transformée (PDF NB réduit) de la ligne."""
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM releve_lignes WHERE id = ?", (ligne_id,)).fetchone()
    if not row:
        conn.close()
        return jsonify({"ok": False, "error": "Ligne introuvable"}), 404
    contenu = None
    if row["ecriture_id"]:
        e = conn.execute(
            "SELECT piece_binaire FROM ecritures WHERE id = ?", (row["ecriture_id"],)
        ).fetchone()
        if e and e["piece_binaire"]:
            contenu = e["piece_binaire"]
    if contenu is None:
        d = conn.execute(
            "SELECT contenu FROM documents WHERE filename = ?", (row["source"],)
        ).fetchone()
        contenu = d["contenu"] if d else None
    conn.close()
    if not contenu:
        return jsonify({"ok": False, "error": "Aucune pièce jointe"}), 404
    return Response(
        contenu,
        mimetype="application/pdf",
        headers={"Content-Disposition": f"inline; filename={row['source']}"},
    )


@api_bp.route("/banque/lignes/<int:ligne_id>/valider", methods=["POST"])
def banque_ligne_valider(ligne_id: int):
    """Validation opérateur : insère l'écriture en compta (brouillon) + apprentissage."""
    user, err = _require_user()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    path = get_client_db(current_app.config["DATA_DIR"], user)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT * FROM releve_lignes WHERE id = ?", (ligne_id,)).fetchone()
    if not row:
        conn.close()
        return jsonify({"ok": False, "error": "Ligne introuvable"}), 404
    if row["statut"] == "valide":
        conn.close()
        return banque_lignes()
    compte_id = data.get("compte_id", row["compte_id"])
    if not compte_id:
        conn.close()
        return jsonify({"ok": False, "error": "Aucun compte proposé : choisissez un compte"}), 400
    journal_id = _journal_banque(conn)
    doc = conn.execute(
        "SELECT id, contenu FROM documents WHERE filename = ?", (row["source"],)
    ).fetchone()
    document_id = doc["id"] if doc else None
    contenu = doc["contenu"] if doc else b""
    piece_hash = hashlib.sha256(contenu).hexdigest() if contenu else None
    if piece_hash:
        deja = conn.execute(
            """SELECT id FROM ecritures WHERE piece_hash = ? AND date = ?
               AND ABS(debit - ?) < 0.005 AND ABS(credit - ?) < 0.005""",
            (piece_hash, row["date"], max(0.0, row["montant"]), max(0.0, -row["montant"])),
        ).fetchone()
        if deja:
            conn.execute(
                "UPDATE releve_lignes SET statut='duplicata' WHERE id=?", (ligne_id,)
            )
            conn.commit()
            row2 = conn.execute("SELECT * FROM releve_lignes WHERE id=?", (ligne_id,)).fetchone()
            conn.close()
            return jsonify({
                "ok": True,
                "duplicata": True,
                "error": f"Duplicata : pièce déjà enregistrée (écriture #{deja['id']})",
                "ligne": dict(row2),
            })
    # doublon : écriture validée très similaire (même date, montant, fournisseur)
    fournisseur = releve.label_norm(row["libelle"])
    doublon = conn.execute(
        """SELECT id FROM ecritures
           WHERE date = ? AND ABS(debit - ?) < 0.005 AND ABS(credit - ?) < 0.005
             AND etat = 'valide'
           LIMIT 1""",
        (row["date"], max(0.0, row["montant"]), max(0.0, -row["montant"])),
    ).fetchone()
    # fournisseur/client : même label dans le libellé
    if not doublon:
        doublon = conn.execute(
            "SELECT id FROM ecritures WHERE etat='valide' AND libelle LIKE ? LIMIT 1",
            (f"%{row['libelle'][:20]}%",),
        ).fetchone()
    if document_id:
        conn.execute(
            "UPDATE documents SET fournisseur = ? WHERE id = ?",
            (releve.label_norm(row["libelle"]), document_id),
        )
    lignes_doc = conn.execute(
        "SELECT date, libelle, montant FROM releve_lignes WHERE source = ?", (row["source"],)
    ).fetchall()
    piece_json = _json.dumps([dict(l) for l in lignes_doc], ensure_ascii=False)
    piece_binaire = image.reduce_pdf_bw(contenu) if contenu else None
    etat_final = "doublon" if doublon else "valide"
    cur = conn.execute(
        """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat,
           document_id, piece_ref, piece_binaire, piece_json, piece_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            row["date"], journal_id, compte_id, row["libelle"],
            max(0.0, row["montant"]), max(0.0, -row["montant"]), etat_final, document_id,
            row["source"], piece_binaire, piece_json, piece_hash,
        ),
    )
    ecriture_id = cur.lastrowid
    releve.enregistrer_apprentissage(conn, row["libelle"], compte_id)
    conn.execute(
        "UPDATE releve_lignes SET statut='valide', compte_id=?, confiance=1.0, ecriture_id=? WHERE id=?",
        (compte_id, ecriture_id, ligne_id),
    )
    # EF-20 : recherche serveur des éléments du même fournisseur et des écritures liées
    docs_fournisseur = conn.execute(
        "SELECT id, filename, fournisseur, created_at FROM documents WHERE fournisseur = ? ORDER BY id",
        (fournisseur,),
    ).fetchall()
    ecritures_liees = conn.execute(
        """SELECT e.id, e.date, e.libelle, e.debit, e.credit, e.etat, e.document_id
           FROM ecritures e JOIN documents d ON d.id = e.document_id
           WHERE d.fournisseur = ? ORDER BY e.date, e.id""",
        (fournisseur,),
    ).fetchall()
    ecriture = conn.execute(
        "SELECT * FROM ecritures WHERE id = ?", (ecriture_id,)
    ).fetchone()
    conn.commit()
    conn.close()
    return jsonify({
        "ok": True,
        "ligne": dict(row),
        "ecriture": {**dict(ecriture), "piece_binaire": None, "piece_json": piece_json},
        "doublon": bool(doublon),
        "documents_fournisseur": [dict(d) for d in docs_fournisseur],
        "ecritures_liees": [dict(e) for e in ecritures_liees],
    })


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
