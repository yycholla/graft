# Share limits between servers

Several server processes behind a proxy each count for themselves, so a user gets the limits of all of them together. [`graft.shared`](../../pkg/graft_shared/store.blood) keeps the following in PostgreSQL instead:

- the [limits of each user](limit-each-user.md)
- the [queries that clients store](use-persisted-queries.md)
- the [metrics](find-slow-operations.md) of every process

## 1. Create the tables

Run the [schema](../../pkg/graft_shared/schema.sql) as the database owner, and let the server's role use it:

```sh
psql "$ADMIN_URL" -f pkg/graft_shared/schema.sql
psql "$ADMIN_URL" -c 'GRANT USAGE ON SCHEMA graft TO my_app' \
  -c 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA graft TO my_app'
```

## 2. Provide the layers

Add them after the layers that work in memory, which they wrap:

```blood
provide {
    graft.http.UserQuota.Memory(limits), graft.http.Documents.Memory(graft.http.DocumentConfig {}, trusted),
    graft.shared.Store.Postgres(shared, graft.shared.Config {}),
    graft.shared.SharedQuota(limits), graft.shared.SharedDocuments,
    // Your handler and endpoint follow here.
} { .. }
```

`shared` is a `sql.pg.Pool`. Give it a few connections of its own, so that slow queries cannot keep the limits waiting.

## 3. Keep the state current

Run `maintain` on a thread of its own in every process, until the server stops:

```blood
graft.shared.maintain(stop, { => graft.observe.Metrics.prometheus() }, { event => match event {
    .Reached => std.sys.Stdio.eprintln("Sharing limits"),
    .Lost { .. } => std.sys.Stdio.eprintln("Lost the shared limits"),
} })
```

**Without it, running requests and subscriptions stop counting after 30 seconds.** Return `""` for the metrics if you do not share them.

## 4. Show all metrics on one page

`graft.shared.all_metrics(graft.observe.Metrics.prometheus())` returns the metrics of every process, each with a `server` label. Set `Config.server` to a name that stays the same after a restart. Otherwise every start adds new series to Prometheus.

If Prometheus already reads each process by itself, keep doing that and skip this step.

## Good to know

- **If the database cannot be reached, requests go on.** Each process then applies the limits by itself.
- The seats of a crashed process count until their lease ends, 30 seconds by default (`lease_ms`).
- Names of users are stored as SHA-256. Stored queries and metrics are plain text.
- Every request costs two short statements. In December 2026 they added about 0.4 milliseconds to a small query of the notes server, with PostgreSQL on the same computer.

[Server capacity](../deep-dives/server-capacity.md#several-processes) explains what is counted when. The [notes server](../../examples/notes/main.blood) shows the complete setup.
