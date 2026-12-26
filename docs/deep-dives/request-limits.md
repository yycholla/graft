# Request limits

`graft.Limits` bounds each request. Set it with `registry.with_limits(...)`, `Schema.limits` or `QueryOptions.limits`.

| Limit | Default | Bounds |
|---|---|---|
| `document_bytes` | 65,536 | Query text |
| `variable_bytes` | 1 MiB | Variables as JSON |
| `selections` | 1,000 | Fields, spreads and inline fragments written in the document |
| `depth` | 32, at most 64 | Nesting of selections, values and list types, including fragment spreads |
| `fields` | 1,000 | Fields of the selected operation after fragments expand. Introspection has an equal separate allowance |
| `values` | 100,000 | Input values after variables are substituted. Long text, numbers and names count once per 64 bytes, for every use |
| `results` | 100,000 | Resolved fields and list items. Introspection has its own allowance, which grows with the schema |
| `response_bytes` | 8 MiB | Response text, including parts later replaced by null, and the errors of a refused request |

For example, the notes server allows less, because every field there can reach PostgreSQL:

```blood
let limits = graft.Limits { document_bytes: 32768, variable_bytes: 262144, selections: 250, fields: 500, results: 20000 }
NotesGraph.pg_schema()?.with_limits(limits)
```

## When a limit is reached

- **Before execution**, the request is refused with `LIMIT_EXCEEDED` and nothing runs.
- **During execution**, the current field becomes null with one error, and no further resolver runs. Results of earlier writes stay in the response. In [atomic mode](transactions.md) they are rolled back.

A refusal lists as many errors as fit in `response_bytes`, and always at least one. Names over 100 bytes are cut in its messages.

`selections` counts what the client wrote, and `fields` what fragments expand to. A short document can use one large fragment many times, so both are needed.

An argument of an interface field counts once, and once more for each object type that declares other arguments or defaults for that field.

## Fit them to the server

Graft lowers a `depth` above 64 to 64. Each level needs stack space on the server's thread, and running out of it would end the process. List types in the schema need more for each level: 64 levels of a type with seven list wrappers use about half of an 8 MiB stack in a development build.

Keep `response_bytes` below the HTTP server's own reply limit. Blood's worker server drops replies over 16 MiB, which would hide the result of a mutation. Schemas with more than about 1,200 types may need a higher value for full introspection.

## What they do not bound

These limits count GraphQL work, not database work. One field can still scan a large table.

| Cost | Bounded by |
|---|---|
| Statements per request | `sql.QueryBudget` |
| Time per statement | PostgreSQL's `statement_timeout` |
| Rows of a page | [Page sizes](postgresql-reads.md#pages) |
| Rows of a write | `limit` on the [write field](postgresql-writes.md#many-rows) |
| Requests per user | [`UserQuota`](../how-to/limit-each-user.md) |
| Which queries run at all | An [allowlist](../how-to/use-persisted-queries.md) |
