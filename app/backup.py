"""Sauvegarde / restauration d'un cabinet complet (réservé à l'administrateur).

- **Export** : un seul fichier JSON contenant le cabinet, ses utilisateurs
  (hash + sel de mot de passe, pour que les comptes restaurés gardent leur mot
  de passe d'origine), ses clients, les blobs chiffrés de chaque client (vault
  courant + historique) et les accusés EDI. Les données comptables restent
  chiffrées AES-GCM : le fichier est illisible sans la clé du cabinet, mais il
  contient les hashs de mots de passe — c'est un fichier sensible, à conserver
  hors du serveur.
- **Import** : sur une instance vierge, recrée le cabinet, les utilisateurs, les
  clients, recopie les blobs chiffrés tels quels (à l'aveugle) et réinsère les
  accusés EDI. La clé d'accès aux données se restaure séparément côté client
  (extraction/import de la clé AES de session).
"""

import json
import os

from app import vault
from app.auth import _init_users_db, _users_conn

BACKUP_FORMAT = "flow-cabinet-backup"
BACKUP_VERSION = 1


def _now() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def export_cabinet(data_dir: str, cabinet_id: int) -> dict:
    """Construit le payload JSON de sauvegarde du cabinet (blobs chiffrés inclus)."""
    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    conn.row_factory = __import__("sqlite3").Row
    cab = conn.execute(
        "SELECT id, name, created_at FROM cabinets WHERE id = ?", (cabinet_id,)
    ).fetchone()
    users = conn.execute(
        "SELECT username, password_hash, salt, role, societe, siren, type_societe, "
        "client_id, created_at FROM users WHERE cabinet_id = ? ORDER BY username",
        (cabinet_id,),
    ).fetchall()
    clients = conn.execute(
        "SELECT id, societe, siren, type_societe, created_at FROM clients "
        "WHERE cabinet_id = ? ORDER BY societe, id",
        (cabinet_id,),
    ).fetchall()
    conn.close()
    if cab is None:
        return {}

    vaults = []
    for c in clients:
        cur = vault.get_vault(data_dir, cabinet_id, c["id"])
        hist_dir = os.path.join(
            vault.client_vault_dir(data_dir, cabinet_id, c["id"]), "history"
        )
        history = []
        if os.path.isdir(hist_dir):
            for f in sorted(os.listdir(hist_dir)):
                if f.endswith(".json"):
                    with open(os.path.join(hist_dir, f), "r", encoding="utf-8") as fh:
                        history.append(json.load(fh))
        vaults.append({"client_id": c["id"], "current": cur, "history": history})

    usernames = [u["username"] for u in users]
    transmissions = []
    vconn = vault._conn(data_dir)
    if usernames:
        marks = ",".join("?" for _ in usernames)
        rows = vconn.execute(
            f"SELECT user, cerfa, id_transmission, statut, created_at FROM transmissions "
            f"WHERE user IN ({marks}) ORDER BY id",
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
        "vaults": vaults,
        "transmissions": transmissions,
    }


def _validate_payload(payload) -> str | None:
    if not isinstance(payload, dict):
        return "Payload JSON invalide"
    if payload.get("format") != BACKUP_FORMAT:
        return f"Format inconnu (attendu : {BACKUP_FORMAT})"
    version = payload.get("version")
    if not isinstance(version, int) or version < 1 or version > BACKUP_VERSION:
        return f"Version de sauvegarde non supportée (attendue : 1..{BACKUP_VERSION})"
    if not isinstance(payload.get("users"), list) or not isinstance(payload.get("clients"), list):
        return "Champs 'users'/'clients' manquants"
    cab = payload.get("cabinet") or {}
    if not isinstance(cab.get("name"), str):
        return "Nom du cabinet manquant"
    return None


def import_cabinet(data_dir: str, payload) -> tuple[bool, str, int | None]:
    """Restaure un cabinet depuis un payload d'export. Retourne (ok, erreur, nouveau cabinet_id).

    Crée un NOUVEAU cabinet (nouvel id) avec les utilisateurs (mêmes hash/sel),
    clients (mêmes id) et blobs chiffrés recopiés à l'aveugle. Refuse si un
    nom d'utilisateur existe déjà sur l'instance.
    """
    err = _validate_payload(payload)
    if err:
        return False, err, None

    _init_users_db(data_dir)
    conn = _users_conn(data_dir)
    existing = {
        r[0] for r in conn.execute("SELECT username FROM users").fetchall()
    }
    for u in payload["users"]:
        if u.get("username") in existing:
            conn.close()
            return False, f"L'utilisateur {u.get('username')} existe déjà sur cette instance", None

    cur = conn.execute(
        "INSERT INTO cabinets (name) VALUES (?)", (payload["cabinet"].get("name") or "",)
    )
    new_cabinet_id = cur.lastrowid
    for u in payload["users"]:
        conn.execute(
            "INSERT INTO users (username, password_hash, salt, role, societe, siren, "
            "type_societe, cabinet_id, client_id, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                u.get("username", ""), u.get("password_hash", ""), u.get("salt", ""),
                u.get("role", "comptable"), u.get("societe", ""), u.get("siren", ""),
                u.get("type_societe", ""), new_cabinet_id, u.get("client_id"),
                u.get("created_at") or _now(),
            ),
        )
    for c in payload["clients"]:
        conn.execute(
            "INSERT INTO clients (id, cabinet_id, societe, siren, type_societe, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                c.get("id", ""), new_cabinet_id, c.get("societe", ""), c.get("siren", ""),
                c.get("type_societe", ""), c.get("created_at") or _now(),
            ),
        )
    conn.commit()
    conn.close()

    for v in payload.get("vaults", []):
        client_id = str(v.get("client_id", ""))
        if not client_id:
            continue
        current = v.get("current")
        if current and isinstance(current, dict) and current.get("blob"):
            vault._write_json_atomic(
                os.path.join(vault.client_vault_dir(data_dir, new_cabinet_id, client_id), "vault.json"),
                {
                    "blob": current["blob"],
                    "hash": current.get("hash", ""),
                    "head": current.get("head", ""),
                    "schema_version": current.get("schema_version", 1),
                    "updated_at": current.get("updated_at") or _now(),
                },
            )
        for snap in v.get("history", []):
            if not isinstance(snap, dict) or not snap.get("blob") or snap.get("id") is None:
                continue
            vault._write_json_atomic(
                os.path.join(
                    vault.client_vault_dir(data_dir, new_cabinet_id, client_id),
                    "history", f"{int(snap['id'])}.json",
                ),
                snap,
            )

    vconn = vault._conn(data_dir)
    for t in payload.get("transmissions", []):
        if not isinstance(t, dict) or not t.get("user"):
            continue
        vconn.execute(
            "INSERT INTO transmissions (user, cerfa, id_transmission, statut, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (
                t.get("user", ""), t.get("cerfa", ""), t.get("id_transmission", ""),
                t.get("statut", ""), t.get("created_at") or _now(),
            ),
        )
    vconn.commit()
    vconn.close()

    return True, "", new_cabinet_id
