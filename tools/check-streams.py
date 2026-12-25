"""Drive the example server's subscriptions with many real clients, over Server-Sent Events and WebSockets.

Builds and starts examples/server on a free port. Usage: check-streams.py [SERVER_BINARY]
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import random
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time

from graphql_socket import GraphqlSocket

ROOT = Path(__file__).resolve().parents[1]
STREAMS = 64
WATCH = json.dumps({"query": "subscription { posted }"})


def check(name, ok, detail=""):
    if not ok:
        raise SystemExit(f"FAIL {name} {detail}")
    print("ok", name, detail)


def connect(body, accept="text/event-stream"):
    s = socket.create_connection(("127.0.0.1", PORT), timeout=20)
    s.sendall((f"POST /graphql HTTP/1.1\r\nHost: local\r\nAuthorization: Bearer secret\r\nAccept: {accept}\r\n"
               f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n{body}").encode())
    return s


class Stream:
    """Decodes chunks and events by hand, so that broken framing is noticed."""

    def __init__(self):
        self.socket = connect(WATCH)
        self.file = self.socket.makefile("rb")
        self.status = int(self.file.readline().split()[1])
        while self.file.readline() not in (b"\r\n", b""):
            pass
        self.text = b""

    def event(self):
        """(name, data), or None when the server ended the body cleanly."""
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
        return name.removeprefix(b"event: ").decode(), data.removeprefix(b"data: ").decode()

    def close(self):
        self.file.close()
        self.socket.close()


def post(text):
    s = connect(json.dumps({"query": "mutation($t:String!){post(text:$t)}", "variables": {"t": text}}), "application/json")
    with s, s.makefile("rb") as f:
        status = f.readline().split()[1]
        assert status == b"200", status


def fill():
    """Open every place. Places of clients that just left take a moment."""
    limit = time.monotonic() + 15
    open_streams = []
    while len(open_streams) < STREAMS:
        s = Stream()
        if s.status == 200:
            open_streams.append(s)
            continue
        s.close()
        if time.monotonic() > limit:
            raise SystemExit(f"FAIL only {len(open_streams)} of {STREAMS} places are free")
        time.sleep(0.05)
    return open_streams


def churn(i):
    """Leave at an awkward moment: before, during or after the stream opens."""
    rng = random.Random(i)
    s = connect(WATCH)
    try:
        time.sleep(rng.choice([0, 0, 0.0002, 0.001, 0.005]))
        if rng.random() < 0.3:
            s.recv(100)
        if rng.random() < 0.5:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    finally:
        s.close()


def Socket():
    return GraphqlSocket(PORT, "secret")


def fill_sockets():
    """Open every place with eight sockets, and wait until all of them hear something."""
    sockets = [Socket() for _ in range(8)]
    for s in sockets:
        assert s.message() == {"type": "connection_ack"}
    wanted = {(i, str(j)) for i in range(8) for j in range(STREAMS // 8)}
    limit = time.monotonic() + 15
    for i, j in wanted:
        sockets[i].subscribe(j, WATCH)
    # A stream can miss the first posts, and a place can still belong to a client that left.
    heard, turn = set(), 0
    while heard != wanted:
        if time.monotonic() > limit:
            raise SystemExit(f"FAIL only {len(heard)} of {STREAMS} streams opened")
        turn += 1
        time.sleep(0.1)
        post(f"turn{turn}")
        for i, s in enumerate(sockets):
            s.send(type="ping")
            while (m := s.message()) != {"type": "pong"}:
                if m["type"] == "next":
                    heard.add((i, m["id"]))
                elif m["type"] == "error" and m["payload"][0]["extensions"]["code"] == "UNAVAILABLE":
                    s.subscribe(m["id"], WATCH)
                else:
                    raise SystemExit(f"FAIL {m}")
    for s in sockets:
        # Whatever the last post still causes arrives before this pong or shortly after.
        time.sleep(0.05)
        s.send(type="ping")
        while s.message() != {"type": "pong"}:
            pass
    return sockets


def churn_socket(i):
    rng = random.Random(i)
    s = Socket()
    try:
        s.subscribe("a", WATCH)
        if rng.random() < 0.5:
            s.send(id="a", type="complete")
            s.subscribe("a", WATCH)
        time.sleep(rng.choice([0, 0, 0.0002, 0.001, 0.005]))
        if rng.random() < 0.5:
            s.socket.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    finally:
        s.close()


def sockets():
    socks = fill_sockets()
    count = 300

    def read(s):
        out = {str(j): [] for j in range(STREAMS // 8)}
        while any(len(x) < count for x in out.values()):
            m = s.message()
            out[m["id"]].append(m["payload"]["data"]["posted"])
        return out
    with ThreadPoolExecutor(8) as pool:
        readers = [pool.submit(read, s) for s in socks]
        start = time.monotonic()
        for i in range(count):
            post(f"w{i}")
        wanted = [f"ada: w{i}" for i in range(count)]
        check("every subscriber on a WebSocket gets every event in order",
              all(all(x == wanted for x in r.result().values()) for r in readers),
              f"{STREAMS * count} events in {time.monotonic() - start:.2f} s")

    before = cpu()
    time.sleep(5)
    check("idle WebSockets cost little", cpu() - before < 0.5, f"{(cpu() - before) / 5:.1%} of one core")
    for s in socks:
        s.close()

    start = time.monotonic()
    with ThreadPoolExecutor(32) as pool:
        list(pool.map(churn_socket, range(3000)))
    socks = fill_sockets()
    check("WebSocket clients that leave at any moment free their places", True, f"3000 clients in {time.monotonic() - start:.1f} s")
    for s in socks:
        s.close()


def cpu():
    fields = Path(f"/proc/{SERVER.pid}/stat").read_text().rsplit(")", 1)[1].split()
    return (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")


def main():
    began = time.monotonic()
    sockets()
    streams = fill()
    extra = Stream()
    check("every place opens and the next client gets 503", extra.status == 503)
    extra.close()

    count = 300
    with ThreadPoolExecutor(STREAMS + 1) as pool:
        def read(s):
            return [s.event() for _ in range(count)]
        readers = [pool.submit(read, s) for s in streams]
        start = time.monotonic()
        for i in range(count):
            post(f"m{i}")
        wanted = [("next", json.dumps({"data": {"posted": f"ada: m{i}"}}, separators=(",", ":"))) for i in range(count)]
        check("every subscriber gets every event in order", all(r.result() == wanted for r in readers),
              f"{STREAMS * count} events in {time.monotonic() - start:.2f} s")

    before = cpu()
    time.sleep(5)
    check("idle streams cost little", cpu() - before < 0.5, f"{(cpu() - before) / 5:.1%} of one core")
    for s in streams:
        s.close()

    start = time.monotonic()
    with ThreadPoolExecutor(32) as pool:
        list(pool.map(churn, range(5000)))
    check("clients that leave at any moment free their place", len(streams := fill()) == STREAMS,
          f"5000 clients in {time.monotonic() - start:.1f} s")
    post("last")
    check("streams still work", all(s.event() == ("next", '{"data":{"posted":"ada: last"}}') for s in streams))

    guest = Socket()
    check("a WebSocket opens beside them", guest.message() == {"type": "connection_ack"})
    start = time.monotonic()
    SERVER.send_signal(signal.SIGTERM)
    ends = [s.event() for s in streams]
    last = guest.message()
    check("a signal closes WebSockets so that clients return", last == 1001, last)
    code = SERVER.wait(timeout=10)
    check("a signal ends streams cleanly without completing them", ends == [None] * STREAMS and code == 0,
          f"exit {code} after {time.monotonic() - start:.2f} s")
    print(f"all checks passed in {time.monotonic() - began:.0f} s")


with tempfile.TemporaryDirectory() as tmp:
    binary = sys.argv[1] if len(sys.argv) > 1 else tmp + "/server"
    if len(sys.argv) == 1:
        subprocess.run(["blood", "build", "server.main", "-o", binary], cwd=ROOT, check=True)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        PORT = probe.getsockname()[1]
    SERVER = subprocess.Popen([binary], env={**os.environ, "PORT": str(PORT), "GRAFT_TOKEN": "secret"})
    try:
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", PORT), timeout=1).close()
                break
            except OSError:
                time.sleep(0.05)
        main()
    finally:
        if SERVER.poll() is None:
            SERVER.kill()
