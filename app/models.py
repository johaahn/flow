"""EF-25 : téléchargement des poids LLM/OCR à la première exécution.

État par modèle persisté dans <DATA_DIR>/models_state.json :
  {"llm": {"status": "not_downloaded|downloading|ready|error", "percent": 0..100,
           "error": "", "total": 0, "received": 0}, ...}
Le téléchargement réel passe par un fetch binaire élémentaire (testable) ;
en production il s'appuie sur huggingface_hub quand disponible.
"""

import json
import os
import threading
import urllib.request

MODELS = {
    "llm": {
        "label": "LLM local (GGUF)",
        "repo": "TheBloke/Mistral-7B-Instruct-v0.2-GGUF",
        "files": ["mistral-7b-instruct-v0.2.Q4_K_M.gguf"],
    },
    "ocr": {
        "label": "OCR PaddleOCR (offline)",
        "repo": "PaddlePaddle/PaddleOCR",
        "files": ["inference.pdmodel", "inference.pdiparams"],
    },
}

_lock = threading.Lock()
_state = {}


def _state_path(data_dir: str) -> str:
    return os.path.join(data_dir, "models_state.json")


def _load(data_dir: str) -> dict:
    path = _state_path(data_dir)
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def _save(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)
    with open(_state_path(data_dir), "w", encoding="utf-8") as f:
        json.dump(_state, f, ensure_ascii=False, indent=2)


def get_models_status(data_dir: str) -> list[dict]:
    with _lock:
        _state.clear()
        _state.update(_load(data_dir))
        out = []
        for name, spec in MODELS.items():
            st = _state.get(name, {})
            out.append({
                "name": name,
                "label": spec["label"],
                "repo": spec["repo"],
                "status": st.get("status", "not_downloaded"),
                "percent": st.get("percent", 0),
                "error": st.get("error", ""),
            })
        return out


def _set(data_dir: str, name: str, **fields) -> None:
    with _lock:
        _state.setdefault(name, {}).update(fields)
        _save(data_dir)


def _fetch_file(url: str, dest: str, on_progress) -> int:
    """Télécharge un fichier binaire avec callback d'avancement. Retourne la taille totale."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "flow-local/1.0"})
    total = 0
    received = 0
    with urllib.request.urlopen(req) as resp, open(dest, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            out.write(chunk)
            received += len(chunk)
            if on_progress:
                on_progress(received, total)
    return total


def download_model(data_dir: str, name: str) -> dict:
    """Lance le téléchargement d'un modèle (bloquant). Appelé dans un thread par la route."""
    if name not in MODELS:
        return {"ok": False, "error": f"modèle inconnu : {name}"}
    spec = MODELS[name]
    dest_dir = os.path.join(data_dir, "models", name)
    total_all = 0
    received_all = 0

    def progress(received, total):
        nonlocal received_all, total_all
        # agrège la progression sur l'ensemble des fichiers du modèle
        pass

    _set(data_dir, name, status="downloading", percent=0, error="")
    try:
        sizes = {}
        for fname in spec["files"]:
            url = f"https://huggingface.co/{spec['repo']}/resolve/main/{fname}"
            dest = os.path.join(dest_dir, fname)

            def on_prog(received, total, _fname=fname):
                sizes[_fname] = (received, total)
                rec = sum(r for r, _ in sizes.values())
                tot = sum(t for _, t in sizes.values()) or 1
                pct = min(100, int(rec * 100 / tot))
                _set(data_dir, name, percent=pct, received=rec, total=tot)

            _fetch_file(url, dest, on_prog)
        _set(data_dir, name, status="ready", percent=100, error="")
        return {"ok": True, "status": "ready", "percent": 100}
    except Exception as exc:  # noqa: BLE001 — état erreur remonté au client
        _set(data_dir, name, status="error", error=str(exc))
        return {"ok": False, "error": str(exc)}


def ensure_hf_model(repo_id: str, models_dir: str) -> str:
    """Télécharge automatiquement un modèle HuggingFace (snapshot complet) s'il
    n'est pas déjà présent localement. Retourne le chemin local du modèle.

    Le cache est <models_dir>/<repo avec '__' pour '/'> ; la présence de
    config.json valide le téléchargement. huggingface_hub en import paresseux.
    """
    name = repo_id.replace("/", "__")
    dest = os.path.join(models_dir, name)
    if os.path.isfile(os.path.join(dest, "config.json")):
        return dest
    try:
        from huggingface_hub import snapshot_download
    except ImportError as exc:
        raise RuntimeError(
            f"Téléchargement auto du modèle {repo_id} : pip install huggingface_hub"
        ) from exc
    _set(models_dir, name, status="downloading", percent=0, error="", repo=repo_id)
    try:
        path = snapshot_download(repo_id=repo_id, local_dir=dest)
    except Exception as exc:
        _set(models_dir, name, status="error", error=str(exc))
        raise RuntimeError(f"Téléchargement de {repo_id} échoué : {exc}") from exc
    _set(models_dir, name, status="ready", percent=100, error="")
    return path


def start_download(data_dir: str, name: str) -> dict:
    """Lance le téléchargement en arrière-plan ; ignore si déjà en cours/ready."""
    if name not in MODELS:
        return {"ok": False, "error": f"modèle inconnu : {name}"}
    with _lock:
        _state.clear()
        _state.update(_load(data_dir))
        cur = _state.get(name, {})
        if cur.get("status") in ("downloading", "ready"):
            return {"ok": True, "ignored": True, "status": cur.get("status")}
    thread = threading.Thread(target=download_model, args=(data_dir, name), daemon=True)
    thread.start()
    return {"ok": True, "ignored": False, "status": "downloading"}
