# Limit each user

[`graft.http.UserQuota`](../../pkg/graft_http/quota.blood) keeps one user from taking every worker, stream or statement.

## 1. Wrap the work

Use `limited` for requests, and `limited_stream` for subscriptions. `REGISTRY` is the schema [as a constant](serve-over-http.md#build-the-schema-once):

```blood
fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
    let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
    let .Some(registry) = REGISTRY else { return .Reply(http.Response.status(500)) }
    if graft.http.start(registry, meta, req) is .Some(outcome) { return outcome }
    let answer = graft.http.limited(user) {
        provide { graft.Unrestricted, Board.Session(user), Board.Routes } { graft.http.respond(registry, req) }
    }
    .Reply(answer)
}

fn stream(meta: http.RequestMeta, req: http.Request, out: graft.http.EventStream) {
    // Sign in as before.
    graft.http.limited_stream(user, out) {
        provide { graft.Unrestricted, Board.Session(user), Board.Routes, Board.Streams } { graft.http.stream(registry, req, out) }
    }
}
```

The user is any text that identifies the caller. Use the account and not the token, or a second session doubles the limits.

## 2. Set the limits

Provide `graft.http.UserQuota.Memory(graft.http.UserLimits {})` once, before the handler.

| `UserLimits` | Default | Limits |
|---|---|---|
| `running` | 4 | Requests of one user that run at once. Keep it below the number of workers. |
| `streams` | 8 | Open subscriptions of one user. Each one holds a worker until its source has opened. |
| `per_minute` | 600 | Requests and new subscriptions per minute, on average. 0 turns this off. |
| `burst` | 60 | How many of those may come at once after a pause |
| `users` | 10,000 | Users remembered at a time, which bounds the memory |

**If opening a subscription can take long**, for example because of a database lookup, keep `running` and `streams` together below the number of workers. Otherwise one user can take every worker for that time.

A user over a limit gets `429` with `Retry-After` and the code `RATE_LIMITED`.

With automatic [persisted queries](use-persisted-queries.md#with-limits-for-each-user), store new documents inside these limits too.

## What this does not limit

- Signing in happens before the limits apply. Limit failed sign-ins in your reverse proxy.
- One request can still be expensive. `graft.Limits` bounds that.
- **Each server process counts for itself.** Implement `UserQuota` over a shared store for limits across processes.

[Server capacity](../deep-dives/server-capacity.md) shows how these limits relate to workers and streams.
