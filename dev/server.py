"""Loopback-only development server. Each request gets its own driver process."""
import json
import secrets
import select
import socket
import subprocess
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .cli import build, invoke


def cancel_on_disconnect(connection, child, finished):
    # A quiet subscription may never write again after the browser stops it.
    while not finished.is_set():
        if select.select([connection], [], [], 0.2)[0]:
            try:
                if connection.recv(1, socket.MSG_PEEK):
                    return
            except ConnectionError:
                pass
            if child.poll() is None:
                child.kill()
            return


def stream(binary, command, send, connection):
    with subprocess.Popen([binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True) as child:
        finished = threading.Event()
        monitor = threading.Thread(target=cancel_on_disconnect,
                                   args=(connection, child, finished), daemon=True)
        monitor.start()
        try:
            child.stdin.write(json.dumps(command))
            child.stdin.close()
            for line in child.stdout:
                if line.strip():
                    send("next", json.loads(line))
                    time.sleep(0.5)
            if child.wait():
                send("error", {"message": "Subscription refused or failed"})
            else:
                send("complete", {})
        finally:
            finished.set()
            monitor.join()
            if child.poll() is None:
                child.kill()


def watch(binary, entry, stopped):
    previous = None
    while not stopped.is_set():
        current = {p: p.stat().st_mtime_ns for root in ("pkg", "examples", "apps")
                   for p in Path(root).rglob("*.blood") if p.is_file()}
        if previous is not None and current != previous:
            candidate = binary.with_suffix(".next")
            try:
                build(entry, candidate)
                candidate.replace(binary)
            except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
                print(f"Keeping last successful build. {error}")
        previous = current
        stopped.wait(1)


def handler(binary, token):
    class Explorer(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Keep the session URL out of logs.

        def start(self, kind):
            self.send_response(200)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'")
            self.end_headers()

        def do_GET(self):
            file = {f"/{token}/": "index.html", f"/{token}/explorer.js": "explorer.js"}.get(self.path)
            if not file:
                return self.send_error(404)
            self.start("text/html" if file.endswith("html") else "text/javascript")
            self.wfile.write(Path(__file__).with_name(file).read_bytes())

        def event(self, event, data):
            self.wfile.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode())
            self.wfile.flush()

        def do_POST(self):
            if self.path != f"/{token}/api" or self.headers.get("Content-Type") != "application/json":
                return self.send_error(403)
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 2097152:
                    return self.send_error(413)
                command = json.loads(self.rfile.read(length))
                if not isinstance(command, dict) or set(command) - {"action", "query", "variables", "role"} or command.get("action") not in (
                    "execute", "explain", "schema", "subscribe", "example"
                ):
                    return self.send_error(400)
                if command["action"] == "subscribe":
                    self.start("text/event-stream")
                    stream(binary, command, self.event, self.connection)
                    return
                result = invoke(binary, **command)
                self.start("application/json")
                self.wfile.write((json.dumps(result) if command["action"] == "schema" else result).encode())
            except (BrokenPipeError, ConnectionResetError):
                return
            except (ValueError, subprocess.TimeoutExpired) as error:
                self.send_error(400, explain=str(error))

    return Explorer


def serve(binary, args):
    token = secrets.token_urlsafe(24)
    stopped = threading.Event()
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler(binary, token)) as server:
        url = f"http://127.0.0.1:{server.server_port}/{token}/"
        print(url, flush=True)
        thread = threading.Thread(target=watch, args=(binary, args.entry, stopped), daemon=True)
        thread.start()
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stopped.set()
            thread.join()
