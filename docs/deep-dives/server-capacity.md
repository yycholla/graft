# Server capacity

One process of `graft.http.serve_streams` shares these between all callers:

| Resource | Setting | When it runs out |
|---|---|---|
| Worker threads | `http.WorkerConfig.workers` | Requests wait |
| Running and waiting requests | `offload.max_in_flight` | 503 with `Retry-After`, in plain text |
| Subscriptions | `StreamConfig.streams`, 64 by default | 503 with `Retry-After` |
| [WebSockets](../how-to/use-websockets.md) | `SocketConfig.connections`, 256 by default | 503 |
| One user's share | [`UserLimits`](../how-to/limit-each-user.md) | 429 with `Retry-After` |
| Database connections | The size of your pool | The statement waits, then fails |

Every process counts for itself. With four processes behind a proxy, a user can have four times as much, unless they [share the limits](#several-processes).

## Workers

A worker is busy from the first to the last statement of a request. If requests wait mostly for the database, more workers help until the database is the bottleneck.

- A request holds at most one connection at a time in the [notes server](../../examples/notes/main.blood), so one connection per worker is enough there.
- End slow statements with `statement_timeout`. Otherwise a blocked query holds its worker.
- Workers are shared by all callers, so one caller's slow queries can occupy all of them unless you set [limits for each user](../how-to/limit-each-user.md).
- On a signal the server stops accepting connections and gives open requests `drain_ms` to finish.
- Workers share constants and what the layer captures. Keep the registry in a [constant](../how-to/serve-over-http.md#build-the-schema-once). Building one for each request costs more the larger the schema is, and can take longer than the query.
- To serve other paths too, write your own `http.Exchange` and register GraphQL with `worker_routes`.

## Subscriptions

**Each open subscription holds a thread**, so this suits hundreds, not thousands. `serve_streams` refuses to start with more threads than Blood allows, which was about 190 for workers and streams together on a 16-core computer.

- A subscription holds a query worker until its source has opened, or until it is refused. After that it holds none.
- Each event costs every subscriber at least one query if the event is read from the database. Give streams a pool of their own, so that a busy topic cannot take the connections of requests.
- Waiting events take up to `subscribers` × `waiting_bytes` of `graft.TopicLimits`, which is 256 MiB by default. If one event is larger than `waiting_bytes`, count its size instead. Each open stream also holds the event that it is sending and its response.
- One `Streams.Threads` serves until `serve_streams` returns. Provide a new one to serve again.
- For your own `http.Exchange`, forward `pull` and `on_close` as `StreamEndpoint` does.

## Users

`UserQuota.Memory` keeps a rate for each user:

- `per_minute` is an average, and `burst` is how many requests may come at once after a pause.
- Requests over a limit are refused, not queued, because a waiting request would hold a worker. Refused requests do not count towards the rate.
- After a client leaves, its subscription counts until the source notices, usually within a second.
- `users` bounds the memory of the quota itself.

Keep `running` below the number of workers. With 8 workers and a limit of 4, the queries and mutations of one user can take at most half of them. Subscriptions that are opening take more, up to `streams`. If your sources open slowly, keep `running` and `streams` together below the number of workers.

## Stored queries

The [store for persisted queries](../how-to/use-persisted-queries.md) is in memory too.

- When the store is full, the user with the most documents loses the one that was unused for longest. Documents that two users have used are kept over others until they fill three quarters. A document that needs more than a quarter of `bytes` is never stored. So one user cannot push out the documents of others. **Someone with two accounts can**, and so can anyone if you leave out `user`. The cost is one more round trip for each lost document.
- `expand` checks each new document before it stores it, and runs before `limited`. With [limits for each user](../how-to/limit-each-user.md), use [`look_up` and `remember`](../how-to/use-persisted-queries.md#with-limits-for-each-user), so that a user over a limit cannot cause that work. Parsing and validating took 7 to 15 microseconds for queries of 158 and 275 bytes, so parsed documents are not cached.
- `expand` and `look_up` copy the request, including its credentials, and the copy is not wiped.
- Each server process has its own store, unless you add `SharedDocuments`.

## Several processes

[`graft.shared`](../how-to/share-limits-between-servers.md) counts in PostgreSQL:

- A request first passes the limits of its own process, and then those of all processes. A user who is over the limit in one process never reaches the database.
- Each running request and open subscription holds a seat, which its process renews every 10 seconds. A crashed process loses its seats after 30.
- The database locks the user for the moment of counting, so two processes cannot both give away the last seat. Requests of different users do not wait for each other.
- After a failure a process uses only its own memory for a second, and then asks the database again. A user can have more than the limits during that time.
- A stored query is read from the database once per process and then kept in memory. Its text must match its hash, so whoever can write to the table still cannot swap a query for another.
