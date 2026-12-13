import os
import sqlite3

from flask import Blueprint, Response, current_app, jsonify, request, send_file, session

from app import drive, impot_societes, liasse, ocr, releve, teledec
from app import tva as tva_mod
from app.auth import (
    ROLES,
    delete_user,
    list_users,
    register_user,
    update_user,
)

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


def _require_user():
    if "user" not in session:
        return None, (jsonify({"ok": False, "error": "Non authentifié"}), 401)
    return session["user"], None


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
        save_history_snapshot(path, payload.get("label", ""))
        result = apply_change_blocks(path, blocks)
    else:
        result = {"applied": 0, "errors": []}
    return jsonify({"ok": True, "result": result, "data": dump_db(path)})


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
        )
    elif role == "expert-comptable":
        if "role" in data or "password" in data:
            return jsonify({"ok": False, "error": "L'expert-comptable ne peut modifier que les informations légales"}), 403
        error = update_user(
            current_app.config["DATA_DIR"],
            username,
            societe=data.get("societe"),
            siren=data.get("siren"),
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


@api_bp.route("/traitement/grand-livre")
def traitement_grand_livre():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.grand_livre_xml(data), liasse.grand_livre_pdf(data), fmt, "grand-livre")


@api_bp.route("/traitement/compte-resultat")
def traitement_compte_resultat():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    cr = liasse.compte_resultat(data)
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.compte_resultat_xml(cr), liasse.compte_resultat_pdf(cr), fmt, "compte-de-resultat")


@api_bp.route("/traitement/plaquette")
def traitement_plaquette():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    pl = liasse.plaquette(data)
    fmt = request.args.get("format", "xml")
    return _serve_doc(liasse.plaquette_xml(pl), liasse.plaquette_pdf(pl), fmt, "plaquette")


@api_bp.route("/traitement/is")
def traitement_is():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return jsonify({"ok": True, "is": impot_societes.calcul_is(data)})


@api_bp.route("/traitement/tva")
def traitement_tva():
    user, err = _require_user()
    if err:
        return err
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    return jsonify({"ok": True, "tva": tva_mod.calcul_tva(data)})


@api_bp.route("/cerfa/<cerfa_type>")
def cerfa_download(cerfa_type: str):
    user, err = _require_user()
    if err:
        return err
    if cerfa_type not in CERFA_BUILDERS:
        return jsonify({"ok": False, "error": "Type de cerfa inconnu"}), 404
    data = dump_db(get_client_db(current_app.config["DATA_DIR"], user))
    xml_str, pdf_fn = CERFA_BUILDERS[cerfa_type]
    fmt = request.args.get("format", "xml")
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


# --- EF-17 : section Banque (relevé bancaire, OCR, apprentissage) ---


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


@api_bp.route("/banque/releves")
def banque_releves():
    """Liste les PDF du partage Google Drive (méthodologie client/expert à définir)."""
    user, err = _require_user()
    if err:
        return err
    try:
        return jsonify({"ok": True, "releves": drive.DriveClient().list_pdfs()})
    except drive.DriveNotConfigured as exc:
        return jsonify({"ok": False, "error": str(exc), "drive_configured": False}), 501
    except NotImplementedError as exc:
        return jsonify({"ok": False, "error": str(exc), "drive_configured": True}), 501


@api_bp.route("/banque/importer", methods=["POST"])
def banque_importer():
    """Import du relevé par API (API à définir ultérieurement)."""
    user, err = _require_user()
    if err:
        return err
    return jsonify({"ok": False, "error": "API d'import bancaire à définir ultérieurement"}), 501


@api_bp.route("/banque/ocr", methods=["POST"])
def banque_ocr():
    """OCR serveur d'un relevé PDF (upload 'file' ou {releve: nom} via le partage Drive).

    Produit des lignes de relevé proposées comme écritures brouillon, avec compte
    proposé par apprentissage (probabiliste selon le libellé).
    """
    user, err = _require_user()
    if err:
        return err
    path = get_client_db(current_app.config["DATA_DIR"], user)
    upload = request.files.get("file")
    source = ""
    if upload is not None and upload.filename:
        pdf_bytes = upload.read()
        source = upload.filename
    else:
        payload = request.get_json(silent=True) or {}
        name = payload.get("releve", "")
        if not name:
            return jsonify({"ok": False, "error": "Fournir un fichier 'file' ou un 'releve'"}), 400
        try:
            pdf_bytes = drive.DriveClient().download(name)
        except drive.DriveNotConfigured as exc:
            return jsonify({"ok": False, "error": str(exc)}), 501
        except NotImplementedError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 501
        source = name
    texte = ocr.extract_text_from_pdf(pdf_bytes)
    lignes = releve.parse_releve(texte)
    if not lignes:
        return jsonify({"ok": False, "error": "Aucune ligne de relevé reconnue dans le PDF"}), 422
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    journal_id = _journal_banque(conn)
    compte_defaut = _compte_banque(conn)
    out = []
    for ln in lignes:
        compte_id, confiance = releve.proposer_compte(conn, ln["libelle"])
        if compte_id is None:
            compte_id, confiance = compte_defaut, 0.0
        cur = conn.execute(
            """INSERT INTO ecritures (date, journal_id, compte_id, libelle, debit, credit, etat)
               VALUES (?, ?, ?, ?, ?, ?, 'brouillon')""",
            (
                ln["date"],
                journal_id,
                compte_id,
                ln["libelle"],
                max(0.0, ln["montant"]),
                max(0.0, -ln["montant"]),
            ),
        )
        ecriture_id = cur.lastrowid
        conn.execute(
            """INSERT INTO releve_lignes (source, date, libelle, montant, compte_id, confiance, ecriture_id)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (source, ln["date"], ln["libelle"], ln["montant"], compte_id, confiance, ecriture_id),
        )
        out.append({**ln, "id": ecriture_id, "compte_id": compte_id, "confiance": confiance})
    conn.commit()
    conn.close()
    return jsonify({"ok": True, "source": source, "lignes": out})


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
    row = conn.execute(
        "SELECT * FROM releve_lignes WHERE id = ?", (ligne_id,)
    ).fetchone()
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
    if row["ecriture_id"]:
        conn.execute(
            """UPDATE ecritures SET date=?, libelle=?, compte_id=?, debit=?, credit=?
               WHERE id=? AND etat='brouillon'""",
            (date, libelle, compte_id, max(0.0, montant), max(0.0, -montant), row["ecriture_id"]),
        )
    conn.commit()
    conn.close()
    return banque_lignes()


@api_bp.route("/banque/lignes/<int:ligne_id>/valider", methods=["POST"])
def banque_ligne_valider(ligne_id: int):
    """Valide une ligne : écriture passée en 'valide' + apprentissage du libellé -> compte."""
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
    compte_id = data.get("compte_id", row["compte_id"])
    if not compte_id:
        conn.close()
        return jsonify({"ok": False, "error": "Aucun compte proposé : choisissez un compte"}), 400
    releve.enregistrer_apprentissage(conn, row["libelle"], compte_id)
    conn.execute(
        "UPDATE releve_lignes SET statut='valide', compte_id=?, confiance=1.0 WHERE id=?",
        (compte_id, ligne_id),
    )
    if row["ecriture_id"]:
        conn.execute(
            "UPDATE ecritures SET etat='valide', compte_id=? WHERE id=?",
            (compte_id, row["ecriture_id"]),
        )
    conn.commit()
    conn.close()
    return banque_lignes()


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
