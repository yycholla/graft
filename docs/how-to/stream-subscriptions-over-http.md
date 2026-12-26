# Stream subscriptions over HTTP

[`graft.http.serve_streams`](../../pkg/graft_http/serve.blood) runs subscriptions beside queries and mutations. It sends events as Server-Sent Events. For clients that need WebSockets, [add those](use-websockets.md) afterwards.

You need a schema [with a subscription](add-subscriptions.md), and a server [with worker threads](serve-over-http.md#use-several-threads).

## 1. Handle streams

Offer each request to `start`, and implement `graft.http.StreamHandler` beside `http.WorkerHandler`:

```blood
priv const REGISTRY: Option<graft.Registry> = (try Board.schema()).ok()

layer Api(token: str): http.WorkerHandler, graft.http.StreamHandler needs { Store, graft.Topics, graft.http.Streams } {
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
        let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
        let .Some(registry) = REGISTRY else { return .Reply(http.Response.status(500)) }
        if graft.http.start(registry, meta, req) is .Some(outcome) { return outcome }
        provide { graft.Unrestricted, Board.Session(user), Board.Routes } {
            .Reply(graft.http.respond(registry, req))
        }
    }

    fn stream(meta: http.RequestMeta, req: http.Request, out: graft.http.EventStream) {
        let .Some(user) = sign_in(req, token) else {
            graft.http.Streams.refuse(out, move unauthorized())
            return
        }
        let .Some(registry) = REGISTRY else { return }
        provide { graft.Unrestricted, Board.Session(user), Board.Routes, Board.Streams } {
            graft.http.stream(registry, req, out)
        }
    }
}
```

The compiler [builds the schema](serve-over-http.md#build-the-schema-once). Refuse to start if `REGISTRY` is `.None`.

## 2. Provide the layers

Provide `graft.http.Streams.Threads(graft.http.StreamConfig {})` before it, and `graft.http.StreamEndpoint("/graphql")` in place of `WorkerEndpoint`. The [example server](../../examples/server/main.blood) shows the complete setup.

## 3. Subscribe

```sh
curl -NG http://127.0.0.1:8080/graphql --data-urlencode 'query=subscription { posted }' \
  -H 'Authorization: Bearer secret' -H 'Accept: text/event-stream'
```

The `graphql-sse` client works with the endpoint, as does a browser's `EventSource` with GET. The client must name `text/event-stream` in `Accept`.

## End streams when a session ends

- `sign_in` runs once per subscription, so a session that ends later does not end the stream. `Access` is asked again for each event. Look the session up there, or in the step of `stream_with` as the [notes server](../../examples/notes/main.blood) does, if streams must end with it.
- `stream_with` runs your own step for each event. Use it for layers that must start anew every time, such as `sql.QueryBudget`.

## Set up the proxy and the clients

- An idle stream gets a comment every 15 seconds. Turn off response buffering in your reverse proxy.
- Browsers open at most six HTTP/1.1 connections to one host, and each subscription uses one. A reverse proxy with HTTP/2 avoids that.
- `graphql-sse` also retries refused requests, five times by default. Set its `retryAttempts` if errors should appear at once.

## Know the limits

Each open subscription holds a thread. The default allows 64 at once. [Server capacity](../deep-dives/server-capacity.md#subscriptions) explains how far you can raise that, and [Subscription delivery](../deep-dives/subscription-delivery.md) explains which events a client can miss.
