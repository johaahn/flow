"""V-ARC-4 : chiffrement AES-GCM des commits (blocs de synchro) côté serveur.

- La clé AES est définie dans les réglages d'administration du serveur, **associée à l'URL**
  du serveur (server_settings.json dans DATA_DIR) ; elle n'est jamais transmise aux clients.
- Les hash SHA-1 chaînés restent en clair : ils sont calculés sur les données en clair avant
  chiffrement, donc vérifiables sans la clé.
"""

import base64
import json
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

SETTINGS_FILE = "server_settings.json"


def new_key() -> str:
    """Génère une clé AES-256 (base64)."""
    return base64.b64encode(os.urandom(32)).decode("ascii")


def encrypt_b64(key_b64: str, plaintext: str) -> str:
    """AES-GCM : renvoie base64(nonce | ciphertext+tag)."""
    key = base64.b64decode(key_b64)
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), None)
    return base64.b64encode(nonce + ct).decode("ascii")


def decrypt_b64(key_b64: str, token_b64: str) -> str:
    raw = base64.b64decode(token_b64)
    nonce, ct = raw[:12], raw[12:]
    return AESGCM(base64.b64decode(key_b64)).decrypt(nonce, ct, None).decode("utf-8")


def _settings_path(data_dir: str) -> str:
    return os.path.join(data_dir, SETTINGS_FILE)


def load_settings(data_dir: str) -> dict:
    path = _settings_path(data_dir)
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_settings(data_dir: str, settings: dict) -> None:
    os.makedirs(data_dir, exist_ok=True)
    with open(_settings_path(data_dir), "w", encoding="utf-8") as f:
        json.dump(settings, f, ensure_ascii=False, indent=2)


def set_encryption_key(data_dir: str, url: str, key_b64: str) -> None:
    """Enregistre la clé AES associée à l'URL du serveur (admin uniquement, côté route)."""
    settings = load_settings(data_dir)
    settings["encryption"] = {"url": url, "key": key_b64}
    save_settings(data_dir, settings)


def get_encryption(data_dir: str) -> dict:
    """Renvoie {url, key_set} — jamais la clé elle-même."""
    enc = load_settings(data_dir).get("encryption", {})
    return {"url": enc.get("url", ""), "key_set": bool(enc.get("key"))}


def get_encryption_key(data_dir: str) -> str | None:
    return load_settings(data_dir).get("encryption", {}).get("key")
