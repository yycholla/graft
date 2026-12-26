# ![Graft](site/public/card.png)

<div align="center">

[Website](https://yycholla.github.io/graft/) | [Get started](docs/how-to/get-started.md) | [Documentation](docs/README.md) | [Examples](examples/) | [Conformance](CONFORMANCE.md) | [Versions](https://github.com/yycholla/graft/tags)

</div>

Graft is a GraphQL library for Blood 0.0.22. It implements queries, mutations and subscriptions from the September 2025 specification. The core uses only the standard library. Applications provide resolvers and access policies through Blood services.

| Directory | Purpose |
|---|---|
| [pkg/graft](pkg/graft/) | Schema registry, derives, parsing, input coercion, access checks and batched execution |
| [pkg/graphed](pkg/graphed/) | SQL adapters, PostgreSQL graph generation and two-model example |
| [pkg/graphed_pg](pkg/graphed_pg/) | PostgreSQL `LISTEN` connection that feeds subscriptions |
| [pkg/graft_http](pkg/graft_http/) | GraphQL over HTTP and WebSockets for Blood's `http` server |
| [pkg/graft_observe](pkg/graft_observe/) | Slow log and Prometheus metrics |
| [pkg/graft_otel](pkg/graft_otel/) | OpenTelemetry traces |
| [pkg/graft_shared](pkg/graft_shared/) | Limits, stored queries and metrics that several servers share through PostgreSQL |
| [pkg/graft_explorer](pkg/graft_explorer/) | The explorer's logic, with its [HTTP client](pkg/graft_explorer_remote/) and [window](pkg/graft_explorer_window/) in packages of their own |
| [apps/explorer](apps/explorer/README.md) | A desktop window for browsing a schema, building requests and running them |
| [examples/server](examples/server/main.blood) | A runnable authenticated HTTP server |
| [examples/notes](examples/notes/main.blood) | A multi-tenant PostgreSQL server with sessions, per-user policies, transactions and live updates |
| [examples/viewer](examples/viewer/main.blood) | A runnable consumer with only `graft` as a dependency |
| [examples/library](examples/library/main.blood) | A program that opens the explorer on its own schema, with no server |
| [apps/gdev](apps/gdev/main.blood) | Local and CI verification |
| [site](site/README.md) | The website, which runs Graft in the browser as WebAssembly |
| [tools](tools/) | Live PostgreSQL checks |

## Getting started

Create a project and add the core package, which has no dependencies and needs no capabilities:

```sh
blood new bookshop
cd bookshop
blood pkg add github:yycholla/graft@v0.0.1 --path pkg/graft
```

Describe the data and the operations in Blood. Graft derives the schema and calls your code:

```blood
@derive(graft.Object)
priv struct Viewer {
    @graft.Object(id: true) pub id: i64,
    @graft.Object(expose: true) pub name: str,
    pub internal_note: str,
}

@derive(graft.Query)
priv service Directory {
    fn viewer() -> str
    fn person(input: Lookup) -> Option<Viewer>
}
```

[Get started](docs/how-to/get-started.md) builds a complete program step by step. The [viewer](examples/viewer/main.blood) is the whole program for the code above.

## Documentation

The [documentation](docs/README.md) has how-to guides for single tasks, and deep dives that explain how Graft behaves. Good places to begin:

| I want to | Read |
|---|---|
| Build a schema | [Define a schema](docs/how-to/define-a-schema.md) |
| Decide who sees what | [Control access](docs/how-to/control-access.md) |
| Run a server | [Serve GraphQL over HTTP](docs/how-to/serve-over-http.md) |
| Put an API on my tables | [Generate a PostgreSQL API](docs/how-to/generate-a-postgresql-api.md) |
| See everything together | [Run the notes server](docs/how-to/run-the-notes-server.md) |
| Understand the engine | [How a request runs](docs/deep-dives/how-a-request-runs.md) |

## Development tools

Run `./graft dev` for the local subscription Explorer or `./graft lookup 7` for the typed example client. The [development guide](dev/README.md) covers offline operation generation, schema comparison, module composition, patch mutations, policy checks and tracing. The driver defaults to the [viewer service](examples/viewer/main.blood). Python 3 runs the CLI and local HTTP server. GraphQL parsing, validation and execution run in Blood.

## Status

Versions before 1.0 can change the API at any time. **Blood 0.0.22's PostgreSQL authentication and TLS stack is pre-alpha and unaudited. Do not use it in production.**

Graft implements the required parts of the [September 2025 GraphQL specification](https://spec.graphql.org/September2025/) for language, type system, introspection, validation, execution and responses. [CONFORMANCE.md](CONFORMANCE.md) lists each area, how it was checked, and every known deviation.

- Schemas are built in Blood code. Graft prints SDL but does not read it.
- Subscriptions run as Server-Sent Events or over WebSockets. The server has no TLS for WebSockets, so they need a reverse proxy.
- The HTTP endpoint has no schema browser in the web browser. The [explorer](apps/explorer/README.md) is a separate desktop program.

Graft was inspired by [Seaography](https://github.com/SeaQL/seaography).

## Working on Graft

The [workspace](workspace.blood) pins Blood 0.0.22. Run commands from the repository root. The first fetch populates the dependency cache.

```sh
blood pkg fetch
blood run viewer.main
blood run gdev.main -- verify
```

[gdev](apps/gdev/README.md) describes the checks, the conformance suite and the test ratchet. Tests are next to the code that they cover, in files that end with `_tests.blood`. To work on the core alone, copy just `pkg/graft/` outside the workspace and run `blood test` there.

### Live checks

With Altar and the Blood dependencies cached, run `altar gate HEAD --base HEAD` to run verification and all four PostgreSQL checks. [altar.json](altar.json) requests a separate disposable database server for each check. The scripts accept `--local` for a disposable server on loopback at `PGPORT` with administrator access as `postgres`. The Altar checks use 32 subscription slots to fit the sandbox thread budget. Local PostgreSQL 17+ builds without libxml omit the XML sample in the schema checks. Docker CI checks all 64 slots and requires XML.

For the Docker path used in CI, [tools/compose.yml](tools/compose.yml) starts an empty PostgreSQL on loopback port 15434 and keeps its data in memory. Each check creates and drops its own database. They disable TLS because they connect over loopback.

```sh
docker compose -f tools/compose.yml up -d --wait
tools/check-writes.sh
python3 tools/check-server.py
python3 tools/check-live.py
python3 tools/check-shared.py
docker compose -f tools/compose.yml down
```

| Check | Covers |
|---|---|
| [check-writes.sh](tools/check-writes.sh) | Generated reads, writes, aggregates, `pg_check` and the shared store, compared with plain SQL and with what PostgreSQL accepts |
| [check-server.py](tools/check-server.py) | The notes server: cross-tenant access, limits, persisted queries, metrics, rollback, overload, dropped connections and shutdown |
| [check-live.py](tools/check-live.py) | Live updates with two server processes: policies per subscriber, forged notifications, revoked sessions, and lost and silent connections |
| [check-shared.py](tools/check-shared.py) | Two notes servers that share limits, stored queries and metrics. Also batches, WebSockets and traces. |
| [check-streams.py](tools/check-streams.py) | Subscriptions of the example server, with thousands of clients that leave at awkward moments. Needs no Docker. |

## License

Graft is available under the [MIT License](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your option. The [website's fonts and adapted styles](site/licenses/) keep their own licenses.

Unless you state otherwise, a contribution that you submit for inclusion in Graft is licensed under both, without additional terms.
