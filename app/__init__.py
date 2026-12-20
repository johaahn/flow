import os

from flask import Flask

from app.auth import auth_bp
from app.routes import api_bp


def create_app(data_dir: str | None = None):
    app = Flask(
        __name__,
        template_folder="templates",
        static_folder="static",
    )
    app.config["SECRET_KEY"] = os.environ.get(
        "FLASK_SECRET_KEY", "dev-secret-change-me-in-production"
    )
    app.config["DATA_DIR"] = data_dir or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"
    )
    # Version du logiciel déployé (surchargeable par env pour les tests de maj dynamique).
    app.config["APP_VERSION"] = os.environ.get("FLOW_VERSION", "1.0.0")
    os.makedirs(app.config["DATA_DIR"], exist_ok=True)

    app.register_blueprint(auth_bp)
    app.register_blueprint(api_bp)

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
        return render_template("index.html", user=session["user"])

    return app
