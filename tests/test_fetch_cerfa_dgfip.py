"""Test hors ligne de tools/fetch_cerfa_dgfip.py via un serveur HTTP local."""
import importlib.util
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1] / "tools"
spec = importlib.util.spec_from_file_location("fetch_cerfa_dgfip", TOOLS / "fetch_cerfa_dgfip.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

PDF = b"%PDF-1.6 fake fixture"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/sitemap.xml":
            body = (f"<urlset><url><loc>http://127.0.0.1:{self.server.server_port}"
                    f"/formulaire/2065-sd/impot-sur-les-societes</loc></url></urlset>").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/xml")
        elif self.path == "/formulaire/2065-sd/impot-sur-les-societes":
            body = b'<a href="/sites/default/files/formulaires/2065-sd/2026/2065-sd_9999.pdf">x</a>'
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
        elif self.path.endswith(".pdf"):
            body = PDF
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture()
def server(monkeypatch, tmp_path):
    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    monkeypatch.setattr(mod, "BASE", f"http://127.0.0.1:{httpd.server_port}")
    monkeypatch.setattr(mod, "DEFAULT_DIR", str(tmp_path))
    yield
    httpd.shutdown()


def test_fetch_cerfa_2065(server):
    rc = mod.main(["2026", "2065"])
    assert rc == 0
    files = list((Path(mod.DEFAULT_DIR) / "2026").glob("*.pdf"))
    assert len(files) == 1
    assert files[0].read_bytes() == PDF


def test_notice_fixture_matches_official_2065():
    """La fixture notice 2065-2026 reprend le contenu du PDF officiel DGFiP."""
    notice = (Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "teledec" / "notices" / "2065-2026.md").read_text(encoding="utf-8")
    assert "11084*28" in notice
    assert "2065 bis-SD" in notice
    assert "CES" in notice and "20,6" in notice
