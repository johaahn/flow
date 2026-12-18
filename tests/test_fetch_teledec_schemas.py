"""Test hors ligne de tools/fetch_teledec_schemas.py via un serveur HTTP local."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1] / "tools"
import importlib.util

spec = importlib.util.spec_from_file_location("fetch_teledec_schemas", TOOLS / "fetch_teledec_schemas.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

INDEX = {"forms": {"2065": [2026], "3310CA3": [2026]}}
FILES = {
    "/index.json": INDEX,
    "/envelope.json": {"$schema": "http://json-schema.org/draft-07/schema#", "type": "object"},
    "/2065-2026.json": {"type": "object", "properties": {"HA_2065": {"type": "string"}}},
    "/3310CA3-2026.json": {"type": "object"},
}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = FILES.get(self.path)
        if body is None:
            self.send_response(404)
            self.end_headers()
            return
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


@pytest.fixture()
def server():
    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_port}"
    httpd.shutdown()


def test_fetch_all_schemas(server, tmp_path, monkeypatch):
    monkeypatch.setenv("TELEDEC_SCHEMAS_URL", server)
    monkeypatch.setenv("TELEDEC_SCHEMAS_DIR", str(tmp_path))
    rc = mod.main([])
    assert rc == 0
    for name in ["index.json", "envelope.json", "2065-2026.json", "3310CA3-2026.json"]:
        assert (tmp_path / name).exists()
    # second passage sans --force : rien ne retélécharge
    assert mod.main([]) == 0


def test_index_forms_parsing():
    assert mod._index_forms({"forms": {"2065": [2026, 2025]}}) == [("2065", 2025), ("2065", 2026)]
    assert mod._index_forms(["DAS2-2026.json", "envelope.json"]) == [("DAS2", 2026)]
