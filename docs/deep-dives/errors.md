# Errors

A request can go wrong in two ways:

| | Refused request | Field error |
|---|---|---|
| When | Before any resolver runs | While fields run |
| In Blood | `execute` fails with `QueryError` | `execute` returns a response with `errors` |
| `data` | Missing | Present, with null where the field failed |
| Position | `locations` in the document | `path` in the response, and `locations` |
| Typical cause | Invalid document, bad variable, `select_field` refused | A resolver failed, `read_field` refused, a missing value |

A failed transaction is an exception. It raises `QueryError.TransactionFailed` although resolvers ran.

Execution errors carry `path` and `locations`, with at most 16 locations each.

A `path` uses the client's aliases and includes list positions. The failed field becomes null, or [the nearest nullable parent does](how-a-request-runs.md#null-propagation).

## Codes

Every error in a GraphQL response has a code in `extensions.code`. Clients should compare codes, because messages may change.

```json
{"message":"No such book","locations":[{"line":1,"column":2}],"path":["book"],"extensions":{"code":"NOT_FOUND"}}
```

| Code | Constant in `graft` | Meaning |
|---|---|---|
| `GRAPHQL_PARSE_FAILED` | `PARSE_FAILED` | The document has a syntax error |
| `GRAPHQL_VALIDATION_FAILED` | `VALIDATION_FAILED` | The document does not fit the schema |
| `OPERATION_RESOLUTION_FAILURE` | `OPERATION_FAILED` | No operation could be selected, or this kind cannot run here |
| `BAD_USER_INPUT` | `BAD_USER_INPUT` | A variable, filter, cursor or page size cannot be used |
| `BAD_REQUEST` | `BAD_REQUEST` | The endpoint could not read the HTTP request |
| `PERSISTED_QUERY_NOT_FOUND` | `PERSISTED_QUERY_NOT_FOUND` | The server does not know this hash. Send the text with it |
| `PERSISTED_QUERY_NOT_SUPPORTED` | `PERSISTED_QUERY_NOT_SUPPORTED` | The endpoint does not look up [persisted queries](../how-to/use-persisted-queries.md) |
| `PERSISTED_QUERY_NOT_IN_LIST` | `PERSISTED_QUERY_NOT_IN_LIST` | The endpoint runs only listed documents |
| `UNAUTHENTICATED` | `UNAUTHENTICATED` | An operation in a [batch](../how-to/batch-requests.md) got HTTP status 401 |
| `FORBIDDEN` | `FORBIDDEN` | An access policy refused |
| `NOT_FOUND` | `NOT_FOUND` | No such row, or none that the caller may change |
| `CONFLICT` | `CONFLICT` | A database constraint refused the write |
| `LIMIT_EXCEEDED` | `LIMIT_EXCEEDED` | The request is too large or too expensive |
| `RATE_LIMITED` | `RATE_LIMITED` | This user has too many requests or subscriptions |
| `UNAVAILABLE` | `UNAVAILABLE` | Too many subscriptions or users at the moment |
| `DATABASE_ERROR` | `DATABASE_ERROR` | A database statement failed |
| `TRANSACTION_FAILED` | `TRANSACTION_FAILED` | The transaction failed, and the writes may or may not be stored |
| `INTERNAL_SERVER_ERROR` | `INTERNAL` | A defect in the server, such as a null for a non-null field |
| `APPLICATION_ERROR` | `APPLICATION_ERROR` | A resolver returned a message without a code |

- `QueryError.code` and `RequestError.code` give the code of a refused request. A bad value in a variable is `BAD_USER_INPUT`, and the same value written in the document is `GRAPHQL_VALIDATION_FAILED`.
- Codes count towards the response size limit.

To choose codes for your own failures, see [Return errors](../how-to/return-errors.md).

## What messages reveal

- `QueryError.message` names only client input and schema elements.
- The message of a `graft.fault`, or of a `Result<T, str>`, reaches the client as you wrote it.
- Database errors are reduced to texts such as `Database read failed`. To see the cause, [observe the statements](../how-to/find-slow-operations.md) on the server.
- `NOT_FOUND` from a generated write does not tell a missing row from one that the caller may not change. An upsert [reveals a little more](postgresql-writes.md#upserts).
