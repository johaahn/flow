"""Coffre-fort aveugle (zéro connaissance) : le serveur stocke uniquement des
blobs chiffrés AES-GCM côté client. Il ne possède jamais la clé et ne peut ni
lire ni modifier le contenu des données comptables.

- **un fichier par client et par cabinet** (EF-48 V-CAB-7) :
  `data/cabinets/<cabinet_id>/clients/<client_id>/vault.json` pour le blob
  chiffré courant (+ hash SHA-256 en clair pour l'intégrité et la détection
  de conflits), et `.../history/<id>.json` pour les snapshots chiffrés avant
  chaque remplacement, restaurables à l'aveugle (le serveur recopie un blob sans
  le déchiffrer) ;
- table `transmissions` (vault.db) : accusés EDI Teledec (métadonnées
  administratives, jamais le contenu des liasses).
"""

import hashlib
import json
import os
import re
import sqlite3
import uuid

VAULT_SCHEMA = """
CREATE TABLE IF NOT EXISTS transmissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    cerfa TEXT NOT NULL,
    id_transmission TEXT NOT NULL,
    statut TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def vault_db_path(data_dir: str) -> str:
    return os.path.join(data_dir, "vault.db")


def _conn(data_dir: str) -> sqlite3.Connection:
    os.makedirs(data_dir, exist_ok=True)
    from .db_manager import connect
    path = vault_db_path(data_dir)
    fresh = not os.path.exists(path)
    conn = connect(path)
    if fresh:
        # schéma uniquement à la création : exécuter executescript à chaque lecture
        # posait des verrous sqlite en concurrence avec les écritures (SSE + sync)
        conn.executescript(VAULT_SCHEMA)
    conn.row_factory = sqlite3.Row
    return conn


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _safe(name) -> str:
    """Nom de répertoire sûr : le paramètre client ne doit jamais sortir du
    répertoire du cabinet (pas de traversée de chemin)."""
    return re.sub(r"[^A-Za-z0-9_.-]", "_", str(name))


def client_vault_dir(data_dir: str, cabinet_id, client_id: str, exercice=None) -> str:
    """EF-48 : la base (chiffrée) d'un client d'un cabinet = son propre répertoire.
    Phase 1 (clés par exercice) : un sous-répertoire `exercices/<exercice>` par exercice."""
    base = os.path.join(
        data_dir, "cabinets", _safe(cabinet_id), "clients", _safe(client_id)
    )
    if exercice is None or str(exercice) == "":
        return base
    return os.path.join(base, "exercices", _safe(exercice))


def _vault_file(data_dir, cabinet_id, client_id, exercice=None) -> str:
    return os.path.join(client_vault_dir(data_dir, cabinet_id, client_id, exercice), "vault.json")


def _history_dir(data_dir, cabinet_id, client_id, exercice=None) -> str:
    return os.path.join(client_vault_dir(data_dir, cabinet_id, client_id, exercice), "history")


def _now() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _write_json_atomic(path: str, obj: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # nom temporaire unique par écriture : deux sync concurrentes (SSE + POST)
    # ne doivent pas partager le même .tmp
    tmp = f"{path}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f)
    os.replace(tmp, path)


def get_vault(data_dir: str, cabinet_id, client_id: str, exercice=None) -> dict | None:
    """Blob chiffré courant du client (ou de l'exercice demandé), ou None si jamais synchronisé."""
    path = _vault_file(data_dir, cabinet_id, client_id, exercice)
    if not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _archive(data_dir: str, cabinet_id, client_id: str, cur: dict, label: str, exercice=None) -> None:
    """Archive le blob courant (chiffré) dans history/<id>.json."""
    hist_dir = _history_dir(data_dir, cabinet_id, client_id, exercice)
    existing = []
    if os.path.isdir(hist_dir):
        existing = [int(f[:-5]) for f in os.listdir(hist_dir) if f.endswith(".json") and f[:-5].isdigit()]
    next_id = (max(existing) + 1) if existing else 1
    _write_json_atomic(
        os.path.join(hist_dir, f"{next_id}.json"),
        {"id": next_id, "label": label, "blob": cur["blob"],
         "hash": cur["hash"], "created_at": cur.get("updated_at") or _now()},
    )


def put_vault(
    data_dir: str, cabinet_id, client_id: str, blob: str, head: str = "", label: str = "",
    schema_version: int = 1, expected_hash: str | None = None, exercice=None,
) -> dict:
    """Remplace le blob chiffré du client (un fichier dédié par client).

    Si `expected_hash` est fourni et ne correspond pas au hash courant, renvoie
    un conflit (409) : le client devra tirer le blob distant et fusionner.
    L'ancien blob est archivé chiffré dans history/ avant remplacement.
    """
    cur = get_vault(data_dir, cabinet_id, client_id, exercice)
    if expected_hash and cur and cur["hash"] != expected_hash:
        return {"ok": False, "conflict": True, "current_hash": cur["hash"]}
    new_hash = sha256_hex(blob)
    if cur:
        _archive(data_dir, cabinet_id, client_id, cur, label or "auto", exercice)
    _write_json_atomic(
        _vault_file(data_dir, cabinet_id, client_id, exercice),
        {"blob": blob, "hash": new_hash, "head": head,
         "schema_version": schema_version, "updated_at": _now()},
    )
    return {"ok": True, "hash": new_hash, "head": head}


def list_history(data_dir: str, cabinet_id, client_id: str, exercice=None) -> list[dict]:
    hist_dir = _history_dir(data_dir, cabinet_id, client_id, exercice)
    out = []
    if os.path.isdir(hist_dir):
        for f in os.listdir(hist_dir):
            if not f.endswith(".json"):
                continue
            with open(os.path.join(hist_dir, f), "r", encoding="utf-8") as fh:
                snap = json.load(fh)
            out.append({"id": snap.get("id"), "label": snap.get("label", ""),
                        "hash": snap.get("hash", ""), "created_at": snap.get("created_at", "")})
    out.sort(key=lambda r: r["id"] or 0, reverse=True)
    return out


def restore_history(data_dir: str, cabinet_id, client_id: str, history_id: int, exercice=None) -> dict | None:
    """Restaure un snapshot chiffré à l'aveugle : le blob archivé devient le blob
    courant (l'actuel est archivé à son tour). Retourne le nouveau hash ou None."""
    snap_path = os.path.join(_history_dir(data_dir, cabinet_id, client_id, exercice), f"{int(history_id)}.json")
    if not os.path.exists(snap_path):
        return None
    with open(snap_path, "r", encoding="utf-8") as f:
        snap = json.load(f)
    cur = get_vault(data_dir, cabinet_id, client_id, exercice)
    if cur:
        _archive(data_dir, cabinet_id, client_id, cur, "avant restauration", exercice)
    _write_json_atomic(
        _vault_file(data_dir, cabinet_id, client_id, exercice),
        {"blob": snap["blob"], "hash": snap["hash"], "head": cur.get("head", "") if cur else "",
         "schema_version": cur.get("schema_version", 1) if cur else 1, "updated_at": _now()},
    )
    return {"ok": True, "hash": snap["hash"]}


def add_transmission(data_dir: str, user: str, cerfa: str, id_transmission: str, statut: str) -> None:
    conn = _conn(data_dir)
    conn.execute(
        "INSERT INTO transmissions (user, cerfa, id_transmission, statut) VALUES (?, ?, ?, ?)",
        (user, cerfa, id_transmission, statut),
    )
    conn.commit()
    conn.close()


def list_transmissions(data_dir: str, user: str) -> list[dict]:
    conn = _conn(data_dir)
    rows = conn.execute(
        "SELECT id, cerfa, id_transmission, statut, created_at FROM transmissions "
        "WHERE user = ? ORDER BY id DESC",
        (user,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
