"""Check what several notes servers share, in the disposable PostgreSQL from tools/compose.yml.

Two servers apply the limits of each user together, know each other's stored
queries and show each other's metrics. Also drives batches, WebSockets and
traces. Creates and drops its own database and role.
Usage: check-shared.py [COMPOSE [SERVER_BINARY]]
"""
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from graphql_socket import GraphqlSocket

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "tools/compose.yml")
DB = f"notes_shared_{os.getpid()}"
ROLE = f"notes_shared_app_{os.getpid()}"
ADA, LIN, EVE, ZOE = (f"00000000-0000-0000-0000-00000000000{n}" for n in (1, 2, 3, 4))
NAMES = '{"query":"{members{name}}"}'
WATCH = '{"query":"subscription{noteChanged{action row{title}}}"}'


def psql(sql, db="postgres"):
    return subprocess.run(
        ["docker", "compose", "-f", COMPOSE, "exec", "-T", "pg", "psql", "-XqAt", "-U", "postgres",
         "-v", "ON_ERROR_STOP=1", "-d", db], input=sql, text=True, check=True, stdout=subprocess.PIPE).stdout.strip()


def check(name, ok, detail=""):
    if not ok:
        raise SystemExit(f"FAIL {name} {detail}")
    print("ok", name, detail, flush=True)


def wait_for(name, probe, seconds=15):
    limit = time.monotonic() + seconds
    while not probe():
        if time.monotonic() > limit:
            raise SystemExit(f"FAIL timed out waiting for {name}")
        time.sleep(0.05)


def fetch(port, path="/graphql", body=None, token="ada-token", **headers):
    """The status, the headers and the text."""
    headers |= {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    try:
        with urlopen(Request(f"http://127.0.0.1:{port}{path}", body and body.encode(), headers), timeout=20) as r:
            return r.status, r.headers, r.read().decode()
    except HTTPError as error:
        return error.code, error.headers, error.read().decode()


def post(port, body, token="ada-token", **headers):
    status, _, text = fetch(port, body=body if isinstance(body, str) else json.dumps(body), token=token, **headers)
    return status, json.loads(text)


class Collector(BaseHTTPRequestHandler):
    """Takes OTLP traces as JSON. Refuses the first message, as a busy collector does."""
    spans, calls = [], 0

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Collector.calls += 1
        if Collector.calls == 1:
            return self.answer(503)
        for group in body["resourceSpans"]:
            service = {a["key"]: a["value"] for a in group["resource"]["attributes"]}["service.name"]["stringValue"]
            for scope in group["scopeSpans"]:
                Collector.spans += [dict(s, service=service) for s in scope["spans"]]
        self.answer(200)

    def answer(self, status):
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *_):
        pass


def seats():
    return psql("SELECT count(*) FROM graft.seats WHERE until > now()", DB)


def quotas(a, b):
    """Each server alone would admit twice as many."""
    with ThreadPoolExecutor(12) as pool:
        lock = pool.submit(psql, "BEGIN; LOCK TABLE notes; SELECT pg_sleep(2); COMMIT;", DB)
        wait_for("table lock", lambda: psql("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation "
                                            "WHERE c.relname = 'notes' AND l.mode = 'AccessExclusiveLock' AND l.granted", DB) == "1")
        slow = [pool.submit(post, port, '{"query":"{notes{totalCount}}"}') for port in (a, b) * 4]
        codes = sorted(f.result()[0] for f in slow)
        lock.result()
    check("two servers admit four requests of one user together", codes == [200] * 4 + [429] * 4, codes)

    streams = []
    for port in (a, b) * 4 + (a, b):
        s = socket.create_connection(("127.0.0.1", port), 10)
        s.sendall(("GET /graphql?query=subscription%7BnoteChanged%7Bid%7D%7D HTTP/1.1\r\nHost: local\r\n"
                   "Accept: text/event-stream\r\nAuthorization: Bearer ada-token\r\n\r\n").encode())
        streams.append((s, int(s.recv(4096).split()[1])))
    codes = [code for _, code in streams]
    check("and eight subscriptions", codes == [200] * 8 + [429] * 2, codes)
    for s, _ in streams:
        s.close()
    wait_for("the seats of closed streams", lambda: seats() == "0")

    codes = [post((a, b)[n % 2], NAMES, "lin-token")[0] for n in range(70)]
    check("the rate counts requests to both", codes[:60] == [200] * 60 and codes[-2:] == [429, 429], codes[58:])


def queries(a, b):
    text = "{members{name role:__typename}}"
    key = {"persistedQuery": {"version": 1, "sha256Hash": hashlib.sha256(text.encode()).hexdigest()}}
    check("an unknown hash", post(b, {"extensions": key}, "eve-token")[1]["errors"][0]["extensions"]["code"] == "PERSISTED_QUERY_NOT_FOUND")
    sent = post(a, {"query": text, "extensions": key}, "eve-token")
    check("a query stored by one server runs on the other", sent[0] == 200 and post(b, {"extensions": key}, "eve-token") == sent)


def metrics(a, b):
    def page(port):
        return fetch(port, "/metrics", token="watcher")[2].splitlines()
    # Each server shows its own numbers at once. Every 10 seconds it publishes them and reads
    # those of the others, so new numbers can take two rounds to reach the other page.
    wait_for("the metrics of both servers", lambda: all(
        any(line.startswith(f'graft_operations_total{{server="{name}"') for line in page(port)) for port in (a, b) for name in "ab"), 30)
    lines = page(a)
    check("metrics of both servers on one page", len([x for x in lines if x.startswith("# TYPE graft_operations_total ")]) == 1)
    text = "\n".join(lines)
    check("metrics name no user", not any(word in text for word in ("Ada", ADA, "token")))


def batches(a):
    add = "mutation($t:String!){createNote(input:{title:$t}){title}}"
    status, answers = post(a, [{"query": add, "variables": {"t": t}} for t in ("One", "One", "Two")] + [{"query": "{"}], "zoe-token")
    check("a batch answers in order", (status, [bool(x.get("data")) for x in answers]) == (200, [True, False, True, False]), answers)
    check("each operation has its own transaction", psql("SELECT string_agg(title, ',' ORDER BY title) FROM notes", DB) == "One,Two")
    check("a batch needs a session", post(a, [{"query": "{members{name}}"}], "wrong")[0] == 401)
    check("a batch has a limit", post(a, [{"query": "{members{name}}"}] * 11, "zoe-token")[0] == 422)


def sockets(a, b):
    s = GraphqlSocket(a, "zoe-token")
    check("a WebSocket opens", s.message() == {"type": "connection_ack"})
    s.subscribe("names", NAMES)
    got = [s.message(), s.message()]
    check("a query over a WebSocket", got == [
        {"id": "names", "type": "next", "payload": {"data": {"members": [{"name": "Ada"}, {"name": "Lin"}, {"name": "Zoe"}]}}},
        {"id": "names", "type": "complete"}], got)
    s.subscribe("changes", WATCH)
    wait_for("the subscription", lambda: seats() == "1")
    time.sleep(0.3)
    post(b, {"query": 'mutation{createNote(input:{title:"Far"}){id}}'}, "zoe-token")
    got = s.message()
    check("a change on one server reaches a WebSocket of the other",
          got == {"id": "changes", "type": "next", "payload": {"data": {"noteChanged": {"action": "CREATED", "row": {"title": "Far"}}}}}, got)
    s.send(type="complete", id="changes")
    wait_for("the seat of the subscription", lambda: seats() == "0")
    bad = GraphqlSocket(a, "wrong")
    bad.message()
    bad.subscribe("names", NAMES)
    got = bad.message()
    check("a WebSocket needs a session", got == 4401, got)
    return s


def traces(a):
    trace = "0af7651916cd43dd8448eb211c80319c"
    post(a, {"query": "query Mine{notes(filter:{title:{eq:\"Secret title\"}}){items{id}}}"}, "zoe-token",
         traceparent=f"00-{trace}-b7ad6b7169203331-01")
    wait_for("the trace", lambda: any(s["traceId"] == trace and s["name"] == "POST request" for s in Collector.spans))
    spans = {s["name"]: s for s in Collector.spans if s["traceId"] == trace}
    parents = {s["spanId"]: s["name"] for s in spans.values()}
    tree = {name: parents.get(s.get("parentSpanId"), s.get("parentSpanId")) for name, s in spans.items()}
    check("a trace continues from the caller to SQL",
          tree.get("POST request") == "b7ad6b7169203331" and tree.get("query") == "POST request"
          and tree.get("Query.notes") == "query" and tree.get("sql query") == "Query.notes", tree)
    ends = [(int(s["startTimeUnixNano"]), int(s["endTimeUnixNano"])) for s in (spans["POST request"], spans["query"], spans["Query.notes"], spans["sql query"])]
    slack = 100_000  # Nanoseconds. Two clocks are read one after the other.
    check("children lie inside their parents", all(x[0] <= y[0] + slack and y[1] <= x[1] + slack for x, y in zip(ends, ends[1:])), ends)
    check("the service has its name", {s["service"] for s in Collector.spans} == {"notes"})
    text = json.dumps(Collector.spans)
    check("traces show no data", not any(word in text for word in ("Secret", "token", "SELECT", ADA)))


def outage(a, b):
    """Without the shared tables each server goes on by itself."""
    psql("ALTER SCHEMA graft RENAME TO away", DB)
    check("requests go on without the shared stores", [post(p, NAMES, "eve-token")[0] for p in (a, b) * 3] == [200] * 6)
    psql("ALTER SCHEMA away RENAME TO graft", DB)


with tempfile.TemporaryDirectory() as folder:
    binary = sys.argv[2] if len(sys.argv) > 2 else f"{folder}/notes"
    if len(sys.argv) < 3:
        subprocess.run(["blood", "build", "notes.main", "-o", binary], cwd=ROOT, check=True)
    began = time.monotonic()
    servers = []
    collector = ThreadingHTTPServer(("127.0.0.1", 0), Collector)
    threading.Thread(target=collector.serve_forever, daemon=True).start()
    try:
        psql(f"CREATE ROLE {ROLE} LOGIN PASSWORD 'local-check'")
        psql(f"CREATE DATABASE {DB}")
        psql((ROOT / "pkg/graft_shared/schema.sql").read_text(), DB)
        psql((ROOT / "examples/notes/schema.sql").read_text().replace("notes_app", ROLE), DB)
        seed = "".join(f"INSERT INTO members VALUES ('{i}', {t}, '{n}', '{n}@example.com', 'MEMBER');" for i, t, n in
                       ((ADA, 1, "Ada"), (LIN, 1, "Lin"), (EVE, 2, "Eve"), (ZOE, 1, "Zoe")))
        for token, member in (("ada", ADA), ("lin", LIN), ("eve", EVE), ("zoe", ZOE)):
            seed += f"INSERT INTO sessions VALUES ('{hashlib.sha256((token + '-token').encode()).hexdigest()}', '{member}', now() + interval '1 hour');"
        psql(seed, DB)
        ports, logs = [], []
        for name in "ab":
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                ports.append(probe.getsockname()[1])
            logs.append(Path(folder) / name)
            env = dict(os.environ, PORT=str(ports[-1]), SERVER_NAME=name, METRICS_TOKEN="watcher", USER_PER_MINUTE="60",
                       OTEL_EXPORTER_OTLP_ENDPOINT=f"http://127.0.0.1:{collector.server_port}", OTEL_EXPORTER_OTLP_PROTOCOL="http/json",
                       DATABASE_URL=f"postgres://{ROLE}:local-check@127.0.0.1:15434/{DB}?sslmode=disable")
            with open(logs[-1], "w") as log:
                servers.append(subprocess.Popen([binary], env=env, stderr=log))
        wait_for("both servers", lambda: all(p.read_text().count("Sharing limits") and p.read_text().count("Listening for note") for p in logs))
        quotas(*ports)
        queries(*ports)
        batches(ports[0])
        open_socket = sockets(*ports)
        traces(ports[0])
        metrics(*ports)
        outage(*ports)
        done = time.monotonic()
        for server in servers:
            server.send_signal(signal.SIGTERM)
        last = open_socket.message()
        check("a signal stops both servers cleanly", (last, [s.wait(15) for s in servers]) == (1001, [0, 0]), f"after {time.monotonic() - done:.1f} s")
        log = logs[0].read_text() + logs[1].read_text()
        check("an outage of the collector is reported once and heals", log.count("Could not send traces") == 1 and log.count("Sending traces") == 2, log)
        print(f"all checks passed in {time.monotonic() - began:.0f} s")
    finally:
        for server in servers:
            if server.poll() is None:
                server.kill()
                server.wait()
        psql(f"DROP DATABASE IF EXISTS {DB} WITH (FORCE)")
        psql(f"DROP ROLE IF EXISTS {ROLE}")
