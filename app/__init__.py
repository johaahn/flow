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

    @app.route("/")
    def index():
        from flask import session, redirect, url_for, render_template

        if "user" not in session:
            return redirect(url_for("auth.login"))
        return render_template("index.html", user=session["user"])

    return app
