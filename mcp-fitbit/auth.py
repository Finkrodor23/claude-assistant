import base64
import hashlib
import json
import os
import secrets
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

import requests

CLIENT_ID = os.environ.get("FITBIT_CLIENT_ID")
CLIENT_SECRET = os.environ.get("FITBIT_CLIENT_SECRET")
REDIRECT_URI = os.environ.get("FITBIT_REDIRECT_URI", "http://localhost:8765/callback")

if not CLIENT_ID or not CLIENT_SECRET:
    raise RuntimeError(
        "FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET must be set as environment variables. "
        "See mcp-fitbit/.env.example for setup instructions."
    )
SCOPES = "sleep activity heartrate weight"
AUTH_URL = "https://www.fitbit.com/oauth2/authorize"
TOKEN_URL = "https://api.fitbit.com/oauth2/token"
TOKEN_FILE = os.environ.get("FITBIT_TOKEN_FILE", os.path.join(os.path.dirname(__file__), "token.json"))


class _CallbackHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        params = urllib.parse.parse_qs(parsed.query)
        if "code" in params:
            self.server.auth_code = params["code"][0]
            body = b"<html><body><h1>Authenticated!</h1><p>You can close this window.</p></body></html>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.server.auth_code = None
            self.send_response(400)
            self.end_headers()

    def log_message(self, format, *args):
        pass  # suppress access logs


def _save_token(token: dict) -> None:
    token["expires_at"] = time.time() + token.get("expires_in", 3600)
    with open(TOKEN_FILE, "w") as f:
        json.dump(token, f, indent=2)


def _load_token() -> dict | None:
    if not os.path.exists(TOKEN_FILE):
        return None
    with open(TOKEN_FILE) as f:
        return json.load(f)


def _is_expired(token: dict) -> bool:
    # Refresh 60 s before actual expiry
    return time.time() >= token.get("expires_at", 0) - 60


def _basic_auth() -> str:
    return base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()


def _refresh(token: dict) -> dict:
    resp = requests.post(
        TOKEN_URL,
        headers={
            "Authorization": f"Basic {_basic_auth()}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data={
            "grant_type": "refresh_token",
            "refresh_token": token["refresh_token"],
        },
        timeout=10,
    )
    resp.raise_for_status()
    new_token = resp.json()
    _save_token(new_token)
    return new_token


def _run_oauth_flow() -> dict:
    """Open browser, wait for callback, exchange code for token."""
    # PKCE
    code_verifier = secrets.token_urlsafe(96)
    code_challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest())
        .rstrip(b"=")
        .decode()
    )

    params = {
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": REDIRECT_URI,
        "scope": SCOPES,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    auth_url = f"{AUTH_URL}?{urllib.parse.urlencode(params)}"

    print(f"\nOpening Fitbit login in your browser...\n{auth_url}\n", flush=True)
    webbrowser.open(auth_url)

    server = HTTPServer(("localhost", 8765), _CallbackHandler)
    server.auth_code = None
    server.handle_request()  # blocks until one request comes in

    if not server.auth_code:
        raise RuntimeError("OAuth callback received no code.")

    resp = requests.post(
        TOKEN_URL,
        headers={
            "Authorization": f"Basic {_basic_auth()}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data={
            "grant_type": "authorization_code",
            "code": server.auth_code,
            "redirect_uri": REDIRECT_URI,
            "code_verifier": code_verifier,
        },
        timeout=10,
    )
    resp.raise_for_status()
    token = resp.json()
    _save_token(token)
    print("Fitbit authenticated and token saved.\n", flush=True)
    return token


def get_valid_token() -> dict:
    """Return a non-expired token, refreshing or re-authenticating as needed."""
    token = _load_token()
    if token is None:
        return _run_oauth_flow()
    if _is_expired(token):
        try:
            return _refresh(token)
        except Exception:
            return _run_oauth_flow()
    return token


def auth_headers() -> dict:
    return {"Authorization": f"Bearer {get_valid_token()['access_token']}"}
