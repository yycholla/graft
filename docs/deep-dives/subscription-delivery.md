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
- Each event costs every subscriber at least one query, unless they [share the read](#sharing-the-read-of-a-row). PostgreSQL also commits transactions that notify one at a time, which can limit a very busy table.

## Sharing the read of a row

[`graphed.RowReads.Shared`](../../pkg/graphed/row_reads.blood) runs one statement for all subscribers that wait for the same notification. It is off unless you [turn it on](../how-to/send-live-updates.md#6-share-reads-between-subscribers-optional).

Equal SQL can give two sessions different rows. So a read is shared only if **all** of these are true, and otherwise each subscriber reads for itself:

- `SqlAccess.rows` returns `.All`, `.Deny` or a predicate made only of columns of `t`, parameters, whole numbers, `=`, `<>`, `<`, `>`, `<=`, `>=`, `AND`, `OR`, `NOT`, `IS NULL`, `TRUE`, `FALSE` and parentheses. A parameter may have a cast to `uuid`, `text`, `boolean` or an integer type. Anything else, such as `current_user`, `current_setting(...)`, another function or a subquery, is not shared.
- The model reads an ordinary table without row-level security, not a view.
- The columns in the policy and the model are Booleans, integers, `numeric`, text, `uuid`, JSON or enums. Subscribers read `real` and `double precision` separately because `extra_float_digits` can change their text. The text of other types can depend on settings such as `TimeZone`. A column with the `utc` format must be a PostgreSQL `timestamptz` and must stay out of the policy. For a `timestamp without time zone`, each subscriber reads separately because the formatted value depends on the session time zone.
- Every role that the login can take with `SET ROLE` has `USAGE` on the schema and `SELECT` on the whole table. A superuser can take roles that may not, so its reads are never shared.

PostgreSQL checks the last three in the statement that reads the row. If it refuses, all subscribers read for themselves until the server restarts.

**One rule is yours: all subscribers must use the same database and login**, for example one connection pool. Graphed cannot see which connection another subscriber would have used.

To see whether reads are shared, compare `calls` in `pg_stat_statements` before and after a change. Sharing works if it grows by less than the number of subscribers.

How it works:

- Subscribers share a read only if the notification, the complete SQL text and every parameter are equal. A policy such as `author_id = $me` shares nothing and costs what it did before.
- A subscriber joins only a read that has not started, and no result is kept for later. So the row is never older than the notification, just as without sharing. The first subscriber usually reads alone, and those that arrive during its read share the next one.
- `Access.visible` and `Access.read_field` still run for each subscriber, on its own copy of the row.
- Only the read of the changed row is shared. Each subscriber still loads the relations below it.
- If a shared read fails, the subscriber that ran it is interrupted. The others read for themselves. They also do that after `wait_ms`, 2 seconds by default.
- `reads: 64` limits how many reads are open at once. Each one holds its statement, its parameters and one row until the last waiting subscriber has it. Subscribers beyond the limit read for themselves.
- A shared read counts once, for the subscriber that runs it. The others spend nothing of their `sql.QueryBudget`, and `graphed.ObservedDb` reports one statement.
- `Topics.publish` replaces the `delivery` key of each payload with a random id. Whoever writes the payload cannot choose it. Do not use that key yourself.

## Over HTTP

Graft uses the distinct connections mode of the [GraphQL over SSE protocol](https://github.com/enisdenjo/graphql-sse/blob/master/PROTOCOL.md), with one request per subscription.

- Each event is `event: next` with a complete response as its data. `event: complete` ends the stream. Requests refused before the source opens get the ordinary JSON errors and status codes.
- A slow client delays only its own stream, which stops taking events while 64 KiB is unread.
- When a client leaves, its source is closed after `next` returns. When the server stops, streams end without `complete`, and clients reconnect. They miss the events in between.
- Signing in happens once per subscription. A session that ends later [ends the stream only if you check it](../how-to/stream-subscriptions-over-http.md#end-streams-when-a-session-ends).
