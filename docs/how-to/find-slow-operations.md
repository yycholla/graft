# Find slow operations

Graft can report every operation, resolver batch, SQL statement, HTTP response and subscription. Nothing is reported unless you provide the layers.

## 1. Add the package

```sh
blood pkg add github:yycholla/graft@v0.0.1 --path pkg/graft_observe --name graft.observe
```

The log lines go through Blood's `log` package, which you add with the capabilities that `blood pkg add log` prints.

## 2. Provide the consumers

`SlowLog` writes a line to `std.Log` for each slow operation. `Metrics.Memory` counts in memory. Provide them once, around the server:

```blood
provide {
    std.Log.Null, log.Stderr(log.Stderr.Config { format: .Json }),
    graft.observe.Timer,
    graft.observe.Metrics.Memory(graft.observe.MetricsConfig { operations: ["TeamPage"] }),
    graft.observe.SlowLog(graft.observe.SlowLogConfig { threshold_ms: 200 }),
    graft.http.Streams.Threads(graft.http.StreamConfig {}), graft.http.ObservedStreams,
    Worker(pool), graft.http.StreamEndpoint("/graphql"), graft.http.ObservedExchange,
} { .. }
```

Your worker or app layer must declare `graft.Observer` in its `needs`.

- `ObservedExchange` sees every response, including 429 and the 503 of a full server. Use `ObservedApp` instead with `http.serve`.
- `ObservedStreams` reports subscriptions that open, close or are refused.

## 3. Connect each request

```blood
provide {
    sql.pg.Pooled(pool), graft.Observation.Request, graphed.ObservedDb,
    MemberPolicy(me, found), graphed.SqlTransaction, NotesGraph.Routes, graphed.PgResolver, graft.ObservedResolver,
} { graft.http.respond_atomic(registry, req) }
```

The order matters, because each layer wraps the ones before it. Put `ObservedDb` directly above the connection, and `ObservedResolver` after all resolver layers.

## 4. Read the slow log

A line has the kind, name, outcome and duration of the operation, its error codes, its SQL time and its slowest fields:

```text
Note.length us=240 parents=2 errors=0 sql_us=223/2
```

This field took 240 microseconds for two parents, of which 223 went to 2 SQL statements. For the text of slow statements, add `sql.SlowLog`.

## 5. Export the metrics

`graft.observe.Metrics.prometheus()` returns the metrics as text. Serve it from your own `http.Exchange` or `http.App` with the content type `graft.observe.PROMETHEUS`, and keep it from the public. `MetricsPage` in the [notes server](../../examples/notes/main.blood) serves it to whoever has a token.

## Good to know

- Reports never hold arguments, variables, SQL text, SQL parameters or error messages. For the text of slow statements, add `sql.SlowLog`.
- Clients choose operation names. A metric label uses only the names listed in `operations`, and counts all others as `other`. Names are cut to 64 bytes before that, so list only names shorter than 64 bytes. The slow log prints a name only if it is a GraphQL name, and at most 64 bytes of it.
- To follow one request through all of its steps, [export traces](export-traces.md).
- For your own consumer, implement [`graft.Observer`](../../pkg/graft/observe.blood). Wrap another observer and forward the rest with `..`. It runs on the thread of the request, so it must be quick and safe to share.
- **Each server process counts for itself**, and a restart begins at zero. One page can [show them all](share-limits-between-servers.md#4-show-all-metrics-on-one-page).

### What is not reported

- A batch report covers only the resolver call. Introspection runs no resolver. Errors that Graft adds, such as for denied rows, count for the operation and not for the field.
- A request that `subscribe` refuses is no operation. It shows as a refused subscription.
- SQL that runs outside of a resolver, such as the commit of a transaction, has no field.
- `graphed.execute_for` runs its own resolver, so only its SQL is reported.
- A layer of your own that wraps `ObservedResolver` must forward the other functions of `Resolver` with `..`.

### Cost

A query with 200 fields took 1% more CPU instructions than before without the layers, and 7% more with metrics and the slow log. The smallest possible query took 10% more with both.
