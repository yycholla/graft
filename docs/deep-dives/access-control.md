# Access control

[Control access](../how-to/control-access.md) shows how to write a policy. This page explains what each check protects, and where a gap remains.

## The order of the checks

| Order | Check | Where |
|---|---|---|
| 1 | `Access.select_field` | Before anything runs |
| 2 | `SqlWrite` | Before and inside the statement of a generated write |
| 3 | `SqlAccess.queryable` | Before SQL, for each column in a filter, order or aggregate |
| 4 | `SqlAccess.rows` | Inside every generated statement |
| 5 | `Access.visible` | After loading, for each object |
| 6 | `Access.read_field` | Before the fields of an object are resolved |

The first four keep data in the database. The last two drop data that was already loaded.

## Fields

- `Registry.execute` requires `Access`. After validation and input coercion, it checks every included field with `select_field(owner, field, args)`. The names come from the schema, so aliases cannot bypass the policy. A denial raises `QueryError.Forbidden` before any resolver runs.
- `read_field(owner, field, parent)` checks each parent before batching. Denied parents stay out of the resolver call. The response carries a `Forbidden` field error at the requested path and follows GraphQL null propagation.

For interfaces and unions, `select_field` checks the declared type and each concrete type that applies. `read_field` and resolver batches receive the concrete type.

## Objects

`visible(model, row)` removes hidden objects from lists before resolving descendants. A hidden single object becomes null. Include connection wrappers in visibility rules. This check runs after fetching and cannot secure counts or page boundaries.

## Rows

Generated PostgreSQL routes and the two-model SQL executor also require `SqlAccess`. Return `.Deny` for unknown models, `.All` for unrestricted rows or `.Where { predicate: sql"t.id = $subject::uuid" }` for a bound condition on target table `t`. Use trusted SQL expressions. The adapter combines them with filters and soft-delete checks before counting, paging and loading relationships.

A hidden row counts as missing everywhere: in lists, in `totalCount`, in aggregates, and in [filters on related rows](postgresql-reads.md#filters-on-related-rows).

## Ways around `read_field`

`read_field` hides a value in the response. A client can still learn it if you allow one of these:

- **Filters and sorting.** `filter: { email: { startsWith: "a" } }` tells whether a match exists. Refuse the column in `queryable`.
- **Aggregates.** `min`, `max` and small groups [show stored values](postgresql-aggregates.md#what-totals-reveal).
- **Cursors.** They encode the order values of a row, and clients can decode them. Do not sort by a secret column.
- **Unique indexes.** A `CONFLICT` tells that a value is taken.

## What no check covers

These controls apply to execution. Schema validation still sees registered fields, and SQL projections can fetch private columns. Custom resolvers must scope their own reads, counts and pagination. Raw SQL and `pg_select` bypass these services. Database privileges and PostgreSQL row-level security remain separate safeguards.

- Introspection lists all registered fields, also those that a policy always refuses. See [Introspection](introspection.md#turning-it-off).
- `select_field` runs once per request. For a subscription, `Access` is asked again for each event.

## The two-model adapter

The two-model loader passes only exposed scalar values to row checks. It checks visibility before pagination and parent permissions before loading children. Graft checks access again at completion, so keep policies consistent throughout a request. A denied field fails the entire request in this adapter. Other resolvers use partial responses by default.
