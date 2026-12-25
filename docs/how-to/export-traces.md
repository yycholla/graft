# Export traces

[`graft.otel`](../../pkg/graft_otel/layers.blood) sends spans to an OpenTelemetry collector over OTLP/HTTP. One trace shows a request, its operations, the resolver batches of each and their SQL:

```text
POST request
└─ query
   ├─ Query.notes
   │  └─ sql query
   └─ Note.author
      └─ sql query
```

## 1. Trace each request

Provide `Traces.Memory` once, and `TracedWorker` right after your handler:

```blood
provide {
    graft.observe.Timer,
    graft.otel.Traces.Memory(graft.otel.TraceConfig { ratio: 0.1 }),
    Worker(pool), graft.otel.TracedWorker, graft.http.StreamEndpoint("/graphql"),
} { .. }
```

In the handler, provide `Traced` between `graft.Observation.Request` and `graphed.ObservedDb`. As for [the slow log](find-slow-operations.md#3-connect-each-request), `graft.ObservedResolver` comes after all resolver layers:

```blood
provide {
    sql.pg.Pooled(pool), graft.Observation.Request,
    graft.otel.Traced(graft.otel.Origin.request(meta), graft.otel.SpanConfig {}), graphed.ObservedDb,
} { .. }
```

Use `Origin.subscription(meta)` in `StreamHandler.stream`. Each event then gets a trace of its own, with a link to the request that subscribed.

## 2. Send the spans

Run `export` on a thread of its own until the server stops:

```blood
provide { http.DnsLookup, http.ClientFetch(http.ClientFetchConfig { allow_http: true, allow_private_ips: true }) } {
    graft.otel.export(stop, target, otel.resource_from_env(), graft.otel.ExportConfig {}, { event => match event {
        .Reached => std.sys.Stdio.eprintln("Sending traces"),
        .Lost { .. } => std.sys.Stdio.eprintln("Could not send traces"),
    } })
}
```

`target` comes from `otel.OtlpHttpConfig.from_env()`, which reads the standard variables such as `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS`. Leave out the two `allow_` settings if your collector has a public HTTPS address.

## Choose what to record

| `TraceConfig` | Default | Effect |
|---|---|---|
| `on` | true | Turns everything off without changing the layers |
| `ratio` | 1.0 | The part of new traces to record |
| `follow` | true | Continues the trace of a `traceparent` header, and records what its caller records |
| `waiting` | 8,192 | Spans that wait to be sent. Any more are dropped. |

**Turn `follow` off if clients that you do not control reach the server directly.** They could otherwise choose what is recorded.

## Good to know

- Spans never hold arguments, variables, SQL text or error messages. They do hold the operation name, which clients choose.
- A span counts as failed for a 5xx status, a failed statement, and the codes `INTERNAL_SERVER_ERROR`, `DATABASE_ERROR`, `TRANSACTION_FAILED` and `UNAVAILABLE`. Other codes are in `graft.error_codes`.
- No request waits for the collector. A batch that cannot be sent is tried five times, a second apart, and then dropped. `Traces.stats()` counts what was sent and lost.
- When the server stops, `export` sends what is left. That takes at most the timeout of a running attempt, plus two seconds.
- Requests refused before they reach a worker have no span. The [metrics](find-slow-operations.md) count them.
