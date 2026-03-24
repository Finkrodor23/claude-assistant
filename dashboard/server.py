"""
Cockpit dashboard server.
Serves static files from this directory and accepts POST /input for the inbox.

Usage:
  cd dashboard
  python server.py
  # or from project root:
  python dashboard/server.py

Dashboard at: http://localhost:8080
"""

import json
import os
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, HTTPServer
from pathlib import Path

PORT = 8080
DATA_DIR = Path(__file__).parent / "data"


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/status":
            self._respond(200, {"ok": True})
        else:
            super().do_GET()

    def do_POST(self):
        if self.path == "/input":
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            try:
                item = json.loads(body)
                item["timestamp"] = datetime.now(timezone.utc).isoformat()
                DATA_DIR.mkdir(exist_ok=True)
                with open(DATA_DIR / "inbox.jsonl", "a", encoding="utf-8") as f:
                    f.write(json.dumps(item) + "\n")
                self._respond(200, {"ok": True, "queued": item.get("prompt", "")[:60]})
            except Exception as e:
                self._respond(400, {"error": str(e)})
        elif self.path == "/respond":
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            try:
                payload = json.loads(body)
                payload["timestamp"] = datetime.now(timezone.utc).isoformat()
                DATA_DIR.mkdir(exist_ok=True)
                with open(DATA_DIR / "response.json", "w", encoding="utf-8") as f:
                    json.dump(payload, f)
                self._respond(200, {"ok": True})
            except Exception as e:
                self._respond(400, {"error": str(e)})
        else:
            self._respond(404, {"error": "not found"})

    def do_OPTIONS(self):
        self.send_response(200)
        self._cors()
        self.end_headers()

    def _respond(self, code, body):
        payload = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self._cors()
        self.end_headers()
        self.wfile.write(payload)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def log_message(self, fmt, *args):
        pass  # suppress request logs


if __name__ == "__main__":
    os.chdir(Path(__file__).parent)
    server = HTTPServer(("", PORT), Handler)
    print(f"Cockpit running at http://localhost:{PORT}")
    server.serve_forever()
