#!/usr/bin/env python3
"""Briefhands local dev server: static app plus live proxy, one origin.

Local only, binds 127.0.0.1. Serves the app folder and forwards
POST /api/translations and GET /api/translations/{id} to the Sign-Speak
v1 API using the registered custom.sign-speak credential through the
Muse surrogate helper. The real key never reaches the browser, this
file, or any log. Request bodies are never logged.

Production deploy uses proxy/server.mjs with the key in the host
environment instead. Do not deploy this file.
"""
import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

APP_DIR = Path(__file__).resolve().parent.parent
BASE = "https://api.sign-speak.com/v1"
MAX_BODY = 12 * 1024 * 1024
ALLOWED_MODELS = {"iris.5.glimpse", "iris.5.glance", "iris.5.view", "iris.5.gaze"}
ALLOWED_MIME = {"video/mp4", "video/webm", "video/quicktime"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


def forward(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        BASE + path,
        data=data,
        headers={"Content-Type": "application/json"},
        method=method,
    )
    add_surrogate_to_request(req, "custom.sign-speak", allowed_hosts=["api.sign-speak.com"])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=180) as resp:
            return resp.status, read_json_response(resp)
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")[:4000]
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": "upstream_error", "detail": raw[:200]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Method and path only. Never bodies, never headers.
        sys.stderr.write("%s %s\n" % (self.command, self.path.split("?")[0]))

    def send_json(self, status, obj):
        raw = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/healthz":
            return self.send_json(200, {"ok": True, "enabled": True, "keyConfigured": True, "localDev": True})
        m = re.match(r"^/api/translations/([A-Za-z0-9_-]{1,128})$", self.path)
        if m:
            try:
                status, body = forward("GET", f"/sign/translations/{m.group(1)}")
            except Exception as e:
                return self.send_json(502, {"error": "upstream_unreachable", "detail": type(e).__name__})
            return self.send_json(status, body)
        return self.serve_static()

    def do_POST(self):
        if self.path != "/api/translations":
            return self.send_json(404, {"error": "not_found"})
        length = int(self.headers.get("content-length") or 0)
        if length > MAX_BODY:
            return self.send_json(413, {"error": "payload_too_large"})
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw)
        except Exception:
            return self.send_json(400, {"error": "invalid_json"})
        model = body.get("model") or "iris.5.view"
        data = (body.get("input") or {}).get("data")
        mime = (body.get("input") or {}).get("mime_type") or "video/mp4"
        # MediaRecorder webm carries codec params, strip them.
        mime = mime.split(";")[0].strip()
        if model not in ALLOWED_MODELS:
            return self.send_json(400, {"error": "model_not_allowed"})
        if mime not in ALLOWED_MIME:
            return self.send_json(400, {"error": "mime_type_not_allowed"})
        if not isinstance(data, str) or len(data) < 100:
            return self.send_json(400, {"error": "invalid_video_data"})
        try:
            status, resp = forward("POST", "/sign/translations",
                                   {"model": model, "input": {"data": data, "mime_type": mime}})
        except Exception as e:
            return self.send_json(502, {"error": "upstream_unreachable", "detail": type(e).__name__})
        return self.send_json(status, resp)

    def serve_static(self):
        rel = self.path.split("?")[0].lstrip("/") or "index.html"
        target = (APP_DIR / rel).resolve()
        if APP_DIR not in target.parents and target != APP_DIR:
            return self.send_json(404, {"error": "not_found"})
        if not target.is_file():
            return self.send_json(404, {"error": "not_found"})
        raw = target.read_bytes()
        self.send_response(200)
        self.send_header("content-type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
        self.send_header("content-length", str(len(raw)))
        self.send_header("cache-control", "no-store")
        self.end_headers()
        self.wfile.write(raw)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8787"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"briefhands local dev on http://127.0.0.1:{port} (app + live proxy)", flush=True)
    server.serve_forever()
