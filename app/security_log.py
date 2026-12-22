"""Journal de sécurité (métadonnées uniquement, jamais de données comptables).

Chaque événement est une ligne JSON dans data/security.log :
{ts, user, cabinet_id, action, detail}. Consultable par le super-admin,
filtrable par cabinet — les vaults restent chiffrés, ce log ne contient que
des métadonnées d'administration.
"""

import json
import os
import threading
from datetime import datetime, timezone

_lock = threading.Lock()


def log_event(data_dir: str, action: str, user: str = "", cabinet_id: int | None = None, detail: str = "") -> None:
    path = os.path.join(data_dir, "security.log")
    entry = {
        "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "action": action,
        "user": user,
        "cabinet_id": cabinet_id,
        "detail": detail,
    }
    try:
        with _lock:
            os.makedirs(data_dir, exist_ok=True)
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass


def read_events(data_dir: str, cabinet_id: int | None = None, limit: int = 200) -> list[dict]:
    path = os.path.join(data_dir, "security.log")
    if not os.path.exists(path):
        return []
    out = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if cabinet_id is not None and entry.get("cabinet_id") != cabinet_id:
                continue
            out.append(entry)
    return out[-limit:]
