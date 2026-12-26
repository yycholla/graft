# GraphQL over HTTP

The endpoint follows the [GraphQL over HTTP draft](https://graphql.github.io/graphql-over-http/draft/) as read in December 2026. [CONFORMANCE.md](../../CONFORMANCE.md#graphql-over-http) lists where it reads the draft narrowly. To set it up, see [Serve GraphQL over HTTP](../how-to/serve-over-http.md).

## Requests

| Request | Behavior |
|---|---|
| POST | Requires `Content-Type: application/json` in UTF-8. Accepts `query`, `operationName`, `variables` and `extensions`. Null means omitted and unknown members are ignored. |
| GET | Takes the same parameters in the query string, with JSON for `variables`. Mutations get `405` before access checks or resolvers. HEAD works like GET without a body. |
| `Accept` | Chooses `application/graphql-response+json` or `application/json` by weight. On a tie, a type listed by name wins over a wildcard, and then the first. Anything else gets `406`. |

The HTTP server limits bodies to 1 MiB by default. The [request limits](request-limits.md) apply to what the body contains.

## Status codes

| Status | Meaning |
|---|---|
| 200 | Complete result, or a partial result for a client that accepts only `application/json`. Also an unknown hash of a [persisted query](../how-to/use-persisted-queries.md) |
| 294 | Result with field errors, as the draft recommends for the GraphQL media type |
| 400 | Invalid JSON, Unicode, query string or GraphQL syntax |
| 403 | Refused by `Access.select_field`, or not in the list of [persisted queries](../how-to/use-persisted-queries.md) |
| 405, 406, 415 | Wrong method, response type or request type |
| 422 | Malformed parameters, failed validation, operation selection or variable coercion, a limit reached before execution, or a subscription without an event stream |
| 500 | Failed transaction or inconsistent schema. After a failed commit the write may still have been applied |

A subscription without an event stream in `Accept` gets 422 and runs nothing. A query from a client that accepts only events is answered as one event.

**A status below 400 does not mean that everything worked.** Clients must look at `errors` too.

## Refused requests

Refused requests list every problem as `{"errors":[{"message":"...","locations":[...],"extensions":{"code":"..."}}]}` with one of [these codes](errors.md#codes). Messages come from `QueryError.message` and name only client input and schema elements. Blood's HTTP server answers damaged, oversized and excess requests itself, in plain text.

[Errors](errors.md#codes) lists the codes. Blood's own answers include 503 with `Retry-After` when the server is full, so clients must also handle a body that is not JSON.

## Persisted queries

- Unknown hashes and endpoints without `expand` or `look_up` answer with status 200, as Apollo Server does. A hash that does not match its text, or a malformed `persistedQuery`, gets 400. A client that accepts only events gets the 200 answers as an event.
- Hashes are 64 lower-case hexadecimal digits. Only documents that pass validation are stored. Trusted documents are never dropped and do not count towards the limits.
- Everything else stays the same. Mutations by hash over GET get 405, `Access` is asked for every request, and `graft.Limits` applies to the text.
- `documentId` from the [persisted documents proposal](https://github.com/graphql/graphql-over-http/pull/264) is not read. In December 2026 it was still an open draft whose text could change.

## Browsers

- Requiring JSON makes browsers send a CORS preflight before a cross-site POST, so another site cannot send a mutation with a plain form.
- GET cannot change anything. Mutations get 405 before access checks or resolvers, and `execute_query` also refuses queries that reach the mutation root through other types. Subscriptions that reach it get 405 before their source opens.
- Responses carry `Cache-Control: no-store` because they depend on the caller.
- The endpoint adds no CORS headers.
