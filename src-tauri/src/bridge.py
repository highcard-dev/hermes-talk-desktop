"""Remote SSH stdio adapter. Only Talk requests cross this pipe."""
import collections
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import urllib.request
import urllib.error


def emit(value):
    print(json.dumps(value, separators=(",", ":")), flush=True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def main():
    os.umask(0o077)
    exe = shutil.which("hermes") or str(Path.home() / ".local/bin/hermes")
    folder = Path.home() / ".hermes/desktop-ssh" / secrets.token_hex(16)
    nonce = secrets.token_hex(8)
    path = folder / (nonce + ".token")
    token = secrets.token_hex(32)
    folder.mkdir(mode=0o700, parents=True)
    child = None
    try:
        path.write_text(token)
        child = subprocess.Popen(
            [exe, "serve", "--isolated", "--host", "127.0.0.1", "--port", "0",
             "--ssh-session-token-file", str(path), "--ssh-owner-nonce", nonce],
            env=dict(os.environ, HERMES_DESKTOP="1", HERMES_DESKTOP_DEV_SERVER=""),
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, errors="replace")
        signal.alarm(150)
        for line in child.stdout:
            match = re.search(r"HERMES_(?:BACKEND|DASHBOARD)_READY port=(\d+)", line)
            if match:
                break
        else:
            raise RuntimeError("Hermes failed to start")
        signal.alarm(0)
        # Drain server output without retaining log lines or blocking the child.
        threading.Thread(target=collections.deque, args=(child.stdout, 0), daemon=True).start()
        base = "http://127.0.0.1:" + match[1] + "/api/plugins/hermes-talk/"
        http = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        for raw in sys.stdin:
            if child.poll() is not None:
                emit({"expired": True})
                break
            msg = json.loads(raw)
            route = msg["route"]
            if route not in ("status", "session", "tool", "runs", "memory"):
                raise ValueError("Unknown route")
            headers = {"X-Hermes-Session-Token": token, "Content-Type": "application/json"}
            if msg.get("talk"):
                headers["X-Talk-Token"] = msg["talk"]
            body = None if route in ("status", "runs") else json.dumps(msg["body"]).encode()
            request = urllib.request.Request(base + route, body, headers)
            try:
                with http.open(request, timeout=60) as response:
                    emit({"value": json.load(response)})
            except urllib.error.HTTPError as error:
                emit({"error": error.code})
    finally:
        if child and child.poll() is None:
            child.terminate()
            try:
                child.wait(5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        path.unlink(missing_ok=True)
        folder.rmdir()


def stop(*_):
    raise SystemExit(1)


for sig in (signal.SIGHUP, signal.SIGTERM, signal.SIGALRM):
    signal.signal(sig, stop)
main()
