# Subscription delivery

**Graft delivers events at most once.** Nothing is stored, and a client that was away gets no replay. Design clients so that an event says "something changed", and a query gives the truth.

## What a client must do

1. Subscribe.
2. Query the current state.
3. Apply events as they arrive.
4. When the stream ends without `complete`, start again at 1.

Subscribing first means that a change between the two steps arrives as an event. The client may see it twice, so applying it twice must be harmless.

## From event to response

- Every event runs the whole selection and gives a complete response. An error in one event does not end the stream.
- `Access` is asked before the source opens and again for each event, so revoked access stops the data.

## Events in one process

[`graft.Topics`](../../pkg/graft/topics.blood) keeps events in memory:

- A subscriber may have 100 events or 1 MiB waiting. One that falls further behind gets those events, and then its stream fails.
- `Topics.interrupt()` ends every stream as `Interrupted`. Call it when events may have been missed. Over HTTP the stream then ends without `complete`, so the client subscribes again.
- Events do not reach other server processes and are lost on a restart.
- `TopicLimits` allows 256 subscribers by default, each with `waiting: 100` events and `waiting_bytes: 1048576`. The size is an estimate of the memory: 64 bytes for each JSON value and key, plus their text.
- An event larger than `waiting_bytes` is delivered if nothing else waits for that subscriber.

## Changes in PostgreSQL

[Live updates](../how-to/send-live-updates.md) go from a trigger through `pg_notify` to one listener in each server process, and from there to `Topics`.

- **A notification never carries data.** `SqlAccess` and `Access` decide on the row that is read, for deletes too. A row that the policy hides gives no event. Keep row contents out of the payload, because anyone who can connect to the database can listen.
- An event shows the row as it is when it is read. Two quick updates can give two events with the same content.
- PostgreSQL keeps nothing for a listener that is away. When the connection is lost, all streams end without `complete`. **Clients must read the current state again after they reconnect.** Subscribe first and then query, so that nothing falls in between.
- Only [soft deletes](../how-to/write-to-postgresql.md) are reported. After a hard delete no row is left to check the policy against. A row that leaves the subscriber's scope gives no event either.
- The listener looks for notifications every 50 ms. It also notices a connection that fails silently, within about 30 seconds. Adjust `poll_ms` and `beat_ms` in `ListenConfig`.
- Each event costs every subscriber at least one query. PostgreSQL also commits transactions that notify one at a time, which can limit a very busy table.

## Over HTTP

Graft uses the distinct connections mode of the [GraphQL over SSE protocol](https://github.com/enisdenjo/graphql-sse/blob/master/PROTOCOL.md), with one request per subscription.

- Each event is `event: next` with a complete response as its data. `event: complete` ends the stream. Requests refused before the source opens get the ordinary JSON errors and status codes.
- A slow client delays only its own stream, which stops taking events while 64 KiB is unread.
- When a client leaves, its source is closed after `next` returns. When the server stops, streams end without `complete`, and clients reconnect. They miss the events in between.
- Signing in happens once per subscription. A session that ends later [ends the stream only if you check it](../how-to/stream-subscriptions-over-http.md#end-streams-when-a-session-ends).
