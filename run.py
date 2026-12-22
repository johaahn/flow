import os

from app import create_app

app = create_app()

if __name__ == "__main__":
    debug = os.environ.get("FLASK_DEBUG", "").lower() in ("1", "true", "yes")
    host = os.environ.get("FLOW_HOST", "127.0.0.1")
    port = int(os.environ.get("FLOW_PORT", "5000"))
    app.run(host=host, port=port, debug=debug)
