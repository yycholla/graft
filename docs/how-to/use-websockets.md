# Use WebSockets

[`graft.http.serve_sockets`](../../pkg/graft_http/serve.blood) answers queries, mutations and subscriptions over WebSockets too. It speaks `graphql-transport-ws`, the protocol of the `graphql-ws` client and of Apollo's `GraphQLWsLink`.

You need a server that already [streams subscriptions](stream-subscriptions-over-http.md). Your handlers stay as they are.

## 1. Add the layers

Provide `Sockets.Threads` after `Streams.Threads`, and `SocketEndpoint` after `StreamEndpoint`. The two paths must differ:

```blood
provide {
    graft.http.Streams.Threads(graft.http.StreamConfig {}), graft.http.Sockets.Threads(graft.http.SocketConfig {}),
    Api(token), graft.http.StreamEndpoint("/graphql"), graft.http.SocketEndpoint("/graphql/socket"),
} { .. }
```

Then call `graft.http.serve_sockets` instead of `serve_streams`. Its caller also needs `graft.http.Sockets`.

## 2. Sign in

Browsers cannot send headers with a WebSocket, so the token goes into the first message:

```js
import { createClient } from "graphql-ws";

const client = createClient({
  url: "wss://example.com/graphql/socket",
  connectionParams: { Authorization: `Bearer ${token}` },
});
```

Every operation reaches your handler as a POST with this `Authorization` header. A handler that answers 401 closes the socket with code 4401.

## 3. Set the limits

| `SocketConfig` | Default | Limits |
|---|---|---|
| `connections` | 256 | Open WebSockets. Any more get 503. |
| `operations` | 32 | Operations that one WebSocket runs at once |
| `threads` | 4 | Threads that answer queries and mutations. **Add as many connections to your database pool.** |
| `waiting` | 64 | Queries and mutations that wait for a thread |
| `message_bytes` | 1 MiB | The size of one message |
| `init_ms` | 10,000 | How long a client may take to sign in |
| `ping_ms` | 15,000 | How often an open WebSocket is checked |
| `origins` | Any | The websites that may connect. A WebSocket has no CORS protection, so list yours if you sign in with cookies. |

A subscription over a WebSocket takes one of the places in `StreamConfig.streams` and a thread, like any other.

## Good to know

- Blood's server has no TLS for WebSockets. Put a reverse proxy in front.
- On a signal the server closes every WebSocket with code 1001, and clients connect again.
- The older `subscriptions-transport-ws` protocol is not supported.
