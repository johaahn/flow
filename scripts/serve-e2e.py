"""Lance l'app Flask sur 127.0.0.1:5001 avec un data dir temporaire (tests E2E)."""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from app.auth import register_user

app = create_app(tempfile.mkdtemp(prefix="flow-e2e-"))
# Serveur dédié aux tests e2e : CSRF et rate limiting désactivés (les specs
# Playwright ne portent pas le jeton CSRF) — le CSRF est couvert par les tests
# backend pytest.
app.config["TESTING"] = True

# Compte administrateur dédié pour les tests e2e (création de clients, rôles).
register_user(app.config["DATA_DIR"], "admin@example.com", "admin-password-1", role="administrateur")

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, threaded=True)
