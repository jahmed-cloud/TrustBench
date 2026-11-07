"""Azure CLI sign-in agent for the TrustBench Entra admin page.

Runs the real Azure CLI inside this container and exposes a tiny HTTP API on the internal network:

  GET  /healthz   no auth, for the service list
  GET  /status    signed-out | pending (device code shown) | signed-in | error
  POST /login     {"tenant": "..."} starts `az login --use-device-code`
  GET  /token     Microsoft Graph access token of the signed-in user
  POST /logout    `az logout`

Every call except /healthz needs the x-internal-token header. Only the TrustBench server calls this
agent; the token itself never reaches the browser. The Azure CLI profile lives in the
azure-cli-profile volume, so a sign-in survives container restarts until you sign out.
"""

import json
import os
import re
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "7100"))
TOKEN = os.environ.get("INTERNAL_TOKEN", "")
AZ = shutil.which("az") or "az"
GUID = re.compile(r"^[0-9a-fA-F-]{36}$")
DOMAIN = re.compile(r"^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
CODE = re.compile(r"(https://\S+)\s+and enter the code\s+([A-Z0-9-]{6,})", re.I)

lock = threading.Lock()
login = {"proc": None, "state": "idle", "userCode": None, "verificationUri": None, "message": None, "error": None, "started": 0.0}


def az(*args, timeout=60):
    """Runs az with JSON output. Returns (ok, parsed_or_text)."""
    env = dict(os.environ, AZURE_CORE_ONLY_SHOW_ERRORS="true", AZURE_CORE_COLLECT_TELEMETRY="false")
    try:
        p = subprocess.run([AZ, *args, "-o", "json"], capture_output=True, text=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        return False, "az timed out"
    if p.returncode != 0:
        return False, (p.stderr or p.stdout).strip()[-800:]
    try:
        return True, json.loads(p.stdout or "null")
    except ValueError:
        return True, p.stdout.strip()


def watch(proc):
    """Reads az login's stderr: picks up the device code, then waits for the result."""
    lines = []
    for line in proc.stderr:
        lines.append(line)
        m = CODE.search(line)
        if m:
            with lock:
                login.update(state="pending", verificationUri=m.group(1), userCode=m.group(2), message=line.strip())
    code = proc.wait()
    with lock:
        if login["proc"] is not proc:
            return  # cancelled by /logout or replaced by a newer login
        if code == 0:
            login.update(state="done", error=None, userCode=None)
        else:
            text = "".join(lines).strip()
            login.update(state="error", error=text[-800:] or f"az login exited with {code}", userCode=None)
        login["proc"] = None


def start_login(tenant):
    with lock:
        if login["proc"] is not None and login["proc"].poll() is None:
            return
    args = [AZ, "login", "--use-device-code", "--allow-no-subscriptions", "-o", "none"]
    if tenant:
        args += ["--tenant", tenant]
    env = dict(os.environ, AZURE_CORE_LOGIN_EXPERIENCE_V2="off", AZURE_CORE_COLLECT_TELEMETRY="false")
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, env=env)
    with lock:
        login.update(proc=proc, state="starting", userCode=None, verificationUri=None, message=None, error=None, started=time.time())
    threading.Thread(target=watch, args=(proc,), daemon=True).start()
    # Wait briefly for the device code so the first response can show it.
    for _ in range(100):
        with lock:
            if login["state"] != "starting":
                return
        time.sleep(0.1)


def status():
    with lock:
        state = login["state"]
        snapshot = {k: login[k] for k in ("userCode", "verificationUri", "message", "error")}
    if state in ("starting", "pending"):
        return {"state": "pending", **snapshot}
    ok, acct = az("account", "show", timeout=20)
    if ok and isinstance(acct, dict):
        return {"state": "signed-in", "user": (acct.get("user") or {}).get("name"), "tenantId": acct.get("tenantId")}
    if state == "error":
        return {"state": "error", "error": snapshot["error"]}
    return {"state": "signed-out"}


def token():
    ok, t = az("account", "get-access-token", "--resource-type", "ms-graph", timeout=30)
    if not ok or not isinstance(t, dict):
        return None, t
    expires = t.get("expires_on")
    if expires is None and t.get("expiresOn"):
        try:
            expires = int(time.mktime(time.strptime(t["expiresOn"].split(".")[0], "%Y-%m-%d %H:%M:%S")))
        except ValueError:
            expires = None
    return {"accessToken": t.get("accessToken"), "expiresOn": int(expires) if expires else None, "tenant": t.get("tenant")}, None


class Handler(BaseHTTPRequestHandler):
    server_version = "trustbench-entra-cli"

    def log_message(self, fmt, *args):  # quieter logs, never the token
        print("[entra-cli]", self.command, self.path.split("?")[0], flush=True)

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authorized(self):
        if TOKEN and self.headers.get("x-internal-token") != TOKEN:
            self.send(401, {"error": "unauthorized"})
            return False
        return True

    def body(self):
        n = int(self.headers.get("content-length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n))
        except ValueError:
            return {}

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/healthz":
            return self.send(200, {"ok": True})
        if not self.authorized():
            return None
        if path == "/status":
            return self.send(200, status())
        if path == "/token":
            t, err = token()
            return self.send(200, t) if t else self.send(401, {"error": f"Not signed in to the Azure CLI: {err}"})
        return self.send(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?")[0]
        if not self.authorized():
            return None
        if path == "/login":
            tenant = str(self.body().get("tenant") or "").strip()
            if tenant and not (GUID.match(tenant) or DOMAIN.match(tenant)):
                return self.send(400, {"error": "tenant must be a GUID or a domain name"})
            start_login(tenant or None)
            return self.send(200, status())
        if path == "/logout":
            with lock:
                proc, login["proc"] = login["proc"], None
                login.update(state="idle", userCode=None, error=None)
            if proc is not None:
                proc.kill()
            az("logout", timeout=20)
            az("account", "clear", timeout=20)
            return self.send(200, {"state": "signed-out"})
        return self.send(404, {"error": "not found"})


if __name__ == "__main__":
    print(f"[entra-cli] Azure CLI agent listening on :{PORT} (az = {AZ})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
