# How a request runs

`registry.execute_operation(document, operation_name, variables_json)` takes a request through these steps:

| Step | Work | If it fails |
|---|---|---|
| 1. Parse | Reads the document | Refused |
| 2. Validate | Checks every operation and fragment against the schema | Refused |
| 3. Select | Picks one operation | Refused |
| 4. Coerce | Converts variables and arguments, and applies defaults | Refused |
| 5. Authorize | Asks `Access.select_field` about every included field | Refused |
| 6. Resolve | Calls resolvers level by level, with `read_field` before and `visible` after each | Field error |
| 7. Complete | Checks results against the schema and writes the response | Field error |

A refused request runs no resolver and raises `QueryError`. After step 5 the client always gets a response, possibly with [field errors](errors.md).

## Which operation runs

- Pass `.None` for a single named or anonymous query. Existing `execute`, `prepare` and `plan` methods do this automatically.
- With multiple queries, omission raises `QueryError.OperationNameRequired`. A supplied name must match exactly, including case. An empty or unknown name raises `QueryError.UnknownOperation`.
- Operation names must be unique. An anonymous operation must be the only operation. Fragments can appear before, between or after queries.

Graft validates the whole document first, including the operations that do not run. Only the selected query uses request variables, runs access checks and invokes resolvers.

## Which fields run

Graft expands fragments and merges selections with the same response key, in the order in which they first occur. A type condition must overlap the enclosing type, and applies only to objects of a matching concrete type.

Fields, named spreads and inline fragments accept `@skip(if: Boolean!)` and `@include(if: Boolean!)` once each. When both are present, a selection runs only when skip is false and include is true. If a nullable variable with a default is sent as null, `@skip` keeps the selection and `@include` drops it. Skipped fields are absent from the result. Skipping every root field returns `{"data":{}}`.

Only included fields reach access checks and resolvers. A field that a client skips costs nothing in the database.

## Variables and coercion

- [Coercion](../../pkg/graft/arguments.blood) checks variable usage and defaults, input fields, required values, signed 32-bit Int bounds, scalar types and nested list nullability. A single value may supply a list. Numeric IDs become strings. Omitted fields can inherit defaults while explicit null remains null at nullable locations.
- Variables must be a JSON object. `1.0` and `1e2` are valid Int variables but not Int literals. Text with half a surrogate pair is refused.
- An explicit null for a defaulted required argument is a field error during execution, not a refusal.
- Interface fields use the defaults of the concrete object, both for access checks and for resolver calls.

`registry.validate(document)?` checks every operation without variables, and fails with the first problem. `registry.check(document)` returns up to 50.

## Batching

Graft resolves one level of the response at a time. For each field it collects all parent objects of that level, and calls `Resolver.batch` once:

```graphql
{ books { title author { name } } }
```

1. `Query.books` is called with one empty root object.
2. `Book.author` is called once, with all books.
3. `name` is an ordinary property, which needs no backend.

So the number of calls follows the shape of the query and not the number of rows. The rules in detail:

- The engine flattens nested lists before resolving child fields and restores list boundaries afterwards. Sibling aliases with the same field and arguments share their raw batch. Each alias projects its own subselection. Separate branches and requests have separate caches. Providers are responsible for batching backend reads and sorting results.
- Fields of an interface or union are batched by concrete type. Graft restores the order of the list.
- `selected` tells a resolver which fields the query reads of the result, so it can skip expensive ones.

Graft batches calls, but a resolver decides what a call costs. One that runs a statement for each parent still runs many statements.

## Null propagation

A field that fails becomes null. If its type is non-null, the enclosing object becomes null instead, and so on until a nullable position:

| Schema | `author` fails for one book |
|---|---|
| `books: [Book!]!`, `author: Writer` | That book has `author: null` |
| `books: [Book!]!`, `author: Writer!` | `data` is null, because nothing on the way up is nullable |
| `books: [Book]!`, `author: Writer!` | That book is null in the list |

Make a field nullable if it can fail on its own, such as one that another service supplies.

- An invalid batch size, a value that does not fit its scalar, and an unexpected null are field errors too.
- NaN and infinity become field errors.
- `execute_atomic` is stricter, and [discards all data](transactions.md) when a mutation has any error.

## Planning ahead

For a loader that needs to see the whole operation before fetching data, use `graft.prepare_execution(move registry, document, operation_name, variables_json)?`. The plan owns the registry and the validated operation. Inspect `plan.selections()` to group reads. Edits to that copy cannot change execution. Keep plans and loaded data local to one request.

Provide a `graft.Resolver` over the loaded data and call `plan.execute()?`. Graft rechecks selection permissions under the active access layer and handles metadata, aliases, response paths, scalar validation and null propagation. Use `plan.execute_strict()?` when a denied read must raise `QueryError.Forbidden`. It accepts only queries. The two-model adapter uses this mode and retains typed SQL and cardinality failures.

Call `plan.execute_atomic()` to run a planned mutation in a [transaction](transactions.md).

`registry.prepare(document, variables_json)?` returns the fields without access checks, and `registry.plan_operation` returns them after `select_field`. Both list parents before children. Parent indices are one-based and zero denotes the operation. A custom executor can read `owner` and `on_types` of each field, and `selection.arguments_for(owner)`.
