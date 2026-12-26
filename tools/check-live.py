"""Check live note updates with two server processes in the disposable PostgreSQL from tools/compose.yml.

Creates and drops its own database and role. The second server reaches PostgreSQL
through a proxy that can freeze. Usage: check-live.py [COMPOSE [SERVER_BINARY]]
"""
from concurrent.futures import ThreadPoolExecutor
import hashlib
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

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "tools/compose.yml")
DB = f"notes_live_{os.getpid()}"
ROLE = f"notes_live_app_{os.getpid()}"
ADA, LIN, EVE, ZOE = (f"00000000-0000-0000-0000-00000000000{n}" for n in (1, 2, 3, 4))
WATCH = "subscription{noteChanged{action id row{title author{name email}}}}"
ADD = "mutation($t:String!,$b:String){createNote(input:{title:$t,body:$b}){id}}"


def psql(sql, db="postgres"):
    return subprocess.run(
        ["docker", "compose", "-f", COMPOSE, "exec", "-T", "pg", "psql", "-XqAt", "-U", "postgres",
         "-v", "ON_ERROR_STOP=1", "-d", db], input=sql, text=True, check=True, stdout=subprocess.PIPE).stdout.strip()


def check(name, ok, detail=""):
    if not ok:
        raise SystemExit(f"FAIL {name} {detail}")
    print("ok", name, detail, flush=True)


def connect(port, query, token, accept, variables=None):
    body = json.dumps({"query": query, "variables": variables or {}})
    s = socket.create_connection(("127.0.0.1", port), timeout=45)
    s.sendall((f"POST /graphql HTTP/1.1\r\nHost: local\r\nConnection: close\r\nAuthorization: Bearer {token}\r\nAccept: {accept}\r\n"
               f"Content-Type: application/json\r\nContent-Length: {len(body.encode())}\r\n\r\n{body}").encode())
    return s


def send(port, query, token="ada-token", variables=None):
    with connect(port, query, token, "application/json", variables) as s, s.makefile("rb") as f:
        return json.loads(f.read().split(b"\r\n\r\n", 1)[1])


def add(port, title, token="ada-token"):
    return send(port, ADD, token, {"t": title})["data"]["createNote"]["id"]


class Stream:
    def __init__(self, port, token, query=WATCH):
        self.socket = connect(port, query, token, "text/event-stream")
        self.file = self.socket.makefile("rb")
        self.status = int(self.file.readline().split()[1])
        while self.file.readline() not in (b"\r\n", b""):
            pass
        self.text = b""

    def event(self):
        """The change, or None when the stream ended without a `complete` event."""
        while b"\n\n" not in self.text:
            size = int(self.file.readline(), 16)
            self.text += self.file.read(size)
            assert self.file.readline() == b"\r\n"
            if size == 0:
                return None
        block, self.text = self.text.split(b"\n\n", 1)
        if block == b":":
            return self.event()
        name, data = block.split(b"\n")
        assert name == b"event: next", block
        return json.loads(data.removeprefix(b"data: "))

    def change(self):
        c = self.event()["data"]["noteChanged"]
        return c["action"], c["id"], c["row"] and c["row"]["title"]


class Proxy:
    """Forwards to PostgreSQL. `freeze` silently stops the connections that listen."""

    def __init__(self):
        self.frozen = False
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while True:
            client = self.server.accept()[0]
            up = socket.create_connection(("127.0.0.1", 15434))
            state = {"listens": False}
            for a, b in ((client, up), (up, client)):
                threading.Thread(target=self.pump, args=(a, b, state), daemon=True).start()

    def pump(self, a, b, state):
        try:
            while data := a.recv(65536):
                state["listens"] |= b"LISTEN " in data
                if self.frozen and state["listens"]:
                    return  # Neither side sees the end.
                b.sendall(data)
            b.shutdown(socket.SHUT_WR)
        except OSError:
            pass


def listeners():
    return int(psql(f"SELECT count(*) FROM pg_stat_activity WHERE datname = '{DB}' AND query LIKE 'LISTEN%'"))


def wait_for(name, probe):
    limit = time.monotonic() + 15
    while not probe():
        if time.monotonic() > limit:
            raise SystemExit(f"FAIL timed out waiting for {name}")
        time.sleep(0.05)


def cpu(server):
    fields = Path(f"/proc/{server.pid}/stat").read_text().rsplit(")", 1)[1].split()
    return (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")


def scenarios(a, b, proxy, servers):
    wait_for("both listeners", lambda: listeners() == 2)
    time.sleep(0.3)  # LISTEN interrupts the streams that opened before it.
    ada, lin, eve, zoe = Stream(a, "ada-token"), Stream(b, "lin-token"), Stream(a, "eve-token"), Stream(b, "zoe-token")
    check("streams open", [s.status for s in (ada, lin, eve, zoe)] == [200] * 4)
    check("stream needs a session", (Stream(a, "wrong").status, Stream(a, "old-token").status) == (401, 401))

    note = add(a, "First")
    first = [s.event() for s in (ada, lin, zoe)]
    base = {"action": "CREATED", "id": note}
    own = {"data": {"noteChanged": dict(base, row={"title": "First", "author": {"name": "Ada", "email": "Ada@example.com"}})}}
    check("one process tells the subscribers of both", first[0] == own and first[2] == own)
    author = first[1]["data"]["noteChanged"]["row"]["author"]
    check("each subscriber reads with its own policy", author == {"name": "Ada", "email": None} and first[1]["errors"][0]["message"] == "Forbidden")

    send(b, "mutation($i:UUID!){updateNote(id:$i,input:{title:\"Second\"}){id}}", variables={"i": note})
    check("update", [s.change() for s in (ada, lin, zoe)] == [("UPDATED", note, "Second")] * 3)

    # None of these may produce an event. The next event proves it.
    failed = send(a, 'mutation{a:createNote(input:{title:"Lost"}){id} b:createNote(input:{title:"Second"}){id}}')
    check("a failed mutation rolls back", failed["data"] is None and psql("SELECT count(*) FROM notes WHERE title='Lost'", DB) == "0")
    psql(f"UPDATE notes SET title = title; INSERT INTO notes (tenant_id, author_id, title, deleted_at) VALUES (1, '{ADA}', 'Born dead', now());"
         f"NOTIFY graphed_changes, 'junk'; NOTIFY graphed_changes, '{{\"topic\":\"notes:1\"}}';"
         f"""SELECT pg_notify('graphed_changes', '{{"topic":"notes:2","action":"UPDATED","key":{{"id":"{note}"}}}}')""", DB)
    send(b, "mutation($i:UUID!){deleteNote(id:$i){id}}", "zoe-token", {"i": note})
    check("rollback, no-op, junk and forged notices are silent, and delete is reported",
          [s.change() for s in (ada, lin, zoe)] == [("DELETED", note, None)] * 3)
    psql(f"UPDATE notes SET title = 'Gone' WHERE id = '{note}'; DELETE FROM notes WHERE id = '{note}'", DB)
    other = add(b, "Theirs", "eve-token")
    check("another tenant sees only its own changes", eve.change() == ("CREATED", other, "Theirs"))
    psql(f"INSERT INTO notes (tenant_id, author_id, title) SELECT 1, '{ADA}', 'Bulk ' || n FROM generate_series(1, 500) n", DB)
    want = [f"Bulk {n}" for n in range(1, 501)]
    check("a bulk write outside the server arrives completely and in order",
          all([s.change()[2] for _ in want] == want for s in (ada, lin, zoe)))

    # Sessions. Changing a role must not leave the old policy in place.
    began = time.monotonic()
    psql(f"DELETE FROM sessions WHERE member_id = '{LIN}'; UPDATE members SET role = 'MEMBER' WHERE id = '{ZOE}'", DB)
    check("a revoked session and a changed role end their streams", (lin.event(), zoe.event()) == (None, None),
          f"after {time.monotonic() - began:.1f} s")
    check("the revoked session cannot return", Stream(b, "lin-token").status == 401)

    # Many subscribers of one change, next to ordinary requests.
    crowd = [Stream(a, "ada-token") for _ in range(62)]
    check("64 streams open and the next client gets 503", {s.status for s in crowd} == {200} and Stream(a, "ada-token").status == 503)
    before = cpu(servers[0])
    time.sleep(3)
    used = (cpu(servers[0]) - before) / 3
    check("idle streams and the listener cost little", used < 0.1, f"{used:.1%} of one core")
    with ThreadPoolExecutor(65) as pool:
        def last(s):
            return s.change()[2], time.monotonic()
        paced = []
        for n in range(10):
            readers = [pool.submit(last, s) for s in crowd]
            began = time.monotonic()
            add(b, f"Paced {n}")
            assert ada.change()[2] == f"Paced {n}"
            seen = [r.result() for r in readers]
            assert {t for t, _ in seen} == {f"Paced {n}"}
            paced += [at - began for _, at in seen]
            time.sleep(0.07)
        paced.sort()
        check("one change reaches 62 subscribers soon", paced[-1] < 1,
              f"median {paced[len(paced) // 2] * 1000:.0f} ms, worst {paced[-1] * 1000:.0f} ms")

        def read(s):
            return [(s.change()[2], time.monotonic()) for _ in range(50)]
        readers = [pool.submit(read, s) for s in crowd]
        sent, waits = [], []
        for n in range(50):
            sent.append(time.monotonic())
            add(b, f"Crowd {n}")
            t = time.monotonic()
            send(a, "{members{name}}")
            waits.append(time.monotonic() - t)
        got = [r.result() for r in readers]
    check("every subscriber gets every change in order", all([t for t, _ in g] == [f"Crowd {n}" for n in range(50)] for g in got))
    delays = sorted(at - sent[n] for g in got for n, (_, at) in enumerate(g))
    check("requests stay fast beside the crowd", max(waits) < 1,
          f"slowest {max(waits) * 1000:.0f} ms, burst delay median {delays[len(delays) // 2] * 1000:.0f} ms, worst {delays[-1] * 1000:.0f} ms")
    for s in crowd:
        s.socket.shutdown(socket.SHUT_RDWR)
    for n in range(50):
        assert ada.change()[2] == f"Crowd {n}"

    # Lost connections. The proxy makes one disappear without a word.
    far = Stream(b, "ada-token")
    proxy.frozen = True
    began = time.monotonic()
    ends = []
    silent = threading.Thread(target=lambda: ends.append((far.event(), time.monotonic() - began)))
    silent.start()
    silent.join(40)
    check("a silent connection is noticed", ends and ends[0][0] is None, f"after {ends and ends[0][1]:.1f} s")
    proxy.frozen = False
    psql(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{DB}'")
    check("a dropped connection ends the streams without completing them", ada.event() is None)
    wait_for("both listeners again", lambda: listeners() == 2)
    time.sleep(0.3)
    streams = [Stream(p, "ada-token") for p in (a, b)]
    back = add(a, "Back")
    check("updates resume after reconnecting", [s.change() for s in streams] == [("CREATED", back, "Back")] * 2)

    began = time.monotonic()
    for server in servers:
        server.send_signal(signal.SIGTERM)
    check("a signal stops both servers cleanly", [s.event() for s in streams] == [None, None] and [s.wait(15) for s in servers] == [0, 0],
          f"after {time.monotonic() - began:.1f} s")


with tempfile.TemporaryDirectory() as folder:
    binary = sys.argv[2] if len(sys.argv) > 2 else f"{folder}/notes"
    if len(sys.argv) < 3:
        subprocess.run(["blood", "build", "notes.main", "-o", binary], cwd=ROOT, check=True)
    servers = []
    try:
        psql(f"CREATE ROLE {ROLE} LOGIN PASSWORD 'local-check'")
        psql(f"CREATE DATABASE {DB}")
        psql((ROOT / "pkg/graft_shared/schema.sql").read_text(), DB)
        psql((ROOT / "examples/notes/schema.sql").read_text().replace("notes_app", ROLE), DB)
        seed = "".join(f"INSERT INTO members VALUES ('{i}', {t}, '{n}', '{n}@example.com', '{r}');" for i, t, n, r in
                       ((ADA, 1, "Ada", "MEMBER"), (LIN, 1, "Lin", "MEMBER"), (EVE, 2, "Eve", "MEMBER"), (ZOE, 1, "Zoe", "ADMIN")))
        for token, member, life in (("ada", ADA, "1 hour"), ("lin", LIN, "1 hour"), ("eve", EVE, "1 hour"), ("zoe", ZOE, "1 hour"), ("old", ADA, "-1 hour")):
            seed += f"INSERT INTO sessions VALUES ('{hashlib.sha256((token + '-token').encode()).hexdigest()}', '{member}', now() + interval '{life}');"
        psql(seed, DB)
        proxy = Proxy()
        ports = []
        for via in (15434, proxy.port):
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                ports.append(probe.getsockname()[1])
            # One member opens most of the streams here.
            env = dict(os.environ, PORT=str(ports[-1]), USER_RUNNING="1000", USER_STREAMS="1000", USER_PER_MINUTE="0",
                       DATABASE_URL=f"postgres://{ROLE}:local-check@127.0.0.1:{via}/{DB}?sslmode=disable")
            servers.append(subprocess.Popen([binary], env=env))
        for port in ports:
            def up():
                try:
                    socket.create_connection(("127.0.0.1", port), 1).close()
                    return True
                except OSError:
                    return False
            wait_for("a server", up)
        began = time.monotonic()
        scenarios(*ports, proxy, servers)
        print(f"all checks passed in {time.monotonic() - began:.0f} s")
    finally:
        for server in servers:
            if server.poll() is None:
                server.kill()
                server.wait()
        psql(f"DROP DATABASE IF EXISTS {DB} WITH (FORCE)")
        psql(f"DROP ROLE IF EXISTS {ROLE}")
