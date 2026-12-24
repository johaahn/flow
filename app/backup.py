"""Sauvegarde/restauration d'un cabinet — modèle certificats (phase 6, remplace
l'export par hash de mots de passe).

L'export contient UNIQUEMENT des métadonnées publiques de contrôle d'accès
(certificats publics, droits, exercices) + les blobs chiffrés (vaults par client et
par exercice, blobs utilisateurs enveloppés, accusés EDI). **Aucune clé privée, aucun
hash de mot de passe** : le serveur reste aveugle ; la restauration sur une instance
vierge recopie les blobs à l'aveugle et réenregistre les parties publiques.
"""

import json
import os

from app import pki, vault
from app.auth import _init_users_db, _users_conn

BACKUP_FORMAT = "flow-cabinet-backup-cert"
BACKUP_VERSION = 1


def _now() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _read_history_full(data_dir: str, cabinet_id: int, client_id: str, exercice=None) -> list[dict]:
    """Historique complet (avec blob chiffré) — list_history ne renvoie pas le blob."""
    hist_dir = vault._history_dir(data_dir, cabinet_id, client_id, exercice)
    out = []
    if os.path.isdir(hist_dir):
        for f in sorted(os.listdir(hist_dir)):
            if f.endswith(".json"):
                with open(os.path.join(hist_dir, f), "r", encoding="utf-8") as fh:
                    out.append(json.load(fh))
    out.sort(key=lambda r: r.get("id") or 0, reverse=True)
    return out


def _read_vault_tree(data_dir: str, cabinet_id: int, client_id: str) -> dict:
    """Blob courant + historique du client, y compris les sous-répertoires d'exercices."""
    out = {"client_id": client_id, "global": vault.get_vault(data_dir, cabinet_id, client_id), "exercices": {}}
    ex_dir = os.path.join(vault.client_vault_dir(data_dir, cabinet_id, client_id), "exercices")
    if os.path.isdir(ex_dir):
        for ex in sorted(os.listdir(ex_dir)):
            v = vault.get_vault(data_dir, cabinet_id, client_id, ex)
            hist = _read_history_full(data_dir, cabinet_id, client_id, ex)
            if v or hist:
                out["exercices"][ex] = {"current": v, "history": hist}
    out["history"] = _read_history_full(data_dir, cabinet_id, client_id)
    return out


def export_cabinet(data_dir: str, cabinet_id: int) -> dict:
    _init_users_db(data_dir)
    pki._init_pki(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = __import__("sqlite3").Row
    cab = conn.execute("SELECT id, name, created_at FROM cabinets WHERE id = ?", (cabinet_id,)).fetchone()
    users = conn.execute(
        "SELECT username, role, societe, siren, type_societe, client_id, created_at FROM users WHERE cabinet_id = ?",
        (cabinet_id,),
    ).fetchall()
    clients = conn.execute(
        "SELECT id, societe, siren, type_societe, created_at FROM clients WHERE cabinet_id = ?",
        (cabinet_id,),
    ).fetchall()
    blobs = conn.execute(
        "SELECT username, wrap_b64, version FROM user_blob WHERE cabinet_id = ?", (cabinet_id,)
    ).fetchall()
    conn.close()
    if cab is None:
        return {}

    vaults = [_read_vault_tree(data_dir, cabinet_id, c["id"]) for c in clients]

    transmissions = []
    vconn = vault._conn(data_dir)
    usernames = [u["username"] for u in users]
    if usernames:
        marks = ",".join("?" for _ in usernames)
        rows = vconn.execute(
            f"SELECT user, cerfa, id_transmission, statut, created_at FROM transmissions WHERE user IN ({marks})",
            tuple(usernames),
        ).fetchall()
        transmissions = [dict(r) for r in rows]
    vconn.close()

    return {
        "format": BACKUP_FORMAT,
        "version": BACKUP_VERSION,
        "exported_at": _now(),
        "cabinet": dict(cab),
        "users": [dict(u) for u in users],
        "clients": [dict(c) for c in clients],
        "meta": pki.export_meta(data_dir, cabinet_id),
        "user_blobs": [dict(b) for b in blobs],
        "vaults": vaults,
        "transmissions": transmissions,
    }


def _validate_payload(payload) -> tuple[bool, str]:
    if not isinstance(payload, dict) or payload.get("format") != BACKUP_FORMAT:
        return False, f"Format inconnu (attendu : {BACKUP_FORMAT})"
    if payload.get("version") != BACKUP_VERSION:
        return False, "Version de sauvegarde non supportée"
    return True, ""


def import_cabinet(data_dir: str, payload) -> tuple[bool, str, int | None]:
    """Restaure un cabinet sur une instance vierge : nouveau cabinet, utilisateurs,
    clients, métadonnées publiques (certs/rights/exercices) et blobs recopiés à l'aveugle."""
    ok, err = _validate_payload(payload)
    if not ok:
        return False, err, None
    _init_users_db(data_dir)
    pki._init_pki(data_dir)
    conn = _users_conn(data_dir)
    existing = {r[0] for r in conn.execute("SELECT username FROM users").fetchall()}
    for u in payload.get("users", []):
        if u.get("username") in existing:
            conn.close()
            return False, f"L'utilisateur {u.get('username')} existe déjà sur cette instance", None
    cur = conn.execute("INSERT INTO cabinets (name) VALUES (?)", (payload.get("cabinet", {}).get("name") or "",))
    new_cabinet_id = cur.lastrowid
    conn.commit()
    conn.close()
    ok, err = _restore_into(data_dir, new_cabinet_id, payload)
    if not ok:
        return False, err, None
    return True, "", new_cabinet_id


def cabinet_is_empty(data_dir: str, cabinet_id: int, payload=None, ignore_certs: bool = False) -> bool:
    """Un cabinet pré-créé (onboarding) est remplissable s'il n'a aucune donnée :
    ni clients, ni blobs, ni vaults ; ses certificats doivent être ceux de la
    sauvegarde (ex. clé publique de l'admin enregistrée manuellement)."""
    _init_users_db(data_dir)
    pki._init_pki(data_dir)
    conn = _users_conn(data_dir)
    n_clients = conn.execute("SELECT COUNT(*) FROM clients WHERE cabinet_id = ?", (cabinet_id,)).fetchone()[0]
    n_blobs = conn.execute("SELECT COUNT(*) FROM user_blob WHERE cabinet_id = ?", (cabinet_id,)).fetchone()[0]
    certs = conn.execute(
        "SELECT username, serial FROM certs WHERE cabinet_id = ?", (cabinet_id,)).fetchall()
    conn.close()
    cab_dir = os.path.join(data_dir, "cabinets", str(cabinet_id))
    has_vault = os.path.isdir(cab_dir) and any(os.scandir(cab_dir))
    if n_clients or n_blobs or has_vault:
        return False
    if ignore_certs:
        return True
    if payload is not None and certs:
        payload_certs = {(c.get("username", ""), str(c.get("serial", ""))) for c in (payload.get("meta") or {}).get("certs", [])}
        if any((u, s) not in payload_certs for u, s in certs):
            return False
    elif certs:
        return False
    return True


def fill_cabinet(data_dir: str, cabinet_id: int, payload) -> tuple[bool, str]:
    """Remplit un cabinet PRÉ-CRÉÉ (onboarding manuel par le super-admin) et VIERGE
    avec le contenu d'une sauvegarde. Refuse d'écraser un cabinet non vide."""
    ok, err = _validate_payload(payload)
    if not ok:
        return False, err
    if not cabinet_is_empty(data_dir, cabinet_id, payload, ignore_certs=True):
        return False, "Cabinet non vierge : restauration refusée (aucun écrasement)"
    return _restore_into(data_dir, cabinet_id, payload)


def _restore_into(data_dir: str, new_cabinet_id: int, payload) -> tuple[bool, str]:
    _init_users_db(data_dir)
    pki._init_pki(data_dir)
    conn = _users_conn(data_dir)
    for u in payload.get("users", []):
        conn.execute(
            "INSERT OR IGNORE INTO users (username, password_hash, salt, role, societe, siren, type_societe, cabinet_id, client_id, created_at) "
            "VALUES (?, '', '', ?, ?, ?, ?, ?, ?, ?)",
            (u.get("username", ""), u.get("role", "comptable"), u.get("societe", ""), u.get("siren", ""),
             u.get("type_societe", ""), new_cabinet_id, u.get("client_id"), u.get("created_at") or _now()),
        )
    for c in payload.get("clients", []):
        conn.execute(
            "INSERT INTO clients (id, cabinet_id, societe, siren, type_societe, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (c.get("id", ""), new_cabinet_id, c.get("societe", ""), c.get("siren", ""), c.get("type_societe", ""),
             c.get("created_at") or _now()),
        )
    conn.commit()
    conn.close()

    ok, err = pki.import_meta(data_dir, new_cabinet_id, payload.get("meta", {}))
    if not ok:
        return False, err, None

    for b in payload.get("user_blobs", []):
        pki.put_user_blob(data_dir, new_cabinet_id, b.get("username", ""), b.get("wrap_b64", ""))

    for v in payload.get("vaults", []):
        client_id = str(v.get("client_id", ""))
        if not client_id:
            continue
        cur = v.get("global")
        if cur and cur.get("blob"):
            vault._write_json_atomic(
                os.path.join(vault.client_vault_dir(data_dir, new_cabinet_id, client_id), "vault.json"),
                {"blob": cur["blob"], "hash": cur.get("hash", ""), "head": cur.get("head", ""),
                 "schema_version": cur.get("schema_version", 1), "updated_at": cur.get("updated_at") or _now()},
            )
        for ex, exv in (v.get("exercices") or {}).items():
            ec = exv.get("current")
            if ec and ec.get("blob"):
                vault._write_json_atomic(
                    os.path.join(vault.client_vault_dir(data_dir, new_cabinet_id, client_id, ex), "vault.json"),
                    {"blob": ec["blob"], "hash": ec.get("hash", ""), "head": ec.get("head", ""),
                     "schema_version": ec.get("schema_version", 1), "updated_at": ec.get("updated_at") or _now()},
                )
            for snap in exv.get("history") or []:
                if snap.get("id") is not None:
                    vault._write_json_atomic(
                        os.path.join(vault.client_vault_dir(data_dir, new_cabinet_id, client_id, ex),
                                     "history", f"{int(snap['id'])}.json"),
                        {"id": snap["id"], "label": snap.get("label", ""), "blob": snap.get("blob", ""),
                         "hash": snap.get("hash", ""), "created_at": snap.get("created_at", _now())},
                    )
        for snap in v.get("history") or []:
            if snap.get("id") is not None:
                vault._write_json_atomic(
                    os.path.join(vault.client_vault_dir(data_dir, new_cabinet_id, client_id),
                                 "history", f"{int(snap['id'])}.json"),
                    {"id": snap["id"], "label": snap.get("label", ""), "blob": snap.get("blob", ""),
                     "hash": snap.get("hash", ""), "created_at": snap.get("created_at", _now())},
                )

    vconn = vault._conn(data_dir)
    for t in payload.get("transmissions", []):
        if isinstance(t, dict) and t.get("user"):
            vconn.execute(
                "INSERT INTO transmissions (user, cerfa, id_transmission, statut, created_at) VALUES (?, ?, ?, ?, ?)",
                (t.get("user", ""), t.get("cerfa", ""), t.get("id_transmission", ""), t.get("statut", ""),
                 t.get("created_at") or _now()),
            )
    vconn.commit()
    vconn.close()
    return True, ""
