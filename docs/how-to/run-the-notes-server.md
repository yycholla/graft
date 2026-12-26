# Run the notes server

[examples/notes](../../examples/notes/main.blood) is a server for several tenants. It combines generated reads and writes, connection pooling, sessions, transactions, limits, metrics, traces and live updates. Use it as a pattern for your own.

## 1. Start PostgreSQL

You need Docker, `psql` and a checkout of Graft. This starts an empty PostgreSQL 17 on port 15434, which keeps its data in memory:

```sh
docker compose -f tools/compose.yml up -d --wait
```

## 2. Create the schema and a session

The [schema](../../examples/notes/schema.sql) expects a `notes_app` role. The second command creates a member and a session token:

```sh
ADMIN_URL='postgres://postgres:postgres@127.0.0.1:15434/postgres'
psql "$ADMIN_URL" -c "CREATE ROLE notes_app LOGIN PASSWORD 'choose-one'" \
  -f pkg/graft_shared/schema.sql -f examples/notes/schema.sql
token=$(openssl rand -hex 32)
psql "$ADMIN_URL" <<SQL
WITH m AS (INSERT INTO members (tenant_id, name, email) VALUES (1, 'Ada', 'ada@example.com') RETURNING id)
INSERT INTO sessions SELECT '$(printf %s "$token" | sha256sum | cut -d' ' -f1)', id, now() + interval '1 day' FROM m;
SQL
```

The role owns no tables and has column-level write grants, so PostgreSQL limits the damage of a mistake in the application policy.

## 3. Start the server

```sh
blood pkg fetch
DATABASE_URL='postgres://notes_app:choose-one@127.0.0.1:15434/postgres?sslmode=disable' blood run notes.main
```

At startup the server [compares its graph with the database](check-the-database-at-startup.md), and stops if a column or privilege is missing.

## 4. Send requests

```sh
curl http://127.0.0.1:8080/graphql -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
  -d '{"query":"mutation { createNote(input: {title: \"Plan\"}) { id title } }"}'

curl http://127.0.0.1:8080/graphql -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
  -d '{"query":"{ notes(first: 5) { items { title author { name } } } }"}'
```

Watch the changes from another terminal while you create notes. Set `token` there too:

```sh
curl -NG http://127.0.0.1:8080/graphql -H "Authorization: Bearer $token" -H 'Accept: text/event-stream' \
  --data-urlencode 'query=subscription { noteChanged { action id row { title } } }'
```

## Settings

| Variable | Default | Effect |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection |
| `PORT` | 8080 | Port on loopback |
| `USER_RUNNING` | 4 | Requests of one member at once |
| `STREAM_CAPACITY` | 64 | Total concurrent subscription slots on this server (1–64) |
| `USER_STREAMS` | 8 | Subscriptions of one member |
| `USER_PER_MINUTE` | 600 | Requests of one member per minute |
| `SLOW_MS` | 500 | Operations at least this slow are [logged](find-slow-operations.md) |
| `SERVER_NAME` | Random | Names this server in the metrics, which cover all servers of the database |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | None | Sends [traces](export-traces.md) to this collector. The other `OTEL_EXPORTER_OTLP_*` variables work too. |
| `OTEL_TRACES_SAMPLER_ARG` | 1 | The part of new traces to record |
| `METRICS_TOKEN` | None | Serves `/metrics` to requests with this bearer token. Without it there is no such page. |
| `TRUSTED_QUERIES` | None | A JSON file with the [only queries](use-persisted-queries.md) that may run |

## How it handles a request

1. Hash the bearer token and look up an unexpired session. A missing or unknown session gets `401`. A database failure gets `503`.
2. Build `MemberPolicy` from that session. One layer implements `graft.Access`, `graphed.SqlAccess` and `graphed.SqlWrite`.
3. Split a [batch](batch-requests.md) into its operations. The next steps run for each one.
4. Look up a [persisted query](use-persisted-queries.md) if the client sent a hash. A new one is stored within the member's limits.
5. Run `respond_atomic` inside `SqlTransaction`, so a mutation commits completely or not at all.

Members read their own tenant and change only their own notes. Administrators can edit or delete any note in the tenant. Email addresses are visible to their owner and to administrators.

## Choices worth copying

- Eight workers and four threads for [WebSockets](use-websockets.md) have one pooled connection each. They run requests in [parallel](../deep-dives/server-capacity.md#workers), and 56 more can wait. Each statement ends after five seconds, so a blocked query cannot hold a worker for long.
- Up to 64 streams share four more connections, so they cannot take those of requests. One more connection listens for changes.
- Servers on the same database [share the limits](share-limits-between-servers.md) of each member, the stored queries and the metrics. Try it with a second `PORT`.
- The pool probes idle connections before reuse, so requests recover after PostgreSQL restarts.
- A stream looks its session up again every five seconds. It ends if the session was revoked or the member's role changed.
- The session [assigns](write-to-postgresql.md#3-write-a-policy) the tenant and author of each new note. Clients cannot send either one.

To use another database, change both URLs. Issue sessions from your own sign-in flow. The server stores only the SHA-256 of a token.
