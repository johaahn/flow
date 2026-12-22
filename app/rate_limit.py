"""Rate limiting léger en mémoire pour les routes sensibles (login, register).

Stockage en mémoire par IP : suffisant pour une protection de base contre la
force brute. Pour du multi-process, remplacer par Redis/Memcached.
"""

import time
from functools import wraps

from flask import jsonify, request

# Fenêtre et plafond : 10 tentatives par 5 minutes par IP sur les routes protégées.
WINDOW_SECONDS = 300
MAX_ATTEMPTS = 10

_attempts: dict[str, list[float]] = {}


def _client_key() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.remote_addr or "unknown"


def rate_limited(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        from flask import current_app
        if current_app.config.get("TESTING"):
            return view(*args, **kwargs)
        now = time.monotonic()
        key = _client_key()
        bucket = [t for t in _attempts.get(key, []) if now - t < WINDOW_SECONDS]
        if len(bucket) >= MAX_ATTEMPTS:
            retry_after = int(WINDOW_SECONDS - (now - bucket[0])) + 1
            return jsonify({
                "ok": False,
                "error": "Trop de tentatives, réessayez plus tard",
                "retry_after": retry_after,
            }), 429, {"Retry-After": str(retry_after)}
        bucket.append(now)
        _attempts[key] = bucket
        return view(*args, **kwargs)
    return wrapper
