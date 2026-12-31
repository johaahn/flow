import os
from datetime import timedelta

from flask import Flask, jsonify, request, session

from app.auth import auth_bp, ensure_superadmin_from_env
from app.routes import api_bp
from app.superadmin import superadmin_bp
from app.webauthn import webauthn_bp
from app.csrf import ensure_csrf_token, csrf_protect_request


def _is_production() -> bool:
    return os.environ.get("FLOW_PRODUCTION") == "1" or os.environ.get("FLASK_ENV") == "production"


def create_app(data_dir: str | None = None):
    app = Flask(
        __name__,
        template_folder="templates",
        static_folder="static",
    )
    secret_key = os.environ.get("FLASK_SECRET_KEY")
    if not secret_key:
        if _is_production():
            raise RuntimeError(
                "FLASK_SECRET_KEY est obligatoire en production "
                "(définir la variable d'environnement FLASK_SECRET_KEY)"
            )
        secret_key = "dev-secret-change-me-in-production"
        import warnings
        warnings.warn(
            "FLASK_SECRET_KEY non définie : utilisation d'une clé de développement. "
            "Ne pas utiliser en production.",
            stacklevel=2,
        )
    app.config["SECRET_KEY"] = secret_key
    app.config["DATA_DIR"] = data_dir or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"
    )
    # Version du logiciel déployé (surchargeable par env pour les tests de maj dynamique).
    app.config["APP_VERSION"] = os.environ.get("FLOW_VERSION", "1.0.0")
    os.makedirs(app.config["DATA_DIR"], exist_ok=True)

    # Cookies de session renforcés : HttpOnly + SameSite=Lax (anti-CSRF navigateur),
    # Secure uniquement en production (HTTPS). Session permanente limitée à 8 h.
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = _is_production()
    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(hours=8)

    app.register_blueprint(auth_bp)
    app.register_blueprint(api_bp)
    app.register_blueprint(superadmin_bp)
    app.register_blueprint(webauthn_bp)

    # Compte super-admin créé à l'installation (env FLOW_SUPERADMIN_*).
    ensure_superadmin_from_env(app.config["DATA_DIR"])

    @app.before_request
    def _csrf_guard():
        if app.config.get("TESTING"):
            return None
        ensure_csrf_token()
        return csrf_protect_request()

    @app.after_request
    def _security_headers(resp):
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        if _is_production():
            resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return resp

    # Sécurité cross-domain OPTIONNELLE (désactivée par défaut) : activer avec
    # FLOW_CSP=1 pour poser un CSP connect-src restrictif. Les origines de base
    # (API de cours BCE/Frankfurter, SuperPDP, Teledec) y figurent ; les origines
    # supplémentaires se rajoutent via FLOW_CONNECT_SRC (liste séparée par des espaces).
    if os.environ.get("FLOW_CSP"):
        @app.after_request
        def _csp_connect_src(resp):
            extra = os.environ.get("FLOW_CONNECT_SRC", "").split()
            origins = " ".join(
                ["'self'", "https://api.frankfurter.app", "https://data-api.ecb.europa.eu",
                 "https://api.superpdp.tech", "https://auth.partners.teledec.fr", *extra]
            )
            resp.headers["Content-Security-Policy"] = f"connect-src {origins}"
            return resp

    @app.route("/")
    def index():
        from flask import session, redirect, url_for, render_template

        if "user" not in session:
            return redirect(url_for("auth.login"))
        if session.get("role") == "super-admin":
            return redirect("/superadmin")
        return render_template("index.html", user=session["user"], testing=app.config.get("TESTING", False))

    @app.route("/superadmin")
    def superadmin_page():
        from flask import session, redirect, url_for, render_template

        if session.get("role") != "super-admin":
            if "user" not in session:
                return redirect(url_for("auth.login"))
            return redirect("/")
        return render_template("superadmin.html", user=session["user"])

    return app
