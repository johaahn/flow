"""Lance l'app Flask sur 127.0.0.1:5001 avec un data dir temporaire (tests E2E)."""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import sqlite3

from app import create_app, auth

data_dir = tempfile.mkdtemp(prefix="flow-e2e-")
app = create_app(data_dir)

# Seed e2e : un admin + un cabinet + un client avec des tokens FIXES (harnais de test
# uniquement ; en production, la création passe par la CLI tools/admin.py).
auth._init_users_db(data_dir)
_ok, _err, CAB_ID, _tok = auth.create_cabinet(data_dir, "Cabinet E2E")
auth.register_user(data_dir, "admin@e2e.co", "admin-e2e-pwd-123", role="administrateur", cabinet_id=CAB_ID)
_ok, _err, CL_ID, _tok = auth.create_client(data_dir, CAB_ID, societe="Client E2E", siren="123456789")
_conn = sqlite3.connect(auth._users_db_path(data_dir))
_conn.execute("UPDATE users SET token = 'tok-user-admin-e2e' WHERE username = 'admin@e2e.co'")
_conn.execute("UPDATE cabinets SET token = 'tok-cab-e2e' WHERE id = ?", (CAB_ID,))
_conn.execute("UPDATE clients SET token = 'tok-cl-e2e' WHERE id = ?", (CL_ID,))
_conn.commit()
_conn.close()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5001, threaded=True)
