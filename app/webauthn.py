"""WebAuthn minimal (clés de sécurité type YubiKey) : identification sans mot de passe.

- Enregistrement d'un credential ES256 (P-256, alg -7) par utilisateur, côté admin
  (création d'utilisateur) ou par soi-même. Seule la clé publique COSE est stockée.
- Connexion par assertion : vérification de la signature sur
  authenticatorData || SHA-256(clientDataJSON), du challenge de session, du flag UP.
- Le stockage des clés AES du coffre sur la clé de sécurité passe par l'extension
  PRF (eval) côté client : le blob de clés est aussi enveloppé en AES-256-GCM avec
  une clé dérivée du PRF (voir colonne wrap_prf_b64 de user_blob et le client JS).

Aucune bibliothèque externe : petit décodeur CBOR minimal pour lire
l'attestationObject et l'authenticatorData. L'attestation elle-même n'est pas
vérifiée (pas d'ancre de confiance) : le système est autonome, le credential
est simplement enregistré après preuve de possession de la clé privée (challenge).
"""

import base64
import hashlib
import os
import secrets
import sqlite3

from flask import Blueprint, jsonify, request, session

from app.rate_limit import rate_limited

webauthn_bp = Blueprint("webauthn", __name__, url_prefix="/api/webauthn")

RP_ID = os.environ.get("FLOW_RP_ID", "localhost")
RP_NAME = os.environ.get("FLOW_RP_NAME", "Flow")


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _b64u_dec(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


# --- Décodeur CBOR minimal (maps/bytes/text/int pour attestationObject + COSE) ---

def _cbor_read(buf: bytes, pos: int):
    ib = buf[pos]
    major, ai = ib >> 5, ib & 0x1F
    pos += 1
    if ai < 24:
        val = ai
    elif ai == 24:
        val = buf[pos]; pos += 1
    elif ai == 25:
        val = int.from_bytes(buf[pos:pos + 2], "big"); pos += 2
    elif ai == 26:
        val = int.from_bytes(buf[pos:pos + 4], "big"); pos += 4
    elif ai == 27:
        val = int.from_bytes(buf[pos:pos + 8], "big"); pos += 8
    else:
        raise ValueError("CBOR: additional info non supporté")
    if major == 0:
        return val, pos
    if major == 1:
        return -1 - val, pos
    if major == 2:
        return bytes(buf[pos:pos + val]), pos + val
    if major == 3:
        return buf[pos:pos + val].decode("utf-8"), pos + val
    if major == 5:
        out = {}
        for _ in range(val):
            k, pos = _cbor_read(buf, pos)
            v, pos = _cbor_read(buf, pos)
            out[k] = v
        return out, pos
    if major == 4:
        out = []
        for _ in range(val):
            v, pos = _cbor_read(buf, pos)
            out.append(v)
        return out, pos
    raise ValueError(f"CBOR: major type {major} non supporté")


def _parse_auth_data(auth_data: bytes) -> dict:
    if len(auth_data) < 37:
        raise ValueError("authData trop court")
    rp_id_hash = auth_data[:32]
    flags = auth_data[32]
    sign_count = int.from_bytes(auth_data[33:37], "big")
    pos = 37
    cred_id = None
    cose = None
    cose_raw = None
    if flags & 0x40:  # AT : attested credential data
        pos += 16  # aaguid
        cred_len = int.from_bytes(auth_data[pos:pos + 2], "big")
        pos += 2
        cred_id = auth_data[pos:pos + cred_len]
        pos += cred_len
        cose, end = _cbor_read(auth_data, pos)
        cose_raw = auth_data[pos:end]
        pos = end
    return {
        "rp_id_hash": rp_id_hash, "flags": flags, "sign_count": sign_count,
        "cred_id": cred_id, "cose": cose, "cose_raw": cose_raw,
    }


def _cose_es256_pubkey(cose: dict):
    """Extrait (x, y) d'une clé COSE ES256 (kty=2, alg=-7, crv=1, x=-2, y=-3)."""
    from cryptography.hazmat.primitives.asymmetric import ec
    if cose.get(1) != 2 or cose.get(3) != -7:
        raise ValueError("Seules les clés COSE ES256 (alg -7) sont supportées")
    x, y = cose.get(-2), cose.get(-3)
    if not x or not y or len(x) != 32 or len(y) != 32:
        raise ValueError("Coordonnées ES256 invalides")
    pub = ec.EllipticCurvePublicNumbers(
        int.from_bytes(x, "big"), int.from_bytes(y, "big"), ec.SECP256R1()
    ).public_key()
    return pub


# --- Stockage des credentials ---

def _init_webauthn_db(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    from app.auth import _users_conn
    conn = _users_conn(data_dir)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS webauthn_creds (
            cred_id TEXT PRIMARY KEY,
            cabinet_id INTEGER NOT NULL,
            username TEXT NOT NULL,
            cose_pub BLOB NOT NULL,
            sign_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            revoked_at TEXT
        )
        """
    )
    conn.commit()
    conn.close()


def _store_cred(data_dir, cabinet_id, username, cred_id_b64, cose_pub: bytes, sign_count: int) -> None:
    _init_webauthn_db(data_dir)
    from app.auth import _users_conn
    conn = _users_conn(data_dir)
    conn.execute(
        "INSERT OR REPLACE INTO webauthn_creds (cred_id, cabinet_id, username, cose_pub, sign_count) "
        "VALUES (?, ?, ?, ?, ?)",
        (cred_id_b64, cabinet_id, username, cose_pub, sign_count),
    )
    conn.commit()
    conn.close()


def _get_cred(data_dir, cred_id_b64):
    _init_webauthn_db(data_dir)
    from app.auth import _users_conn
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT * FROM webauthn_creds WHERE cred_id = ? AND revoked_at IS NULL", (cred_id_b64,)
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def _list_creds(data_dir, cabinet_id, username):
    _init_webauthn_db(data_dir)
    from app.auth import _users_conn
    conn = _users_conn(data_dir)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT cred_id, sign_count, created_at FROM webauthn_creds "
        "WHERE cabinet_id = ? AND username = ? AND revoked_at IS NULL",
        (cabinet_id, username),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def _bump_sign_count(data_dir, cred_id_b64, sign_count: int) -> None:
    from app.auth import _users_conn
    conn = _users_conn(data_dir)
    conn.execute(
        "UPDATE webauthn_creds SET sign_count = ? WHERE cred_id = ?", (sign_count, cred_id_b64)
    )
    conn.commit()
    conn.close()


def _client_data(data_b64: str) -> dict:
    import json
    return json.loads(_b64u_dec(data_b64).decode("utf-8"))


def _verify_common(client_data_json_b64: str, expected_challenge: str, expected_type: str) -> dict:
    cd = _client_data(client_data_json_b64)
    if cd.get("type") != expected_type:
        raise ValueError(f"type attendu {expected_type}, reçu {cd.get('type')}")
    if cd.get("challenge") != expected_challenge:
        raise ValueError("Challenge invalide")
    return cd


# --- Endpoints ---

@webauthn_bp.route("/register/options", methods=["POST"])
def register_options():
    """Options de création d'un credential WebAuthn (session requise : soi-même,
    ou admin pour un utilisateur de son cabinet)."""
    from flask import current_app
    from app.routes import _require_cabinet, _same_cabinet
    user, cabinet_id, err = _require_cabinet()
    if err:
        return err
    data = request.get_json(silent=True) or {}
    target = (data.get("username") or user).strip()
    if target != user:
        if session.get("role") not in ("administrateur", "expert-comptable"):
            return jsonify({"ok": False, "error": "Réservé à soi-même, à l'admin ou à l'expert-comptable"}), 403
        if not _same_cabinet(target, cabinet_id):
            return jsonify({"ok": False, "error": "Utilisateur d'un autre cabinet"}), 403
    challenge = _b64u(secrets.token_bytes(32))
    session["wa_challenge"] = challenge
    session["wa_type"] = "create"
    session["wa_user"] = target
    existing = _list_creds(current_app.config["DATA_DIR"], cabinet_id, target)
    return jsonify({
        "ok": True,
        "challenge": challenge,
        "rp": {"id": RP_ID, "name": RP_NAME},
        "user": {"id": _b64u(target.encode()), "name": target, "displayName": target},
        "pubKeyCredParams": [{"type": "public-key", "alg": -7}],
        "authenticatorSelection": {"userVerification": "preferred", "residentKey": "preferred"},
        "attestation": "none",
        "excludeCredentials": [{"type": "public-key", "id": c["cred_id"]} for c in existing],
        "extensions": {"hmac-secret": True, "prf": {}},
    })


@webauthn_bp.route("/register", methods=["POST"])
@rate_limited
def register():
    """Vérifie l'attestation (fmt none) et enregistre la clé publique du credential."""
    from flask import current_app
    data = request.get_json(silent=True) or {}
    challenge = session.get("wa_challenge")
    target = session.get("wa_user")
    if not challenge or session.get("wa_type") != "create" or not target:
        return jsonify({"ok": False, "error": "Challenge manquant (options d'abord)"}), 400
    try:
        _verify_common(str(data.get("clientDataJSON", "")), challenge, "webauthn.create")
        att_obj, _ = _cbor_read(_b64u_dec(str(data.get("attestationObject", ""))), 0)
        auth_data = _parse_auth_data(att_obj["authData"])
    except Exception as e:
        return jsonify({"ok": False, "error": f"Attestation invalide : {e}"}), 400
    if hashlib.sha256(RP_ID.encode()).digest() != auth_data["rp_id_hash"]:
        return jsonify({"ok": False, "error": "rpIdHash invalide"}), 400
    if not (auth_data["flags"] & 0x01):
        return jsonify({"ok": False, "error": "Flag UP non positionné"}), 400
    cred_id = auth_data["cred_id"]
    try:
        _cose_es256_pubkey(auth_data["cose"])
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    from app.auth import get_user_cabinet
    cab = get_user_cabinet(current_app.config["DATA_DIR"], target)
    _store_cred(current_app.config["DATA_DIR"], cab["id"], target,
                _b64u(cred_id), auth_data["cose_raw"], auth_data["sign_count"])
    session.pop("wa_challenge", None)
    return jsonify({"ok": True, "cred_id": _b64u(cred_id)})


@webauthn_bp.route("/login/options", methods=["GET"])
@rate_limited
def login_options():
    from flask import current_app
    username = (request.args.get("username") or "").strip()
    if not username:
        return jsonify({"ok": False, "error": "username requis"}), 400
    from app.auth import get_user_cabinet
    cab = get_user_cabinet(current_app.config["DATA_DIR"], username)
    if not cab:
        return jsonify({"ok": False, "error": "Utilisateur introuvable"}), 404
    creds = _list_creds(current_app.config["DATA_DIR"], cab["id"], username)
    if not creds:
        return jsonify({"ok": False, "error": "Aucune clé de sécurité enregistrée pour cet utilisateur"}), 404
    challenge = _b64u(secrets.token_bytes(32))
    session["wa_challenge"] = challenge
    session["wa_type"] = "get"
    session["wa_user"] = username
    return jsonify({
        "ok": True,
        "challenge": challenge,
        "rpId": RP_ID,
        "allowCredentials": [{"type": "public-key", "id": c["cred_id"]} for c in creds],
        "userVerification": "preferred",
        "extensions": {"prf": {"eval": {"first": _b64u(hashlib.sha256(b"flow-prf-v1").digest())}}},
    })


@webauthn_bp.route("/login", methods=["POST"])
@rate_limited
def login():
    """Vérifie l'assertion WebAuthn et ouvre la session (identification par clé de sécurité)."""
    from flask import current_app
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec, utils as asym_utils
    from app.auth import get_user_cabinet, get_user_profile
    data = request.get_json(silent=True) or {}
    challenge = session.get("wa_challenge")
    username = (data.get("username") or session.get("wa_user") or "").strip()
    cred_id_b64 = str(data.get("credId") or data.get("id") or "")
    if not challenge or session.get("wa_type") != "get":
        return jsonify({"ok": False, "error": "Challenge manquant (login/options d'abord)"}), 400
    if not username or not cred_id_b64:
        return jsonify({"ok": False, "error": "username et credId requis"}), 400
    cred = _get_cred(current_app.config["DATA_DIR"], cred_id_b64)
    if not cred or cred["username"] != username:
        return jsonify({"ok": False, "error": "Credential inconnu ou révoqué"}), 401
    try:
        _verify_common(str(data.get("clientDataJSON", "")), challenge, "webauthn.get")
        auth_data = _parse_auth_data(_b64u_dec(str(data.get("authenticatorData", ""))))
        signature = _b64u_dec(str(data.get("signature", "")))
    except Exception as e:
        return jsonify({"ok": False, "error": f"Assertion invalide : {e}"}), 400
    if hashlib.sha256(RP_ID.encode()).digest() != auth_data["rp_id_hash"]:
        return jsonify({"ok": False, "error": "rpIdHash invalide"}), 400
    if not (auth_data["flags"] & 0x01):
        return jsonify({"ok": False, "error": "Flag UP non positionné (touchez la clé)"}), 400
    if auth_data["sign_count"] <= cred["sign_count"] and cred["sign_count"] > 0:
        return jsonify({"ok": False, "error": "Compteur de signature non incrémenté (clonage suspect)"}), 401
    pub = _cose_es256_pubkey(_cbor_read(cred["cose_pub"], 0)[0])
    client_data_hash = hashlib.sha256(_b64u_dec(str(data.get("clientDataJSON", "")))).digest()
    signed = _b64u_dec(str(data.get("authenticatorData", ""))) + client_data_hash
    try:
        pub.verify(asym_utils.encode_dss_signature(
            int.from_bytes(signature[:32], "big"), int.from_bytes(signature[32:], "big")
        ) if len(signature) == 64 else signature, signed, ec.ECDSA(hashes.SHA256()))
    except Exception:
        # WebCrypto renvoie une signature DER ; on tente les deux formats
        try:
            pub.verify(signature, signed, ec.ECDSA(hashes.SHA256()))
        except Exception:
            return jsonify({"ok": False, "error": "Signature invalide"}), 401
    _bump_sign_count(current_app.config["DATA_DIR"], cred_id_b64, auth_data["sign_count"])
    cabinet = get_user_cabinet(current_app.config["DATA_DIR"], username)
    profile = get_user_profile(current_app.config["DATA_DIR"], username) or {}
    session.clear()
    session["user"] = username
    session["role"] = profile.get("role") or "comptable"
    session["cabinet_id"] = cabinet["id"]
    session["auth_method"] = "webauthn"
    session["wa_cred_id"] = cred_id_b64
    return jsonify({"ok": True, "user": username, "role": session["role"]})
