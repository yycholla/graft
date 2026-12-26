# Serve GraphQL over HTTP

[`graft.http`](../../pkg/graft_http/endpoint.blood) answers GraphQL requests inside an ordinary Blood `http.App`.

**Do not expose Blood's TLS to the internet.** It is unaudited. `http.serve` binds to loopback, so put a reverse proxy in front that handles HTTPS.

## 1. Add the packages

`http` needs capabilities, and Blood asks you to approve each one. Write them into `package.blood`:

```blood
Package {
    name: "server"
    entry: "server.main"
    deps: [
        Dep { name: "graft", source: .Git { url: "https://github.com/yycholla/graft.git", tag: "v0.0.1", path: "pkg/graft" } },
        Dep { name: "graft.http", source: .Git { url: "https://github.com/yycholla/graft.git", tag: "v0.0.1", path: "pkg/graft_http" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] },
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] },
        Grant { via: ["http", "tls"], caps: [.Fs] },
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

```sh
blood pkg lock
```

If the project has a `workspace.blood`, put the `grants` there instead.

## 2. Handle requests

Build the registry once. Sign in each request, then provide its policy and resolver around `respond`:

```blood
layer Api(registry: graft.Registry): http.App {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } {
        graft.http.routes(mut b, "/graphql", 0, 1)?
    }

    fn handle(mut req: http.Request) -> http.Response {
        if http.unmatched_response(req) is .Some(answer) { return answer }
        let .Some(user) = sign_in(req) else { return http.Response.status_json(401) }
        provide { MemberAccess(user), Directory.Session(user), Directory.Routes } {
            graft.http.respond(registry, req)
        }
    }
}
```

`respond` keeps the writes that succeeded when another one fails. Use `respond_atomic` with a `graft.Transaction` to [roll all of them back](write-mutations.md#3-roll-back-on-failure).

## 3. Try it

The [example server](../../examples/server/main.blood) is complete. In a checkout of Graft:

```sh
GRAFT_TOKEN=secret blood run server.main
curl http://127.0.0.1:8080/graphql -H 'Authorization: Bearer secret' \
  -H 'Content-Type: application/json' -d '{"query":"{ viewer }"}'
```

[GraphQL over HTTP](../deep-dives/graphql-over-http.md) lists the methods, media types and status codes.

## Use several threads

`http.serve` runs every resolver on its event loop, so a slow one delays all other requests. That suits in-memory resolvers. If resolvers wait for a database or another service, run them on worker threads with [`graft.http.serve`](../../pkg/graft_http/serve.blood). Wrap the application's `http.App` layer in an `http.WorkerHandler`:

```blood
priv const REGISTRY: Option<graft.Registry> = (try NotesGraph.pg_schema()).ok()

layer Worker(pool: sql.pg.Pool): http.WorkerHandler
    needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots }
{
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
        let .Some(registry) = REGISTRY else { return .Reply(http.Response.status(500)) }
        provide { sql.pg.Pooled(pool), Api(registry) } { .Reply(http.App.handle(mut req)) }
    }
}
```

Provide it with `std.tasks.PoolTasks` and `graft.http.WorkerEndpoint("/graphql")`, open the signals, bind an `http.BoundServer` and call `serve(move server, workers, signals)`. The [notes server](../../examples/notes/main.blood) shows the complete setup.

Threads share constants and what the layer captures. Blood refuses to compile a capture that is unsafe to share, such as a `graft.Registry`.

### Build the schema once

The compiler builds a registry in a `const`, so a request spends nothing on it.

- An invalid schema makes the constant `.None`. Check it in `main` and refuse to start, or every request gets a 500.
- A constant is the same for all requests. Keep users and tokens in the layers that you provide for each request.
- A constant cannot hold functions, so it cannot hold a `ScalarCodec`, including `ScalarCodec.string`. The compiler reports `unsupported const field type`. It can hold [text scalars](add-scalars-and-enums.md#add-a-scalar-without-checks), the scalars that a PostgreSQL graph adds itself, and the names given to `Registry.new`.
- The compiler gives a constant 64 MiB to work with. A schema of 600 types with eight fields each fits, but not one of 800. A PostgreSQL graph of 40 models linked by `filterable` relationships fits, but not one of 60. Above that it reports `VM byte cap spent`.

If the schema cannot be a constant, each request builds its own. Build the registry inside `handle` after signing in, and once in `main` to report an error early.

[Server capacity](../deep-dives/server-capacity.md) helps you to choose the number of workers.

## Before you go live

- [Control access](control-access.md) instead of providing `graft.Unrestricted`.
- [Limit each user](limit-each-user.md), and set timeouts in your resolvers.
- Lower the [request limits](../deep-dives/request-limits.md) if fields are expensive.
- If browsers on other origins need access, use `http.Request.cors_preflight` and `apply_cors`. The endpoint adds no CORS headers.
