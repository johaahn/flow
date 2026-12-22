"""Protection CSRF par token en session (double soumission via header).

- Le token est généré à la première requête et stocké dans la session signée
  (non lisible/modifiable côté client).
- Toute requête mutante (POST/PUT/DELETE/PATCH) doit porter l'en-tête
  `X-CSRF-Token` correspondant. Les routes d'authentification (/login, /register,
  /logout) sont exemptées : elles sont protégées par le rate limiting et ne
  modifient pas de données sensibles sans session préexistante.
- En mode TESTING, la vérification est désactivée.
"""

import secrets

from flask import jsonify, request, session

EXEMPT_PATHS = ("/login", "/register", "/logout")


def ensure_csrf_token() -> str:
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_hex(32)
    return session["csrf_token"]


def csrf_protect_request():
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    if request.path in EXEMPT_PATHS:
        return None
    token = session.get("csrf_token")
    sent = request.headers.get("X-CSRF-Token", "")
    if not token or not sent or not secrets.compare_digest(sent, token):
        return jsonify({"ok": False, "error": "Jeton CSRF missing ou invalide"}), 403
    return None
