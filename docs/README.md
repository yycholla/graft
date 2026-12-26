# Graft documentation

These pages are for people who build with Graft. They come in two kinds:

- **How-to guides** get one task done. Start here when you know what you want to build.
- **Deep dives** explain how a part of Graft behaves and why. Read them before you rely on that part, or when something surprises you.

New to Graft? Follow [Get started](how-to/get-started.md), then read [How a request runs](deep-dives/how-a-request-runs.md).

## How-to guides

### Build a schema

| Guide | Task |
|---|---|
| [Get started](how-to/get-started.md) | Create a project that answers its first query |
| [Define a schema](how-to/define-a-schema.md) | Expose types, root fields and related objects |
| [Accept arguments](how-to/accept-arguments.md) | Take arguments, defaults, lists and input objects |
| [Add scalars and enums](how-to/add-scalars-and-enums.md) | Check and convert your own leaf types |
| [Return interfaces and unions](how-to/return-interfaces-and-unions.md) | Return objects of different types from one field |
| [Write a resolver by hand](how-to/write-a-resolver-by-hand.md) | Resolve fields that the derives cannot express |

### Add behavior

| Guide | Task |
|---|---|
| [Control access](how-to/control-access.md) | Decide who may read which field, object and row |
| [Return errors](how-to/return-errors.md) | Report failures with codes that clients can rely on |
| [Write mutations](how-to/write-mutations.md) | Change data, and roll back when a field fails |
| [Add subscriptions](how-to/add-subscriptions.md) | Send events to clients |

### Run a server

| Guide | Task |
|---|---|
| [Serve GraphQL over HTTP](how-to/serve-over-http.md) | Answer requests on one thread or on many |
| [Stream subscriptions over HTTP](how-to/stream-subscriptions-over-http.md) | Send events to browsers and other clients |
| [Use WebSockets](how-to/use-websockets.md) | Serve `graphql-ws` clients |
| [Accept batches of operations](how-to/batch-requests.md) | Answer several operations in one request |
| [Limit each user](how-to/limit-each-user.md) | Keep one caller from taking the whole server |
| [Share limits between servers](how-to/share-limits-between-servers.md) | Let several processes count together |
| [Use persisted queries](how-to/use-persisted-queries.md) | Accept hashes, or allow only known queries |
| [Find slow operations](how-to/find-slow-operations.md) | Log slow requests and export metrics |
| [Export traces](how-to/export-traces.md) | Send spans to an OpenTelemetry collector |

### Use a database

| Guide | Task |
|---|---|
| [Generate a PostgreSQL API](how-to/generate-a-postgresql-api.md) | Turn tables and relationships into a schema |
| [Filter, sort and page](how-to/filter-sort-and-page.md) | Let clients choose rows and walk through them |
| [Aggregate rows](how-to/aggregate-rows.md) | Count, sum and group, also by time |
| [Write to PostgreSQL](how-to/write-to-postgresql.md) | Create, update, delete and upsert rows |
| [Send live updates](how-to/send-live-updates.md) | Tell subscribers which rows changed |
| [Check the database at startup](how-to/check-the-database-at-startup.md) | Find a wrong column before a client does |
| [Run your own SQL](how-to/run-your-own-sql.md) | Load rows with queries that you write |
| [Connect two SQL models](how-to/connect-two-sql-models.md) | Serve a parent and its children from any `sql.Db`, such as SQLite |
| [Run the notes server](how-to/run-the-notes-server.md) | Try all of this in one complete example |

## Deep dives

| Page | Explains |
|---|---|
| [How a request runs](deep-dives/how-a-request-runs.md) | The steps from text to response, batching, and null propagation |
| [Errors](deep-dives/errors.md) | Refused requests, field errors, and every code |
| [Access control](deep-dives/access-control.md) | Which check runs when, and what none of them covers |
| [Transactions](deep-dives/transactions.md) | What is stored when part of a mutation fails |
| [Request limits](deep-dives/request-limits.md) | What bounds the cost of a request |
| [Introspection](deep-dives/introspection.md) | What clients can learn about a schema, and how to stop it |
| [Subscription delivery](deep-dives/subscription-delivery.md) | Which events can be lost, and what clients must do |
| [GraphQL over HTTP](deep-dives/graphql-over-http.md) | Methods, media types and status codes |
| [Server capacity](deep-dives/server-capacity.md) | How workers, streams, user limits and stored queries share one process |
| [PostgreSQL reads](deep-dives/postgresql-reads.md) | Statements per query, cursors, and the indexes to create |
| [PostgreSQL aggregates](deep-dives/postgresql-aggregates.md) | Types, time zones, empty periods, and what totals reveal |
| [PostgreSQL writes](deep-dives/postgresql-writes.md) | How policies, conflicts and batches decide a write |

[CONFORMANCE.md](../CONFORMANCE.md) compares Graft with the GraphQL specification.
