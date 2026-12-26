# GraphQL conformance

This page compares Graft with the [September 2025 GraphQL specification](https://spec.graphql.org/September2025/). It covers `pkg/graft` and the response bodies of `pkg/graft_http`. "Conforms" means that every requirement we found in the section was checked with tests or probes. It is not a proof for every input.

## How it was checked

- An audit read sections 2 to 7 and Appendix A clause by clause, and probed the requirements.
- Random documents, variables, schemas and resolver results were compared with graphql-js 16 and 17. Where graphql-js differs from the specification, the specification text decides.
- The regression tests in this repository are named after the sections they cover, mostly in [validate_tests](pkg/graft/validate_tests.blood), [schema_tests](pkg/graft/schema_tests.blood), [introspection_tests](pkg/graft/introspection_tests.blood), [execution_tests](pkg/graft/execution_tests.blood), [subscribe_tests](pkg/graft/subscribe_tests.blood) and [conformance_tests](pkg/graft/conformance_tests.blood). The random comparisons are not part of the repository.

## Status

| Section | Status |
|---|---|
| 2 Language | Conforms for executable documents |
| 3 Type system | Conforms. Schemas are built in code |
| 4 Introspection | Conforms |
| 5 Validation | Conforms, within the request limits |
| 6 Execution | Conforms, except in atomic mode |
| 7 Response | Conforms |

## Deviations

| Section | Specification | Graft |
|---|---|---|
| 6.4.4 | A failed nullable field becomes null and the other fields stay | `execute_atomic` and `respond_atomic` roll back the mutation, return `data: null` and stop. This mode is opt-in |
| 3.5.2 | Float input outside the available precision is an error | Overflow is refused. Values that round, or are too small and round to zero, are accepted, as in graphql-js |
| 7.1.1 | A note suggests writing `errors` before `data` | `data` comes first |

## Not provided

The specification makes these optional.

- Reading SDL, schema extensions and schema coordinates
- `extensions` in responses. Errors do have them, with a [code](docs/deep-dives/errors.md#codes). The HTTP endpoint accepts request `extensions` and ignores them
- An initial value for the root object

## Choices the specification leaves open

- **Limits.** Documents over a [request limit](docs/deep-dives/request-limits.md) are refused even if they are valid. At most 50 validation errors are reported.
- **Root types.** Other types may refer to the mutation or subscription root only with `Schema.allow_root_references`.
- **Result conversion.** Results are not converted between types, so `"5"` is an error for an Int field.
- **Discarded errors.** When a null spreads upwards, errors of other fields that already ran are still reported.
- **Error locations.** An error inside an input value points to its argument, or to the variable's definition.
- **Null conditions.** A null `@skip` condition keeps the selection and a null `@include` condition drops it.

## GraphQL over HTTP

The endpoint follows the [GraphQL over HTTP draft](https://graphql.github.io/graphql-over-http/draft/) as read in December 2026. It meets each requirement on servers that the draft marks as MUST. [Its tests](pkg/graft_http/conformance_tests.blood) name the requirement they cover. Two recommendations are read narrowly:

- Clients that accept only `application/json` get 200, not 294, for a partial result.
- Invalid JSON in the `variables` parameter of a GET request gets 400, not 422.

Subscriptions over HTTP are outside the draft. `serve_streams` sends them as Server-Sent Events in the distinct connections mode of the [GraphQL over SSE protocol](https://github.com/enisdenjo/graphql-sse/blob/master/PROTOCOL.md). [Its tests](pkg/graft_http/stream_tests.blood) use real sockets, and the `graphql-sse` client was checked by hand in December 2026. The single connection mode is not provided. `serve_sockets` also speaks the [`graphql-transport-ws` protocol](https://github.com/enisdenjo/graphql-ws/blob/master/PROTOCOL.md), tested in the same way. Without an event stream the endpoint answers a subscription with 422 and runs nothing.
