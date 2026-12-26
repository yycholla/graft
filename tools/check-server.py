"""Drive the PostgreSQL notes server over HTTP in the disposable PostgreSQL from tools/compose.yml.

Creates and drops its own database and role. Usage: check-server.py [COMPOSE [SERVER_BINARY]]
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
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "tools/compose.yml")
DB = f"notes_check_{os.getpid()}"
ROLE = f"notes_app_{os.getpid()}"
ADA, LIN, EVE, ROOT_ID = (f"00000000-0000-0000-0000-00000000000{n}" for n in (1, 2, 3, 4))


def psql(sql, db="postgres"):
    return subprocess.run(
        ["docker", "compose", "-f", COMPOSE, "exec", "-T", "pg", "psql", "-XqAt", "-U", "postgres",
         "-v", "ON_ERROR_STOP=1", "-d", db], input=sql, text=True, check=True, stdout=subprocess.PIPE).stdout.strip()


def count(where):
    return int(psql(f"SELECT count(*) FROM notes WHERE {where}", DB))


def send(query, variables=None, token="ada-token", get=False):
    headers = {"Authorization": "Bearer " + token} if token else {}
    params = dict(query=query, variables=variables or {})
    if get:
        request = Request(URL + "?" + urlencode(dict(query=query)), headers=headers)
    else:
        request = Request(URL, json.dumps(params).encode(), {**headers, "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def send_raw(body):
    request = Request(URL, body.encode(), {"Authorization": "Bearer ada-token", "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status
    except HTTPError as error:
        return error.code


def check(name, actual, expected):
    if actual != expected:
        raise SystemExit(f"FAIL {name}\n  expected {expected}\n  actual   {actual}")
    print("ok", name)


def check_quiet(name, actual, expected):
    if actual != expected:
        check(name, actual, expected)


def wait_for(name, sql, expected):
    limit = time.monotonic() + 3
    while int(psql(sql, DB)) < expected:
        if time.monotonic() > limit:
            raise SystemExit(f"FAIL {name} did not appear")
        time.sleep(0.05)


def status(query):
    """Overload responses come from the HTTP server and are not JSON."""
    request = Request(URL, json.dumps(dict(query=query)).encode(),
                      {"Authorization": "Bearer ada-token", "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status
    except HTTPError as error:
        return error.code


def missing_path():
    try:
        return urlopen(URL + "/missing", timeout=2).status
    except HTTPError as error:
        return error.code


CODES = {"Forbidden": "FORBIDDEN", "Not found": "NOT_FOUND", "Constraint violation": "CONFLICT",
         "Database read failed": "DATABASE_ERROR"}


def failure(query, field, message, start=None):
    """Every query here is one line, so the column is the field's offset."""
    place = {"line": 1, "column": query.index(start or field) + 1}
    return 294, {"data": None, "errors": [{"message": message, "locations": [place], "path": [field],
                                         "extensions": {"code": CODES[message]}}]}


LOCKED = ("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation "
          "WHERE c.relname = 'notes' AND l.mode = 'AccessExclusiveLock' AND l.granted")
BLOCKED = f"SELECT count(*) FROM pg_stat_activity WHERE usename = '{ROLE}' AND wait_event_type = 'Lock'"
ADD = "mutation($t:String!) { createNote(input:{title:$t}) { title author { name } } }"


def listen(token):
    """Open a subscription. Returns its socket and the status."""
    s = socket.create_connection(("127.0.0.1", port), 10)
    s.sendall(f"GET /graphql?query=subscription%7BnoteChanged%7Bid%7D%7D HTTP/1.1\r\nHost: local\r\n"
              f"Accept: text/event-stream\r\nAuthorization: Bearer {token}\r\n\r\n".encode())
    return s, int(s.recv(4096).split()[1])


def limits(server):
    """This server has the default limits for each user, except for a lower rate."""
    with ThreadPoolExecutor(20) as pool:
        lock = pool.submit(psql, "BEGIN; LOCK TABLE notes; SELECT pg_sleep(1.5); COMMIT;", DB)
        wait_for("table lock", LOCKED, 1)
        slow = [pool.submit(status, "{notes{totalCount}}") for _ in range(12)]
        wait_for("busy workers", BLOCKED, 4)
        began = time.monotonic()
        check("another user gets an answer", (send("{members{name}}", token="eve-token")[0], time.monotonic() - began < 1), (200, True))
        check("one user holds only half of the workers", sorted(f.result() for f in slow), [200] * 4 + [429] * 8)
        lock.result()

    streams = [listen("ada-token") for _ in range(9)]
    check("subscriptions per user", [code for _, code in streams], [200] * 8 + [429])
    streams.append(listen("eve-token"))
    check("another user subscribes", streams[-1][1], 200)
    streams[0][0].close()
    limit = time.monotonic() + 5
    streams.append(listen("ada-token"))
    while streams[-1][1] == 429 and time.monotonic() < limit:
        time.sleep(0.2)
        streams.append(listen("ada-token"))
    check("a closed subscription frees its place", streams[-1][1], 200)
    for s, _ in streams:
        s.close()

    answers = [send("{__typename}", token="lin-token") for _ in range(70)]
    check("a burst and then the rate", [code for code, _ in answers[:60]] + [answers[-1][0]], [200] * 60 + [429])
    check("rate error", answers[-1][1], {"errors": [{"message": "Too many requests", "extensions": {"code": "RATE_LIMITED"}}]})
    try:
        urlopen(Request(URL + "?query=%7B__typename%7D", headers={"Authorization": "Bearer lin-token"}), timeout=10)
        wait = 0
    except HTTPError as error:
        wait = int(error.headers["Retry-After"])
    check("Retry-After", wait, 1)
    time.sleep(wait)
    check("the user returns after Retry-After", send("{__typename}", token="lin-token")[0], 200)
    check("other users keep their rate", send("{__typename}", token="eve-token")[0], 200)
    server.send_signal(signal.SIGTERM)
    check("clean shutdown", server.wait(10), 0)


def environment(**settings):
    return dict(os.environ, PORT=str(port),
                DATABASE_URL=f"postgres://{ROLE}:local-check@127.0.0.1:15434/{DB}?sslmode=disable", **settings)


def start(binary, stderr=None, **settings):
    server = subprocess.Popen([binary], env=environment(**settings), stderr=stderr)
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", port), 1).close()
            break
        except OSError:
            time.sleep(0.1)
    return server


def refuses(binary, name, breaks, repair, expected, **settings):
    """The server must stop by itself with an error that names the problem."""
    if breaks:
        psql(breaks, DB)
    try:
        done = subprocess.run([binary], env=environment(**settings), text=True, stderr=subprocess.PIPE, timeout=20)
    except subprocess.TimeoutExpired:
        raise SystemExit(f"FAIL {name}: the server kept running")
    finally:
        if repair:
            psql(repair, DB)
    check(name, (done.returncode, all(part in done.stderr for part in expected) or done.stderr), (1, True))


def post(token="ada-token", **body):
    request = Request(URL, json.dumps(body).encode(), {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def persisted(text):
    return {"persistedQuery": {"version": 1, "sha256Hash": hashlib.sha256(text.encode()).hexdigest()}}


def code_of(answer):
    return answer[0], answer[1]["errors"][0]["extensions"]["code"]


def startup(binary):
    refuses(binary, "a renamed column stops the server", "ALTER TABLE notes RENAME COLUMN body TO content",
            "ALTER TABLE notes RENAME COLUMN content TO body", ["body"])
    refuses(binary, "a missing privilege stops the server", f"REVOKE UPDATE (deleted_at) ON notes FROM {ROLE}",
            f"GRANT UPDATE (deleted_at) ON notes TO {ROLE}", ["deleted_at", "UPDATE"])


def trusted(binary, folder):
    """Only listed queries run, with or without their text."""
    listed, other = "{members{name}}", "{members{id}}"
    path = Path(folder) / "queries.json"
    path.write_text(json.dumps({hashlib.sha256(listed.encode()).hexdigest(): "{members{nme}}"}))
    refuses(binary, "a wrong list stops the server", None, None, ["hash"], TRUSTED_QUERIES=str(path))
    path.write_text(json.dumps({hashlib.sha256(listed.encode()).hexdigest(): listed}))
    server = start(binary, TRUSTED_QUERIES=str(path))
    try:
        people = {"data": {"members": [{"name": "Ada"}, {"name": "Lin"}, {"name": "Zoe"}]}}
        check("listed query by hash", post(extensions=persisted(listed)), (200, people))
        check("listed query by text", post(query=listed), (200, people))
        check("unlisted query", code_of(post(query=other)), (403, "PERSISTED_QUERY_NOT_IN_LIST"))
        check("unlisted query with its hash", code_of(post(query=other, extensions=persisted(other))),
              (403, "PERSISTED_QUERY_NOT_IN_LIST"))
        check("a list does not replace signing in", post("nope", extensions=persisted(listed))[0], 401)
        server.send_signal(signal.SIGTERM)
        check("clean shutdown", server.wait(10), 0)
    finally:
        if server.poll() is None:
            server.kill()
            server.wait()


def metrics(token):
    request = Request(URL.replace("/graphql", "/metrics"), headers={"Authorization": "Bearer " + token})
    try:
        with urlopen(request, timeout=20) as response:
            return response.status, response.read().decode()
    except HTTPError as error:
        return error.code, ""


def observed(binary, folder):
    """Metrics and the slow log show where time goes, and nothing about the data."""
    path = Path(folder) / "log"
    with open(path, "w") as log:
        server = start(binary, stderr=log, SLOW_MS="0", METRICS_TOKEN="watcher")
        try:
            secret = 'query Find{notes(filter:{title:{eq:"Secret title"}}){totalCount}}'
            check("a query to observe", send(secret)[0], 200)
            check("a refusal to observe", send("{members{name}}", token="nope")[0], 401)
            stream, code = listen("ada-token")
            check("a subscription to observe", code, 200)
            check("metrics need their own token", metrics("ada-token")[0], 401)
            code, text = metrics("watcher")
            lines = text.splitlines()
            for line in ('graft_operations_total{kind="query",operation="",outcome="complete"} 1',
                         'graft_sql_duration_seconds_count{type="Query",field="notes",kind="query"} 1',
                         'graft_http_responses_total{status="401"} 2', "graft_streams_open 1"):
                check("metric " + line.split("{")[0].split()[0], line if line in lines else text, line)
            stream.close()
        finally:
            server.send_signal(signal.SIGTERM)
            check("clean shutdown", server.wait(10), 0)
    written = path.read_text()
    slow = [json.loads(line) for line in written.splitlines() if "graft.slow" in line]
    check("slow log", (len(slow), "Find" in str(slow), "Query.notes" in str(slow)), (1, True, True))
    check("neither shows data", [word for word in ("Secret", "ada", "title", "watcher") if word in written + text], [])


def scenarios(server):
    check("no metrics without a token", metrics("")[0], 404)
    check("no token", send("{members{name}}", token=None)[0], 401)
    check("unknown token", send("{members{name}}", token="nope")[0], 401)
    check("expired token", send("{members{name}}", token="old-token")[0], 401)
    check("tenant isolation", send("{members{name}}"), (200, {"data": {"members": [{"name": "Ada"}, {"name": "Lin"}, {"name": "Zoe"}]}}))
    check("other tenant", send("{members{name}}", token="eve-token"), (200, {"data": {"members": [{"name": "Eve"}]}}))

    check("create with relationship", send(ADD, {"t": "First"}),
          (200, {"data": {"createNote": {"title": "First", "author": {"name": "Ada"}}}}))
    check("session assigns ownership", psql("SELECT tenant_id, author_id FROM notes WHERE title = 'First'", DB), f"1|{ADA}")
    for name, value in (("tenantId", 2), ("authorId", f'"{EVE}"')):
        forged = f'mutation{{createNote(input:{{title:"Forged",{name}:{value}}}){{id}}}}'
        check(f"client {name} refused", send(forged),
              (422, {"errors": [{"message": f"Invalid input {name}",
                                 "locations": [{"line": 1, "column": forged.index("input") + 1}],
                                 "extensions": {"code": "GRAPHQL_VALIDATION_FAILED"}}]}))
    check("same title in another tenant", send(ADD, {"t": "First"}, "eve-token"),
          (200, {"data": {"createNote": {"title": "First", "author": {"name": "Eve"}}}}))
    psql(f"DELETE FROM notes WHERE author_id = '{EVE}'", DB)
    check("duplicate title", send(ADD, {"t": "First"}), failure(ADD, "createNote", "Constraint violation"))
    check("nested read", send("{notes{totalCount items{title author{name notes(first:5){totalCount items{title}}}}}}", get=True),
          (200, {"data": {"notes": {"totalCount": 1, "items": [
              {"title": "First", "author": {"name": "Ada", "notes": {"totalCount": 1, "items": [{"title": "First"}]}}}]}}}))
    check("mutation over GET", send('mutation{deleteNote(id:"x"){id}}', get=True)[0], 405)

    batch = 'mutation{%s}' % " ".join(
        f'{key}:createNote(input:{{title:"{title}"}}){{title}}'
        for key, title in (("a", "Temp"), ("b", "First")))
    check("atomic rollback response", send(batch), failure(batch, "b", "Constraint violation", "b:createNote"))
    check("atomic rollback state", count("title = 'Temp'"), 0)

    first = psql("SELECT id FROM notes WHERE title = 'First'", DB)
    edit = 'mutation($id:UUID!){updateNote(id:$id, input:{body:"x"}){body}}'
    drop = "mutation($id:UUID!){deleteNote(id:$id){title}}"
    check("edit another author's note", send(edit, {"id": first}, "lin-token"), failure(edit, "updateNote", "Not found"))
    check("edit across tenants", send(edit, {"id": first}, "eve-token"), failure(edit, "updateNote", "Not found"))
    check("member delete", send(drop, {"id": first}), failure(drop, "deleteNote", "Forbidden"))
    check("admin edit", send(edit, {"id": first}, "root-token"), (200, {"data": {"updateNote": {"body": "x"}}}))

    # Deleted notes and those of other tenants do not count.
    psql(f"INSERT INTO notes (tenant_id, author_id, title, deleted_at) VALUES (1, '{ADA}', 'Gone', now()), "
         f"(1, '{LIN}', 'By Lin', NULL), (2, '{EVE}', 'By Eve', NULL)", DB)
    stats = "{noteStats(groupBy:[authorId],orderBy:[{key:{authorId:ASC}}]){key{authorId} count}}"
    check("stats per author", send(stats)[1]["data"],
          {"noteStats": [{"key": {"authorId": who}, "count": 1} for who in (ADA, LIN)]})
    check("stats of another tenant", send(stats, token="eve-token")[1]["data"],
          {"noteStats": [{"key": {"authorId": EVE}, "count": 1}]})
    today = psql("SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM')", DB) + "-01"
    check("stats per month", send('{noteStats(groupBy:[createdAtMonth],timeZone:"Asia/Tokyo"){key{createdAtMonth} count}}')[1]["data"],
          {"noteStats": [{"key": {"createdAtMonth": today}, "count": 2}]})
    empty = '{noteStats(groupBy:[createdAtMonth],emptyPeriods:{from:"2001-01-31",to:"2001-02-01"},limit:2){key{createdAtMonth} count}}'
    check("stats of empty months", send(empty)[1]["data"],
          {"noteStats": [{"key": {"createdAtMonth": f"2001-0{month}-01"}, "count": 0} for month in (1, 2)]})
    lost = send('{noteStats(groupBy:[createdAtDay],timeZone:"Europe/Nowhere"){count}}')[1]["errors"][0]
    check("unknown time zone", (lost["message"], lost["extensions"]["code"]), ("Unknown time zone Europe/Nowhere", "BAD_USER_INPUT"))
    newest = "SELECT to_char(max(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS') FROM notes WHERE tenant_id = 1 AND deleted_at IS NULL"
    total = send("{noteStats{count max{createdAt}}}")[1]["data"]["noteStats"]
    check("stats without groups", [(row["count"], row["max"]["createdAt"][:19]) for row in total], [(2, psql(newest, DB))])
    only = send("{noteStats{max{createdAt}}}")[1]["data"]["noteStats"]
    check("extremes without a count", only, [{"max": row["max"]} for row in total])
    psql("DELETE FROM notes WHERE title IN ('Gone', 'By Lin', 'By Eve')", DB)

    # A client sends the hash first, and the text only if the server asks.
    text = "{members{name role:__typename}}"
    check("unknown hash", code_of(post(extensions=persisted(text))), (200, "PERSISTED_QUERY_NOT_FOUND"))
    sent = post(query=text, extensions=persisted(text))
    check("text with its hash", sent[0], 200)
    check("the hash is enough now", post(extensions=persisted(text)), sent)
    check("the same hash shows another tenant its own rows", post("eve-token", extensions=persisted(text)),
          (200, {"data": {"members": [{"name": "Eve", "role": "MemberRow"}]}}))
    check("a stored query still needs a session", post("nope", extensions=persisted(text))[0], 401)

    # This number once overflowed while the server read it, which stopped the process.
    check("extreme number", send_raw('{"query":"query($n:Int){members(limit:$n){id}}","variables":{"n":10e9223372036854775807}}'), 422)
    # Cursor pages. A note added in front does not shift the next page.
    page = "query($a:String){notes(first:2,after:$a,filter:{title:{startsWith:\"Page\"}},orderBy:[{title:DESC}]){totalCount items{title} pageInfo{hasNextPage endCursor}}}"
    psql(f"INSERT INTO notes (tenant_id, author_id, title) SELECT 1, '{ADA}', 'Page ' || n FROM generate_series(1, 3) n", DB)
    one = send(page)[1]["data"]["notes"]
    psql(f"INSERT INTO notes (tenant_id, author_id, title) VALUES (1, '{ADA}', 'Page 9')", DB)
    two = send(page, {"a": one["pageInfo"]["endCursor"]})[1]["data"]["notes"]
    check("cursor pages", [[i["title"] for i in p["items"]] + [p["totalCount"], p["pageInfo"]["hasNextPage"]] for p in (one, two)],
          [["Page 3", "Page 2", 3, True], ["Page 1", 4, False]])
    check("a cursor does not cross tenants", send(page, {"a": one["pageInfo"]["endCursor"]}, "eve-token")[1]["data"]["notes"]["items"], [])
    who = '{members(filter:{email:{containsInsensitive:"lin@"}}){name}}'
    check("email filter", (send(who)[1]["data"], send(who, token="root-token")[1]["data"]), (None, {"members": [{"name": "Lin"}]}))
    by = '{notes(filter:{author:{name:{eq:"%s"}}}){totalCount}}'
    check("notes by author name", [send(by % name)[1]["data"]["notes"]["totalCount"] for name in ("Ada", "Eve", "Nobody")],
          [count(f"author_id = '{ADA}' AND deleted_at IS NULL"), 0, 0])
    who = '{notes(filter:{author:{email:{containsInsensitive:"ada@"}}}){totalCount}}'
    check("email filter through notes", send(who)[1]["errors"][0]["extensions"], {"code": "FORBIDDEN"})
    check("members without notes", send('{members(filter:{notes:{none:{}}}){name}}')[1]["data"],
          {"members": [{"name": name} for name in psql("SELECT name FROM members m WHERE tenant_id = 1 AND NOT EXISTS "
                                                       "(SELECT 1 FROM notes WHERE author_id = m.id AND deleted_at IS NULL) ORDER BY name", DB).split()]})
    psql("DELETE FROM notes WHERE title LIKE 'Page %'", DB)

    many = "{%s}" % " ".join(f"a{n}:members(offset:{n}){{id}}" for n in range(100))
    code, answer = send(many)
    check("statement budget", (code, sum(v is not None for v in (answer["data"] or {}).values()), len(answer["errors"])), (294, 0, 50))

    # Interleave writes for one tenant with reads for another.
    def burst(n):
        return send(ADD, {"t": f"Burst {n}"})[0] if n % 2 else send("{notes{totalCount}}", token="eve-token")
    with ThreadPoolExecutor(32) as pool:
        results = list(pool.map(burst, range(200)))
    check("concurrent writes", results[1::2], [200] * 100)
    check("concurrent isolation", results[::2], [(200, {"data": {"notes": {"totalCount": 0}}})] * 100)
    check("concurrent state", count("title LIKE 'Burst %'"), 100)
    check("no leaked transactions", psql(
        f"SELECT count(*) FROM pg_stat_activity WHERE datname = '{DB}' AND state LIKE 'idle in transaction%'"), "0")

    # Blocked queries end at the statement timeout. While seven of the eight
    # workers wait for the lock, other requests still finish quickly.
    with ThreadPoolExecutor(8) as pool:
        lock = pool.submit(psql, "BEGIN; LOCK TABLE notes; SELECT pg_sleep(7); COMMIT;", DB)
        wait_for("table lock", LOCKED, 1)
        began = time.monotonic()
        slow = [pool.submit(send, "{notes{totalCount}}") for _ in range(7)]
        wait_for("blocked queries", BLOCKED, 7)
        waits = []
        for _ in range(20):
            sent = time.monotonic()
            check_quiet("request beside blocked queries", send("{members{name}}")[0], 200)
            waits.append(time.monotonic() - sent)
        check("requests beside blocked queries stay fast", (max(waits) < 1, any(q.done() for q in slow)), (True, False))
        print(f"note: slowest of 20 requests beside 7 blocked queries took {max(waits) * 1000:.0f} ms")
        check("blocked queries time out", [q.result() for q in slow], [failure("{notes{totalCount}}", "notes", "Database read failed")] * 7)
        check("timeout bound", 4 < time.monotonic() - began < 6.5, True)
        lock.result()

    psql(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '{ROLE}'")
    check("recovers from dropped connections", send("{members{name}}")[0], 200)

    check("admin delete", send(drop, {"id": first}, "root-token"), (200, {"data": {"deleteNote": {"title": "First"}}}))
    check("soft delete", (count("title = 'First' AND deleted_at IS NOT NULL"), send(drop, {"id": first}, "root-token")),
          (1, failure(drop, "deleteNote", "Not found")))
    psql("DELETE FROM sessions WHERE member_id = '%s'" % LIN, DB)
    check("revoked session", send("{members{name}}", token="lin-token")[0], 401)

    psql(f"ALTER ROLE {ROLE} NOLOGIN; SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '{ROLE}'")
    check("database unavailable", send("{members{name}}"), (503, {"code": "unavailable", "message": "Database unavailable"}))
    psql(f"ALTER ROLE {ROLE} LOGIN")
    check("database back", send("{members{name}}")[0], 200)

    # Fill all 8 workers and the 56 waiting places. The rest must be refused at
    # once, and shutdown must still answer everything that was accepted.
    with ThreadPoolExecutor(81) as pool:
        lock = pool.submit(psql, "BEGIN; LOCK TABLE notes; SELECT pg_sleep(3); COMMIT;", DB)
        wait_for("table lock", LOCKED, 1)
        flood = [pool.submit(status, "{notes{totalCount}}") for _ in range(80)]
        wait_for("busy workers", BLOCKED, 8)
        limit = time.monotonic() + 2
        while sum(f.done() for f in flood) < 16 and time.monotonic() < limit:
            time.sleep(0.02)
        check("overload refused at once", [f.result() for f in flood if f.done()], [503] * 16)
        check("event loop answers during overload", missing_path(), 404)
        server.send_signal(signal.SIGTERM)
        check("shutdown answers accepted requests", sorted(f.result() for f in flood), [200] * 64 + [503] * 16)
        lock.result()
    check("clean shutdown", server.wait(10), 0)


with tempfile.TemporaryDirectory() as folder:
    binary = sys.argv[2] if len(sys.argv) > 2 else f"{folder}/notes"
    if len(sys.argv) < 3:
        subprocess.run(["blood", "build", "notes.main", "-o", binary], cwd=ROOT, check=True)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    URL = f"http://127.0.0.1:{port}/graphql"
    server = None
    try:
        psql(f"CREATE ROLE {ROLE} LOGIN PASSWORD 'local-check'")
        psql(f"CREATE DATABASE {DB}")
        psql((ROOT / "examples/notes/schema.sql").read_text().replace("notes_app", ROLE), DB)
        people = [(ADA, 1, "Ada", "MEMBER"), (LIN, 1, "Lin", "MEMBER"), (EVE, 2, "Eve", "MEMBER"),
                  (ROOT_ID, 1, "Zoe", "ADMIN")]
        seed = "".join(f"INSERT INTO members VALUES ('{i}', {t}, '{n}', '{n}@example.com', '{r}');" for i, t, n, r in people)
        for token, member, life in (("ada-token", ADA, "1 hour"), ("lin-token", LIN, "1 hour"),
                                    ("eve-token", EVE, "1 hour"), ("root-token", ROOT_ID, "1 hour"), ("old-token", ADA, "-1 hour")):
            digest = hashlib.sha256(token.encode()).hexdigest()
            seed += f"INSERT INTO sessions VALUES ('{digest}', '{member}', now() + interval '{life}');"
        psql(seed, DB)
        startup(binary)
        trusted(binary, folder)
        observed(binary, folder)
        server = start(binary, USER_PER_MINUTE="60")
        limits(server)
        # The rest overloads the whole server with the requests of one member.
        server = start(binary, USER_RUNNING="1000", USER_PER_MINUTE="0")
        scenarios(server)
    finally:
        if server and server.poll() is None:
            server.kill()
            server.wait()
        psql(f"DROP DATABASE IF EXISTS {DB} WITH (FORCE)")
        psql(f"DROP ROLE IF EXISTS {ROLE}")
