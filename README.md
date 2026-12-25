# ![Graft](site/public/card.png)

Graft is a GraphQL library for Blood 0.0.22. It implements queries, mutations and subscriptions from the September 2025 specification. The core uses only the standard library. Applications provide resolvers and access policies through Blood services.

| Directory | Purpose |
|---|---|
| [pkg/graft](pkg/graft/) | Schema registry, derives, parsing, input coercion, access checks and batched execution |
| [pkg/graphed](pkg/graphed/) | SQL adapters, PostgreSQL graph generation and two-model example |
| [pkg/graphed_pg](pkg/graphed_pg/) | PostgreSQL `LISTEN` connection that feeds subscriptions |
| [pkg/graft_http](pkg/graft_http/) | GraphQL over HTTP endpoint for Blood's `http` server |
| [pkg/graft_observe](pkg/graft_observe/) | Slow log and Prometheus metrics |
| [pkg/graft_explorer](pkg/graft_explorer/) | The explorer's logic, with its [HTTP client](pkg/graft_explorer_remote/) and [window](pkg/graft_explorer_window/) in packages of their own |
| [apps/explorer](apps/explorer/) | A desktop window for browsing a schema, building requests and running them |
| [examples/server](examples/server/main.blood) | A runnable authenticated HTTP server |
| [examples/notes](examples/notes/main.blood) | A multi-tenant PostgreSQL server with sessions, per-user policies, transactions and live updates |
| [examples/viewer](examples/viewer/main.blood) | A runnable consumer with only `graft` as a dependency |
| [examples/library](examples/library/main.blood) | A program that opens the explorer on its own schema, with no server |
| [apps/gdev](apps/gdev/main.blood) | Local and CI verification |
| [site](site/README.md) | The website, which runs Graft in the browser as WebAssembly |
| [tools](tools/) | Live PostgreSQL checks |

## Getting started

Add `Dep { name: "graft" }` to a workspace member. Use `graft.Registry`, `graft.Resolver` and `graft.Access`. SQL consumers can also depend on `graphed`. The workspace lock includes adapter dependencies. The [core manifest](pkg/graft/package.blood) has no dependencies or capabilities.

```sh
blood pkg fetch
blood run viewer.main
blood run gdev.main -- spec
blood run gdev.main -- core
blood run gdev.main -- verify
```

The [workspace](workspace.blood) pins Blood 0.0.22. Run commands from the repository root. The first fetch populates the dependency cache. For a clean verification run, set `BLOOD_NO_VERDICT_CACHE=1` before running `verify`. See [gdev](apps/gdev/README.md) for the checks. To use Graft independently, copy just `pkg/graft/` outside the workspace and run `blood test` there.

The regression ratchet checks the [workspace test baseline](apps/gdev/tests.txt) during `verify`. After adding tests, run `blood run gdev.main -- ratchet` to record new passing cases. Both commands reject missing test names.

From another project, add the tagged version from this repository. Every package has its own path:

```sh
blood pkg add github:yycholla/graft@v0.0.1 --path pkg/graft
```

For a package with a dot in its name, add the name, such as `--path pkg/graft_http --name graft.http`. If a package needs capabilities, the command prints the `Grant` lines to add to your manifest. Versions before 1.0 can change the API at any time.

## GraphQL conformance

Graft implements the required parts of the [September 2025 GraphQL specification](https://spec.graphql.org/September2025/) for language, type system, introspection, validation, execution and responses. [CONFORMANCE.md](CONFORMANCE.md) lists each area, how it was checked, and every known deviation. The main ones:

- `execute_atomic` and `respond_atomic` return `data: null` when any field of a mutation fails, because the writes were rolled back. The specification would keep the other fields. Use `execute` or `respond` for that behavior.
- Schemas are built in Blood code. Graft prints SDL but does not read it.
- Subscriptions run in the library and over HTTP as [Server-Sent Events](#subscriptions-over-http). There is no WebSocket transport.

Run `blood run gdev.main -- spec` to check the [conformance suite](pkg/graft/conformance_tests.blood) alone. `core` and `verify` run it with the other tests, most of which name the section they cover. No downloads are needed.

## SQLite example

The two-model adapter runs this query against an in-memory fixture.

```graphql
{ authors { name posts { title } } }
```

```json
{
  "data": {
    "authors": [
      {"name": "Ada", "posts": [{"title": "First"}]},
      {"name": "Lin", "posts": [{"title": "Second"}]},
      {"name": "Eve", "posts": []}
    ]
  }
}
```

## Run the integration tests

```sh
blood pkg fetch
blood test
blood show --expanded graphed.Author
```

[The tests](pkg/graphed/lib_tests.blood) create tables, seed data and count SQL calls with `sql.QueryBudgetCtrl.used()`. SQLite is a test dependency. The library accepts a caller-provided `sql.Db`.

## How it works

- [Models and schema](pkg/graphed/lib.blood) combine `@derive(sql.Table, graft.Object)` on Author and Post. Call `graphed.schema()?` to get the schema in GraphQL SDL. The example wrappers select Author and Post. The parser and executor have no model-specific branches.
- [The Object derive](pkg/graft/derive.blood) generates field names, types and accessors in declaration order. Mark a string with `@graft.Object(expose: true)` for `String!` or an i64 with `@graft.Object(id: true)` for `ID!`. Both serialize as JSON strings. Unmarked columns stay out of the API.
- [The parser](pkg/graft/syntax.blood) accepts every executable GraphQL document. [Validation](pkg/graft/validate.blood) rejects invalid documents before any SQL. See [Request limits](#request-limits).
- [The two-model loader](pkg/graphed/execute.blood) supplies batches to the same [Graft engine](pkg/graft/resolver.blood) used by generated PostgreSQL resolvers. It returns JSON from `graphed.execute(source)?` and propagates `graft.QueryError` or `sql.Error` to the caller. Authors are ordered by ID. Aliases share a parent read. Each alias authorizes fields only for its visible page. Relationship loads combine the parent IDs needed by those pages. If posts are selected, the adapter groups them by author ID with one additional query per bind batch. No parents or no posts selection means no child query. Post order is unspecified.

## Scope

This is a library milestone inspired by [Seaography](https://github.com/SeaQL/seaography). The HTTP endpoint covers queries, mutations and event streams, without WebSockets, batching or a schema browser in the web browser. The [explorer](apps/explorer/) is a separate desktop program. The two-model SQL adapter reads complete rows. Applications supply access policies and result-size limits. Use trusted fixtures. The live checks use only a disposable local database. Blood 0.0.22’s PostgreSQL authentication and TLS stack is pre-alpha and unaudited. Do not use it in production.

## General resolver engine

[Registry.execute](pkg/graft/resolver.blood) runs a validated query against a request-scoped `Resolver` service. It supports multiple roots and nested objects, lists and scalar fields. The example below uses a registry with `Query.viewer: String!`.

```blood
priv layer Session(viewer: str): graft.Resolver {
    fn batch(owner: str, field: str, args: std.json.Value, parents: Vec<std.json.Value>, selected: Vec<str>) -> Vec<Result<std.json.Value, graft.Fault>> {
        if owner == "Query" && field == "viewer" {
            return [.Ok(.Str { value: viewer.clone() })]
        }
        graft.properties(field, parents)
    }
}

test "session" {
    let r = graft.Registry.new([graft.ObjectType { name: "Query", fields: [
        graft.describe_field("viewer", "String", true),
    ] }], [])?
    provide { Session("Ada"), graft.Unrestricted } {
        assert r.execute("{ viewer }", "{}")? == r#"{"data":{"viewer":"Ada"}}"#
    }
}
```

- Supply authenticated context through the layer. The engine calls `batch` with the owner type, schema field name, coerced arguments and all parent objects for that selection. Query roots receive one empty object. Return one result per parent in the original order. A provider may use SQL, another service or in-memory data. The [SQL example](pkg/graphed/resolver_tests.blood) groups posts with `sql.load_many`.
- `selected` names what the query reads of the result: the fields below this one, such as `author`, and the fields below those, such as `author.name`. Use it to skip expensive values, or ignore it. A layer that wraps another resolver passes it on, and one that caches results across requests needs it in the cache key.
- The engine flattens nested lists before resolving child fields and restores list boundaries afterwards. Sibling aliases with the same field and arguments share their raw batch. Each alias projects its own subselection. Separate branches and requests have separate caches. Providers are responsible for batching backend reads and sorting results.
- Use `properties` only for trusted JSON-backed fields. It looks up the requested property on each parent. Hidden join keys can stay on the parent object. Only registered selections appear in responses.
- A provider's `.Err(graft.fault(code, message))` becomes a public error with an alias-aware response path including array indices. Return safe messages, and see [Error codes](#error-codes). Invalid batch sizes, scalar mismatches and unexpected nulls produce field errors. A failed non-null field nulls its enclosing object or list until it reaches a nullable boundary. Requests that fail before execution raise `QueryError` instead.
- Execution errors carry `path` and `locations`, with at most 16 locations each.
- To fail one item of a list, return `Vec<Result<T, E>>` from a typed resolver, or put `graft.failed(error)` in the list. Backend JSON cannot imitate that value.
- NaN and infinity become field errors.

## Error codes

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
| `PERSISTED_QUERY_NOT_SUPPORTED` | `PERSISTED_QUERY_NOT_SUPPORTED` | The endpoint does not look up [persisted queries](#persisted-queries) |
| `PERSISTED_QUERY_NOT_IN_LIST` | `PERSISTED_QUERY_NOT_IN_LIST` | The endpoint runs only listed documents |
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

Implement `graft.Failure` for the error type of a service to choose its codes. They can be your own:

```blood
@derive(Copy)
priv enum ShelfError { Missing, Taken }

impl graft.Failure for ShelfError {
    fn fault(error: ShelfError) -> graft.Fault {
        match error {
            .Missing => graft.fault(graft.NOT_FOUND, "No such book"),
            .Taken => graft.fault("BOOK_TAKEN", "Someone has this book"),
        }
    }
}

@derive(graft.Query)
priv service Shelf {
    fn book(input: BookId) -> Result<Option<Book>, ShelfError>
}
```

- `Result<T, graft.Fault>` works without a type of your own, and `Result<T, str>` gives `APPLICATION_ERROR`.
- `QueryError.code` and `RequestError.code` give the code of a refused request. A bad value in a variable is `BAD_USER_INPUT`, and the same value written in the document is `GRAPHQL_VALIDATION_FAILED`.
- Codes count towards the response size limit.

The [tests](pkg/graft/faults_tests.blood) cover each way to choose a code.

## Request limits

`graft.Limits` bounds each request. Set it with `registry.with_limits(...)`, `Schema.limits` or `QueryOptions.limits`.

| Limit | Default | Bounds |
|---|---|---|
| `document_bytes` | 65,536 | Query text |
| `variable_bytes` | 1 MiB | Variables as JSON |
| `selections` | 1,000 | Fields, spreads and inline fragments written in the document |
| `depth` | 32 | Nesting of selections, values and list types, including fragment spreads |
| `fields` | 1,000 | Fields of the selected operation after fragments expand. Introspection has an equal separate allowance |
| `values` | 100,000 | Input values after variables are substituted. Long text counts once per 64 bytes, for every use |
| `results` | 100,000 | Resolved fields and list items. Introspection has its own allowance, which grows with the schema |
| `response_bytes` | 8 MiB | Response text, including parts later replaced by null |

- A limit reached before execution refuses the request. One reached during execution turns the current field into null with one error, and no further resolver runs. Results of earlier writes stay in the response.
- Keep `response_bytes` below the HTTP server's own reply limit. Blood's worker server drops replies over 16 MiB, which would hide the result of a mutation. Schemas with more than about 1,200 types may need a higher value for full introspection.
- These limits do not bound database work. For SQL, also use `sql.QueryBudget` and a statement timeout, as the [notes server](examples/notes/main.blood) does.

## Introspection

[Schema discovery](pkg/graft/introspection.blood) runs through the normal registry and resolver engine. Metadata-only queries make no application resolver calls or database reads. `Access.visible` is not asked about introspection types. Use `__typename` on any object, including nested results. Use `__schema` and `__type(name: String!)` on the query root.

```graphql
query Inspect($name: String!) {
  __schema {
    queryType { name }
    directives { name locations }
  }
  __type(name: $name) {
    kind
    fields(includeDeprecated: true) {
      name
      args { name defaultValue }
      type { kind name ofType { kind name } }
    }
  }
}
```

Try `{"name":"Author"}` with the SQLite fixture. Unknown type names return null. Follow `ofType` through each list and non-null wrapper to reach the named type. Defaults use GraphQL literal syntax. Implicit meta-fields stay out of ordinary field lists and SDL. Custom scalars can publish a specification URL. Descriptions, deprecations, `@oneOf` and custom directives appear when the [schema declares them](#descriptions-deprecation-and-directives).

**Access policy.** Schema discovery lists registered fields, including ones that a policy might deny when reading data. It excludes storage-only columns. To disable discovery, deny `__schema` and `__type` in `Access.select_field`. Allow `__typename` separately as needed. Allowlist policies that permit discovery must also handle the introspection object types in field and visibility checks.

**Root names.** Use `Registry.with_query_root("Catalog", types, scalars, inputs)?` with an object named `Catalog`, or annotate the generated graph struct with `@PgGraph(query: "Catalog")`. Access checks, resolver dispatch, type conditions, SDL and introspection use that name.

## Selecting a query

A document can contain named queries, mutations and shared fragments. Pass the GraphQL request's `operationName` separately from its variables. For the two-model SQLite fixture, the following call returns only the first author's name.

```blood
let document = r#"
    query Names($n: Int!) { authors(limit: $n) { ...Label } }
    query Articles { authors { ...Label posts { title } } }
    fragment Label on Author { name }
"#
let result = graphed.execute_operation(document, .Some("Names"), r#"{"n":1}"#)?
```

Use `registry.execute_operation(document, operation_name, variables_json)?` with a custom resolver or generated PostgreSQL routes. The same arguments work with `prepare_operation` for coerced fields and `plan_operation` for an authorized plan. The generic two-model entry point is `graphed.execute_for_operation<Parent, Child>`.

- Pass `.None` for a single named or anonymous query. Existing `execute`, `prepare` and `plan` methods do this automatically.
- With multiple queries, omission raises `QueryError.OperationNameRequired`. A supplied name must match exactly, including case. An empty or unknown name raises `QueryError.UnknownOperation`.
- Operation names must be unique. An anonymous operation must be the only operation. Fragments can appear before, between or after queries.
- Graft validates the whole document first. Each query must declare all variables used by its fragments. Only the selected query uses request variables, runs access checks and invokes resolvers.

## Fragments and conditional selections

Use named fragments to share a selection and inline fragments to conditionally include a group. This example runs against the SQLite schema with `graphed.execute_with`.

```graphql
query Directory($withPosts: Boolean!, $hideId: Boolean = false) {
  authors {
    ...AuthorInfo
    ... on Author @include(if: $withPosts) {
      posts { title }
    }
  }
}

fragment AuthorInfo on Author {
  id @skip(if: $hideId)
  name
}
```

With `{"withPosts":false,"hideId":true}`, the response contains only author names and the adapter skips the posts query. Pass variables to the operation, including those referenced inside fragments. Definitions may precede or follow the query. A type condition must overlap the enclosing type. At execution it must match the concrete object. An inline fragment can omit its type condition.

Fields, named spreads and inline fragments accept `@skip(if: Boolean!)` and `@include(if: Boolean!)` once each. When both are present, a selection runs only when skip is false and include is true. If a nullable variable with a default is sent as null, `@skip` keeps the selection and `@include` drops it. Skipped fields are absent from the result. Skipping every root field returns `{"data":{}}`.

Graft validates all branches, including conflicts, fragment cycles and variable references. It then merges included selections in first-occurrence order. Only included fields reach access checks and resolvers. See the [conformance cases](pkg/graft/conformance_tests.blood) and [SQL read tests](pkg/graphed/lib_tests.blood).

## Interfaces, unions and runtime types

An interface declares fields shared by its implementors. A union lists concrete object types. Select `__typename` directly on a union and use fragments for the other fields.

```graphql
query Search {
  hits {
    __typename
    ... on Named { label }
    ... on Book { detail: isbn }
    ... on Writer { detail: bio }
  }
}
```

Register interfaces using the same field descriptors as objects. Declare implementations on each object and list the union members explicitly.

```blood
let label = graft.describe_field("label", "String", true)
let named = graft.ObjectType { name: "Named", fields: [label.clone()] }
let book = graft.ObjectType { name: "Book", interfaces: ["Named"], fields: [
    label.clone(), graft.describe_field("isbn", "String", false),
] }
let writer = graft.ObjectType { name: "Writer", interfaces: ["Named"], fields: [
    label, graft.describe_field("bio", "String", false),
] }
let hit = graft.UnionType { name: "Hit", members: ["Book", "Writer"] }
let root = graft.ObjectType { name: "Query", fields: [
    graft.Field { name: "hits", ty: graft.TypeRef { name: "Hit" }.list(true) },
] }
let registry = graft.Registry.with_abstract([root, book, writer], [named], [hit])?
```

For custom roots, codecs, enums or input objects, use `Registry.with_types(query_root, objects, codecs, enums, inputs, interfaces, unions)`. [Registration](pkg/graft/abstract.blood) checks return type covariance, argument compatibility and explicit implementation of inherited interfaces. SDL and introspection report these relationships.

The default `Resolver.resolve_type` reads a string `__typename` from each returned abstract object, even if the client omits that field. A resolver layer can override `fn resolve_type(abstract_name: str, row: std.json.Value) -> Option<str>` to map its own discriminator. Return the registered concrete name. Missing or invalid names produce a field error at the response path and follow ordinary null propagation.

Graft batches matching selections by concrete type and restores list order. `select_field` checks the declared selection owner and each applicable concrete owner before execution. Visibility checks use the declared result type and concrete type. Per-row field checks and resolver batches receive the concrete owner. Custom plan consumers can inspect `owner` and `on_types` on each field. See [the mixed library example](pkg/graft/conformance_tests.blood).

## Request access policies

[graft.Access](pkg/graft/access.blood) and [graphed.SqlAccess](pkg/graphed/access.blood) are Blood services. Capture the authenticated identity in a request layer. Never take it from GraphQL variables. Execution requires an explicit provider. Use `graft.Unrestricted` for the core or `graphed.Unrestricted` for both services only for public data or trusted fixtures.

- `Registry.execute` requires `Access`. After validation and input coercion, it checks every included field with `select_field(owner, field, args)`. The names come from the schema, so aliases cannot bypass the policy. A denial raises `QueryError.Forbidden` before any resolver runs.
- `read_field(owner, field, parent)` checks each parent before batching. Denied parents stay out of the resolver call. The response carries a `Forbidden` field error at the requested path and follows GraphQL null propagation.
- `visible(model, row)` removes hidden objects from lists before resolving descendants. A hidden single object becomes null. Include connection wrappers in visibility rules. This check runs after fetching and cannot secure counts or page boundaries.
- Generated PostgreSQL routes and the two-model SQL executor also require `SqlAccess`. Return `.Deny` for unknown models, `.All` for unrestricted rows or `.Where { predicate: sql"t.id = $subject::uuid" }` for a bound condition on target table `t`. Use trusted SQL expressions. The adapter combines them with filters and soft-delete checks before counting, paging and loading relationships.
- The two-model loader passes only exposed scalar values to row checks. It checks visibility before pagination and parent permissions before loading children. Graft checks access again at completion, so keep policies consistent throughout a request. A denied field fails the entire request in this adapter. Other resolvers use partial responses by default.

See [MemberPolicy](examples/notes/main.blood) for a policy that keeps members inside their own tenant, and [DirectoryAccess](pkg/graft/access_tests.blood) for per-record contact visibility.

These controls apply to execution. Schema validation still sees registered fields, and SQL projections can fetch private columns. Custom resolvers must scope their own reads, counts and pagination. Raw SQL and `pg_select` bypass these services. Database privileges and PostgreSQL row-level security remain separate safeguards.

## Output types and schema registry

[Registry](pkg/graft/registry.blood) owns a validated set of object definitions and custom scalar names. Its query root defaults to `Query`. References resolve after all types are registered, so a field can refer to a later object or back to its own type. Construction rejects invalid and reserved names, duplicate definitions, empty objects, missing types and a missing query root.

```blood
let registry = registry_for<Author, Post>()?
let sdl = registry.sdl()
let posts = registry.field("Author", "posts")
registry.validate("{ authors { name posts { title } } }")?
```

Use `Registry.new(objects, custom_scalars)?` for independent schemas. [Registry tests](pkg/graft/registry_tests.blood) show multiple root fields, nullable objects and recursion. `TypeRef` starts with a nullable named type. Set `required: true` for a non-null leaf. Each `.list(required)` adds a wrapper, so `TypeRef { name: "User" }.list(true).list(false)` renders as `[[User]!]`. Both selection validation and SDL generation read the same definitions. Validation checks field existence and whether each selection needs a subselection.

### Descriptions, deprecation and directives

`Registry.build` takes a `graft.Schema` with everything a schema can declare. `Directory.schema_parts()?` returns that value for a derived service, so you can extend it.

```blood
let schema = Directory.schema_parts()?
schema.description = .Some("The staff directory")
schema.directives.push(graft.DirectiveDef { name: "trace", locations: ["QUERY", "FIELD"] })
let registry = graft.Registry.build(move schema)?
```

- Write `@graft.Object(expose: true, description: "...", deprecated: "...")` on a field. `InputType`, `Arguments` and `Enum` accept the same attributes, as do `@graft.field`, `@graft.mutation` and `@graft.subscription`.
- `///` comments stay private. Put `docs: true` on a type, as in `@graft.Object(docs: true)`, to publish the comments of that type and its exposed members.
- Graft validates custom directives and lists them in introspection. They do not change execution.
- By default no type may refer to the mutation or subscription root, so a query can never reach a write. `Schema.allow_root_references` turns that rule off. `execute_query`, which the HTTP endpoint uses for GET, still refuses such selections.

| Blood field | Annotation | GraphQL output |
|---|---|---|
| str | `@graft.Object(expose: true)` | String! |
| bool | `@graft.Object(expose: true)` | Boolean! |
| i32 | `@graft.Object(expose: true)` | Int! |
| f64 | `@graft.Object(expose: true)` | Float! |
| i64 | `@graft.Object(id: true)` | ID! serialized as a string |
| str | `@graft.Object(scalar: "UUID")` | UUID! serialized as a string |

Wrap these fields in `Option` for nullable values. The derive omits unmarked fields and refuses unsupported exposed types at compile time. A custom scalar mapping names a schema type. Register a codec to enforce the format. The registry validates object and field relationships when constructed.

## Mutations

Mark each write operation on a `@derive(graft.Query)` service with `@graft.mutation`. Keep at least one query operation. The [SQLite tests](pkg/graphed/transaction_tests.blood) show typed writes and batched receipt fields.

```blood
@derive(graft.Arguments)
priv struct NewName { pub name: str }

@derive(graft.Query)
priv service Names {
    fn size() -> i32
    @graft.mutation
    fn append(input: NewName) -> Result<Option<str>, str>
}
```

This registers `size: Int!` on `Query` and `append(name: String!): String` on `Mutation`. Use `@graft.mutation(name: "createName")` to rename a write, or `@graft.Query(mutation_root: "Write")` to rename the root. Schemas without writes report a null `__schema.mutationType`. Manual schemas can supply a distinct concrete mutation root to `Registry.with_roots`. Graft reserves that type for top-level writes and rejects routes that could expose it through a query.

```graphql
mutation Add($name: String!) {
  first: append(name: $name)
  second: append(name: "Lin")
}
```

Graft validates the document, selects the operation, binds variables and checks selection permissions before dispatch. Use the mutation root's schema name in your access policy. Each top-level response key runs in selection order, including completion of its nested fields. Merged occurrences of the same key run once. Different aliases always execute separately, even when their arguments match.

### Choosing a transaction boundary

- `execute` and `execute_operation` run serially without opening a transaction. A nullable error allows later writes to continue. An error that nulls the root stops later writes. Earlier writes can persist.
- `execute_atomic(document, operation_name, variables_json)` requires a request-scoped `graft.Transaction` provider. Prepared plans also support `plan.execute_atomic()`. Queries and operations with no selected writes skip the transaction. A mutation starts one transaction and finishes it only after successful response completion. A field error stops later writes, cancels the transaction and returns `data: null` with the original error paths. Engine errors also trigger cancellation. A failed start, finish or cancellation raises `QueryError.TransactionFailed`. A failed finish triggers a cleanup attempt. A failed commit may still have been applied, so verify the outcome before retrying.

With an existing `sql.Db` and a `graft.Access` policy, install the transaction layer **before** the application service so that the service captures the transactional database. The generated routes then call that service.

```blood
let registry = Names.schema()?
provide { graphed.SqlTransaction, Names.Database, Names.Routes } {
    registry.execute_atomic(document, .Some("Add"), variables_json)?
}
```

Use one `graphed.SqlTransaction` instance per request. It routes ordinary SQL statements and batches through the active handle and blocks commit after a failed database call. Outside the transaction it uses Blood's `sql.ReadOnly` layer. Use parameterized SQL helpers and trusted statements. Scripts, explicit handles, nested transactions and savepoints are unsupported in this layer. Only resources participating in the transaction can roll back. External calls, in-memory updates and writes through a separately captured database remain the application's responsibility.

Generated PostgreSQL graphs expose writes only where you declare them. See [Generated PostgreSQL writes](#generated-postgresql-writes). The two-model adapter has no automatic writes.

## Subscriptions

Mark a stream on a `@derive(graft.Query)` service with `@graft.subscription`. It returns a `graft.Stream<T>`, whose id your event source chooses.

```blood
@derive(graft.Query)
priv service Rooms {
    fn ok() -> bool
    @graft.subscription(name: "said")
    fn listen(input: RoomArgs) -> Result<graft.Stream<Message>, str>
}

let s = registry.subscribe(document, operation_name, variables_json)?
defer { graft.Subscription.cancel(move s) }
match s.next() {
    .Response { body } => send(body),
    .Failed { fault } => stop(fault.message),
    .Waiting | .Done => (),
}
```

- Implement `graft.EventFeed` to supply events and close streams. Its `next` waits for an event. When there is none, return `Waiting` at least about once a second, because nothing can cancel a call that waits.
- Build each event with `graft.event("said", message)`, using the GraphQL field name. Provide the generated `Rooms.Streams` and `Rooms.Routes` layers. Hand-built schemas implement `graft.EventSource` instead.
- Every event runs the whole selection and gives a complete response. An error in one event does not end the stream.
- `cancel` closes the source. The compiler requires it on every path, and the source closes exactly once.
- `Access` is asked before the source opens and again for each event, so revoked access stops the data.
- `run_subscription` sends every response to a `graft.EventSink` until the stream ends or the sink returns false.
- `subscribe` fails with a `RequestError`. Send `graft.refusal([error])` to the client. See the [tests](pkg/graft/subscribe_tests.blood).

[`graft.Topics`](pkg/graft/topics.blood) is an in-memory source for one server process. Mutations call `Topics.publish(topic, value)`, and a feed forwards `next` and `close` to it after `Topics.listen(topic)`.

- Build topic names from trusted values, such as the caller's tenant.
- Publish after a write is committed. An event published inside a transaction is sent even if the transaction rolls back.
- A subscriber may have 100 events waiting. One that falls further behind gets those events, and then its stream fails.
- `Topics.interrupt()` ends every stream as `Interrupted`. Call it when events may have been missed. Over HTTP the stream then ends without `complete`, so the client subscribes again.
- Events do not reach other server processes and are lost on a restart. [PostgreSQL notifications](#live-postgresql-updates) reach every process. For another broker, publish its messages to `Topics` in the same way.

## Preloading batches

For a loader that needs to see the whole operation before fetching data, use `graft.prepare_execution(move registry, document, operation_name, variables_json)?`. The plan owns the registry and the validated operation. Inspect `plan.selections()` to group reads. Edits to that copy cannot change execution. Keep plans and loaded data local to one request.

Provide a `graft.Resolver` over the loaded data and call `plan.execute()?`. Graft rechecks selection permissions under the active access layer and handles metadata, aliases, response paths, scalar validation and null propagation. Use `plan.execute_strict()?` when a denied read must raise `QueryError.Forbidden`. It accepts only queries. The two-model adapter uses this mode and retains typed SQL and cardinality failures.

## Resolver arguments

`Registry.execute` validates the document and variables before dispatch. Interface fields use concrete object defaults for both concrete authorization and resolver calls. Custom executors can read `selection.arguments_for(owner)` from an authorized plan. The static arguments remain available as `selection.args`. Planning APIs fail on invalid bindings because they return no response data.

### Typed resolver fields

Use a dedicated `Arguments` record for the parameters of one field. Every member becomes an argument. Output models still require an explicit exposure annotation. The [viewer example](examples/viewer/main.blood) uses these declarations.

```blood
@derive(Copy, graft.Arguments)
priv struct Lookup {
    @graft.Arguments(id: true) pub id: i64,
}

@derive(graft.Object)
priv struct Viewer {
    @graft.Object(id: true) pub id: i64,
    @graft.Object(expose: true) pub name: str,
    pub internal_note: str,
}
```

### Generated registration and dispatch

Put `@derive(graft.Query)` on a dedicated Blood service. Each operation becomes a GraphQL field. Keep internal operations on a separate service. The [viewer](examples/viewer/main.blood) uses the following service and request-scoped implementation.

```blood
@derive(graft.Query)
priv service Directory {
    fn viewer() -> str
    fn person(input: Lookup) -> Option<Viewer>
}

priv layer Directory.Session(name: str): Directory {
    fn viewer() -> str { name.clone() }
    fn person(input: Lookup) -> Option<Viewer> {
        .Some(Viewer { id: input.id, name: name.clone(), internal_note: "private" })
    }
}
```

`Directory.schema()?` builds the registry with `viewer: String!`, `person(id: ID!): Viewer` and the projected `Viewer` type. The generated `Directory.Routes` layer implements `graft.Resolver`. Supply the access policy and service implementation for each request.

```blood
let r = Directory.schema()?
provide { graft.Unrestricted, Directory.Session("Ada"), Directory.Routes } {
    r.execute("{person(id:7){name}}", "{}")?
}
```

- Root operations take zero parameters or one read-only `Arguments` record. Add `@graft.Query(root: "Catalog")` to the service to rename the root. Use `@graft.field(name: "people")` on an operation to rename its field.
- Use `str`, `bool`, `i32`, `f64`, derived objects or derived enums as results. `Option` makes its position nullable and `Vec` adds a list. `Option<Vec<Option<Viewer>>>` becomes `[Viewer]`. For custom scalar mappings on models or arguments, pass `graft.QueryOptions { codecs: [code] }` to `Directory.schema_with`.
- Handle application failures inside the service layer and return `Result<T, E>` for a public field error, where `E` is `str`, `graft.Fault` or a type with [its own codes](#error-codes). The message reaches the client. Generated operations cannot declare `fails`.
- For a computed field, declare an operation such as `@graft.field(owner: "Viewer", name: "friends") fn friends(keys: Vec<ViewerKey>) -> Vec<Vec<Viewer>>`. Derive `Arguments` on `ViewerKey` using fields present in the public parent projection. An optional second parameter carries field arguments. Return one result per valid, authorized key in order. The outer vector represents the batch and the inner vector represents the GraphQL list. See the [generated resolver tests](pkg/graft/query_tests.blood).
- Registration collects returned objects before linking fields. It rejects missing owners, duplicate field names and collisions with projected properties. Ordinary projected properties resolve automatically. Use the manual resolver API for abstract types and custom runtime type resolution.

### Manual resolver helpers

Add `graft.object_field<Viewer>("person", false).with_args<Lookup>()` to the query root and register `Viewer.description()`. This declares `person(id: ID!): Viewer`. Inside a resolver layer with a captured `viewer` string, handle the root and delegate ordinary properties to Graft.

```blood
if owner == "Query" && field == "person" {
    return graft.object_batch<Lookup, Viewer, str>(args, parents) { input, _parents =>
        [.Ok(Viewer { id: input.id, name: viewer.clone(), internal_note: "private" })]
    }
}
graft.properties(field, parents)
```

- `Lookup.arguments()` produces the schema arguments. `Lookup.bind(args)?` reads coerced values, including defaults. Use `str` with `id: true` for opaque IDs. An `i64` ID must fit a signed decimal integer. A failed binding in a batch returns a field error and skips the callback.
- `Option<T>` maps both omission and explicit null to `.None`. A field with a default, such as `pub first: Option<i32> = .Some(20)`, keeps it when the client omits the argument. Such defaults do not appear in the schema. Use the raw argument object when those cases need different behavior. `Vec<T>` and `Option` can nest in arguments and derived input objects. For example, `Vec<Option<Vec<i32>>>` maps to `[[Int!]]!`.
- `graft.related_batch<Args, ParentKey, Output, E>` binds a second `Arguments` record against each authorized parent. Return one result per valid key in order. Invalid keys stay out of the callback and get individual errors. See the [batch tests](pkg/graft/typed_tests.blood).
- `Viewer.project(row)` and `graft.project_list(rows)` include only marked fields and stringify numeric IDs. Neither requires the entire model to implement `std.Json`. Primitive arguments and common output fields convert directly. Enums, custom numeric arguments and some output values still use JSON conversion.

For existing JSON-backed resolvers, use `graft.decode_args<PageArgs>(args)?` inside a fallible helper to decode coerced arguments into a Blood type deriving `std.Json`. Return `graft.resolved(value)` for a typed result. These helpers round-trip through JSON. `resolved` reports NaN and infinity as errors except inside an `Option`, and it cannot carry `graft.failed`. Only serialize fields appropriate for the resolver boundary.

## Custom scalars and enums

Use [ScalarCodec and EnumType](pkg/graft/leaves.blood) to define leaf types. The example registers a priority enum and a string scalar accepting nonempty values.

```blood
@derive(Copy, graft.Enum, std.Json)
pub enum Priority { LOW, HIGH }

priv fn nonempty(v: std.json.Value) -> Option<std.json.Value> from {} {
    if v is .Str { value } && !value.is_empty() { return .Some(v.clone()) }
    .None
}

priv fn ticket_schema() -> graft.Registry fails { graft.SchemaError } {
    let label = graft.ScalarCodec { name: "Label", parse: nonempty, serialize: nonempty }
    let query = graft.ObjectType { name: "Query", fields: [
        graft.Field { name: "label", ty: graft.TypeRef { name: "Label" }, args: [
            graft.Input { name: "priority", ty: graft.TypeRef { name: "Priority", required: true } },
        ] },
    ] }
    graft.Registry.with_leaves("Query", [query], [label], [Priority.enum_type()], [])?
}
```

- Write `{ label(priority: HIGH) }` in GraphQL. For a variable of type `Priority!`, send `{"priority":"HIGH"}` as JSON. A quoted GraphQL literal or an unregistered value fails validation. Resolvers receive and return enum names as JSON strings. Names are case-sensitive.
- `@derive(graft.Enum)` accepts public unit variants. Pair it with `std.Json` if an output model exposes it. On an exposed enum field, the object and input derives infer the enum name. The registry collects variants from derived fields and rejects conflicting definitions. For manual fields, register `Priority.enum_type()` once, or construct `graft.EnumType` with a name and ordered string values.
- `parse` converts external input to the resolver representation. `serialize` converts resolver results to response values. Use pure named functions taking and returning JSON values, including lists and objects. Return `.None` to reject a value. Graft handles lists and nullability. Invalid documents and variable values prevent execution. An explicit null variable supplied to a defaulted required argument produces a field error during execution. Invalid outputs follow field error and null propagation rules.
- Set `specified_by_url` on a codec to publish `@specifiedBy` in SDL and `specifiedByURL` in introspection. Schema defaults use external JSON values. Enum defaults render without quotes, including inside input objects and lists.
- Existing name-only scalar registrations use `ScalarCodec.string`. For generated PostgreSQL graphs use `TicketGraph.pg_schema_with([code], [Priority.enum_type()])?`. Generated graphs require a codec for non-string custom scalars. A string-backed mapping defaults to a string codec, so register its enum explicitly when storing enum names in a `str` column. Graft validates the two-model adapter’s projected scalars during result completion.

See the [conformance cases](pkg/graft/conformance_tests.blood) for distinct input and output conversions and the [generated PostgreSQL test](pkg/graphed/pg_graph_tests.blood) for a numeric ID formatted by a codec.

## Arguments, input objects and variables

Use `execute_with(source, variables_json)?` for the example models, or `execute_for_with<Parent, Child>(source, variables_json)?` for a different pair. The original execution functions supply an empty variables object.

```blood
let query = r#"query Page($n: Int! = 5, $start: Int!) { authors(limit: $n, offset: $start) { name } }"#
let response = graphed.execute_with(query, r#"{"start":1}"#)?
```

List roots accept nullable Int arguments `limit` and `offset`. Omission and null use all remaining rows and offset zero. Negative values fail before SQL. Zero limit returns an empty page. Each alias has its own window over shared rows. Pagination is currently applied in memory after loading and does not reduce the database read size. For a single root marked `@Link(connection: "departments")`, the window applies to the child list and leaves metadata such as totalCount unchanged. Stable pagination requires a deterministic child ordering, which the generic loader does not guarantee.

For independent schemas, define arguments with `Field.args` and register input objects via `Registry.with_inputs(objects, custom_scalars, inputs)?`. An input definition has a name, TypeRef and optional JSON fallback. Define nested objects and lists through these descriptors. Scalar input fields can also be derived independently of output fields.

```blood
@derive(graft.InputType)
pub struct UserFilter {
    @graft.InputType(expose: true) pub isActive: bool,
}
```

Register `UserFilter.input_type()` and refer to it with `TypeRef { name: "UserFilter" }`. See [the complete registry example](pkg/graft/input_tests.blood). An `InputType` can be a field of an `Arguments` record or of another `InputType`, including itself through `Vec` or `Box`, and then binds to the Blood struct. Pass each one in `QueryOptions.inputs`.

- An unexposed member needs a default or an `Option` type, because clients cannot set it.
- `@graft.InputType(one_of: true)` on the struct requires exactly one member that is not null. Every exposed member must be an `Option`.

- `registry.validate(document)?` checks every operation without requiring runtime variables or a selection. It fails with the first problem.
- `registry.check(document)` returns up to 50 problems with locations. `registry.check_request(document, operation_name, variables_json)` adds operation selection and variables. `graft.refusal(problems)` renders them as a response.
- `registry.prepare(document, variables_json)?` returns fields in parent-first order with coerced JSON arguments. Parent indices are one-based and zero denotes the operation. Custom resolvers can consume this plan. The SQL executor only implements the pagination arguments above.
- [Coercion](pkg/graft/arguments.blood) checks variable usage and defaults, input fields, required values, signed 32-bit Int bounds, scalar types and nested list nullability. A single value may supply a list. Numeric IDs become strings. Omitted fields can inherit defaults while explicit null remains null at nullable locations.
- Variables must be a JSON object. `1.0` and `1e2` are valid Int variables but not Int literals. Text with half a surrogate pair is refused.

## Two-model SQL relationships

[Link](pkg/graphed/link.blood) derives the GraphQL edge name, cardinality and key accessor. Mark the parent's primary key with `@Link(list: "authors")` and the child's foreign key with `@Link(list: "posts")`. SQL column names come from the derived row metadata, including column overrides. A link does not expose its key as a scalar. Use `@Link(one: "viewer")` for a required single object. Zero rows or multiple rows raise `QueryError.Cardinality`.

Use `schema_for<Parent, Child>()?` and `execute_for<Parent, Child>(query)?` to choose the pair. The SQL executor supports one root edge and one child edge, each a required object or a required list of required objects. Both keys must be i64. Pairing is explicit and does not verify a database foreign-key constraint. Use `Registry.execute` with a provider for other registry graphs. [The second model pair](pkg/graphed/connection_tests.blood) exercises a single connection, a different primary key, a renamed foreign key and a hidden join column.

## HTTP endpoint

The [`graft.http`](pkg/graft_http/endpoint.blood) package answers GraphQL requests inside an ordinary Blood `http.App`. It follows the [GraphQL over HTTP draft](https://graphql.github.io/graphql-over-http/draft/) as read in December 2026. The core `graft` package stays free of dependencies.

```sh
GRAFT_TOKEN=secret blood run server.main
curl http://127.0.0.1:8080/graphql -H 'Authorization: Bearer secret' \
  -H 'Content-Type: application/json' -d '{"query":"{ viewer }"}'
```

Depend on `graft.http` and `http`, copying the capabilities from the [example manifest](examples/server/package.blood) and the `http` grants from the [workspace](workspace.blood). Build the registry once. Authenticate each request, then provide its policy and resolver around `respond`.

```blood
layer Api(registry: graft.Registry): http.App {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } {
        graft.http.routes(mut b, "/graphql", 0, 1)?
    }

    fn handle(mut req: http.Request) -> http.Response {
        if http.unmatched_response(req) is .Some(answer) { return answer }
        let .Some(user) = sign_in(req) else { return http.Response.status_json(401) }
        provide { MemberAccess(user), Directory.Session(user), Directory.Routes } {
            graft.http.respond(registry, req)
        }
    }
}
```

`respond_atomic` also needs a `graft.Transaction` and rolls back a mutation when any field fails. For PostgreSQL, provide `SqlTransaction` as shown in [Write permissions](#write-permissions).

| Request | Behavior |
|---|---|
| POST | Requires `Content-Type: application/json` in UTF-8. Accepts `query`, `operationName`, `variables` and `extensions`. Null means omitted and unknown members are ignored. |
| GET | Takes the same parameters in the query string, with JSON for `variables`. Mutations get `405` before access checks or resolvers. HEAD works like GET without a body. |
| `Accept` | Chooses `application/graphql-response+json` or `application/json` by weight. On a tie, a type listed by name wins over a wildcard, and then the first. Anything else gets `406`. |

| Status | Meaning |
|---|---|
| 200 | Complete result, or a partial result for a client that accepts only `application/json`. Also an unknown hash of a [persisted query](#persisted-queries) |
| 294 | Result with field errors, as the draft recommends for the GraphQL media type |
| 400 | Invalid JSON, Unicode, query string or GraphQL syntax |
| 403 | Refused by `Access.select_field`, or not in the list of [persisted queries](#persisted-queries) |
| 405, 406, 415 | Wrong method, response type or request type |
| 422 | Malformed parameters, failed validation, operation selection or variable coercion, a limit reached before execution, or a subscription without an event stream |
| 500 | Failed transaction or inconsistent schema. After a failed commit the write may still have been applied |

- Refused requests list every problem as `{"errors":[{"message":"...","locations":[...],"extensions":{"code":"..."}}]}`, with the [codes above](#error-codes). Messages come from `QueryError.message` and name only client input and schema elements. Blood's HTTP server answers damaged, oversized and excess requests itself, in plain text.
- Requiring JSON makes browsers send a CORS preflight before a cross-site POST. The endpoint adds no CORS headers. Use `http.Request.cors_preflight` and `apply_cors` if browsers on other origins need access.
- Responses carry `Cache-Control: no-store` because they depend on the caller.
- The HTTP server limits bodies to 1 MiB by default. Graft's limits on documents, variables and execution still apply. Add [limits for each user](#limits-for-each-user), and resolver timeouts in your application.
- `http.serve` binds to loopback. Blood's TLS is unaudited, so terminate HTTPS in a reverse proxy.

### Parallel requests

`http.serve` runs every resolver on its event loop, so a slow one delays all other requests. That suits in-memory resolvers. If resolvers wait for a database or another service, run them on worker threads with [`graft.http.serve`](pkg/graft_http/serve.blood). Wrap the application's `http.App` layer in an `http.WorkerHandler`:

```blood
layer Worker(pool: sql.pg.Pool): http.WorkerHandler
    needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots }
{
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
        let .Ok(registry) = try NotesGraph.pg_schema() else { return .Reply(http.Response.status(500)) }
        provide { sql.pg.Pooled(pool), Api(registry) } { .Reply(http.App.handle(mut req)) }
    }
}
```

Provide it with `std.tasks.PoolTasks` and `graft.http.WorkerEndpoint("/graphql")`, open the signals, bind an `http.BoundServer` and call `serve(move server, workers, signals)`. The [notes server](examples/notes/main.blood) shows the complete setup.

- `http.WorkerConfig.workers` sets the number of threads. `offload.max_in_flight` limits running and waiting requests together. Any more get `503` with `Retry-After` at once, with a plain text body.
- Requests share only what the layer captures, and Blood refuses to compile a capture that is unsafe to share. A `graft.Registry` is refused because its codecs hold function pointers. Build it inside `handle`, and once at startup to report a schema error early. The notes schema takes about 80 microseconds. The cost grows with the schema.
- On a signal the server stops accepting connections and gives open requests `drain_ms` to finish.
- To serve other paths too, write your own `http.Exchange` and register GraphQL with `worker_routes`.
- Workers are shared by all callers, so one caller's slow queries can occupy all of them unless you set [limits for each user](#limits-for-each-user).

[Tests](pkg/graft_http/endpoint_tests.blood) cover the protocol rules and check that damaged requests always get a response. A [socket test](pkg/graft_http/serve_tests.blood) covers slow requests, overload and shutdown.

### Subscriptions over HTTP

[`graft.http.serve_streams`](pkg/graft_http/serve.blood) also runs subscriptions. It sends them as Server-Sent Events in the distinct connections mode of the [GraphQL over SSE protocol](https://github.com/enisdenjo/graphql-sse/blob/master/PROTOCOL.md), one request per subscription. The `graphql-sse` client works with it, as does a browser's `EventSource` with GET.

```sh
curl -NG http://127.0.0.1:8080/graphql --data-urlencode 'query=subscription { posted }' \
  -H 'Authorization: Bearer secret' -H 'Accept: text/event-stream'
```

Offer each request to `start`, and implement `graft.http.StreamHandler` beside `http.WorkerHandler`:

```blood
layer Api(token: str): http.WorkerHandler, graft.http.StreamHandler needs { Store, graft.Topics, graft.http.Streams } {
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
        let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
        let .Ok(registry) = try Board.schema() else { return .Reply(http.Response.status(500)) }
        if graft.http.start(registry, meta, req) is .Some(outcome) { return outcome }
        provide { graft.Unrestricted, Board.Session(user), Board.Routes } {
            .Reply(graft.http.respond(registry, req))
        }
    }

    fn stream(meta: http.RequestMeta, req: http.Request, out: graft.http.EventStream) {
        let .Some(user) = sign_in(req, token) else {
            graft.http.Streams.refuse(out, move unauthorized())
            return
        }
        let .Ok(registry) = try Board.schema() else { return }
        provide { graft.Unrestricted, Board.Session(user), Board.Routes, Board.Streams } {
            graft.http.stream(registry, req, out)
        }
    }
}
```

Provide `graft.http.Streams.Threads(graft.http.StreamConfig {})` before it, and `graft.http.StreamEndpoint("/graphql")` in place of `WorkerEndpoint`. The [example server](examples/server/main.blood) shows the complete setup.

- A subscription needs `text/event-stream` by name in `Accept`. Otherwise it gets 422. A query from a client that accepts nothing else is answered as one event.
- Each event is `event: next` with a complete response as its data. `event: complete` ends the stream. Requests refused before the source opens get the ordinary JSON errors and status codes.
- `StreamConfig.streams` limits open subscriptions, 64 by default. The next client gets 503 with Retry-After. **Each open subscription holds a thread**, so this suits hundreds, not thousands. `serve_streams` refuses to start with more threads than Blood allows, which was about 190 for workers and streams together on a 16-core computer.
- Open subscriptions never hold a query worker. A slow client delays only its own stream, which stops taking events while 64 KiB is unread.
- `sign_in` runs once per subscription, so a session that ends later does not end the stream. `Access` is asked again for each event. Look the session up there, or in the step of `stream_with` as the [notes server](examples/notes/main.blood) does, if streams must end with it.
- `stream_with` runs your own step for each event. Use it for layers that must start anew every time, such as `sql.QueryBudget`.
- When a client leaves, its source is closed after `next` returns. When the server stops, streams end without `complete`, and clients reconnect. They miss the events in between.
- An idle stream gets a comment every 15 seconds. Turn off response buffering in your reverse proxy.
- `graphql-sse` also retries refused requests, five times by default. Set its `retryAttempts` if errors should appear at once.
- Browsers open at most six HTTP/1.1 connections to one host, and each subscription uses one. A reverse proxy with HTTP/2 avoids that.
- For your own `http.Exchange`, forward `pull` and `on_close` as `StreamEndpoint` does.

[Socket tests](pkg/graft_http/stream_tests.blood) cover the protocol, slow clients and shutdown. `python3 tools/check-streams.py` drives the example server with thousands of clients that leave at awkward moments.

### Limits for each user

[`graft.http.UserQuota`](pkg/graft_http/quota.blood) keeps one user from taking every worker, stream or statement. Wrap the work of a signed-in user in `limited`, and in `limited_stream` for subscriptions:

```blood
fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
    let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
    let .Ok(registry) = try Board.schema() else { return .Reply(http.Response.status(500)) }
    if graft.http.start(registry, meta, req) is .Some(outcome) { return outcome }
    let answer = graft.http.limited(user) {
        provide { graft.Unrestricted, Board.Session(user), Board.Routes } { graft.http.respond(registry, req) }
    }
    .Reply(answer)
}

fn stream(meta: http.RequestMeta, req: http.Request, out: graft.http.EventStream) {
    // Sign in as before.
    graft.http.limited_stream(user, out) {
        provide { graft.Unrestricted, Board.Session(user), Board.Routes, Board.Streams } { graft.http.stream(registry, req, out) }
    }
}
```

Provide `graft.http.UserQuota.Memory(graft.http.UserLimits {})` once, before the handler.

| `UserLimits` | Default | Limits |
|---|---|---|
| `running` | 4 | Requests of one user that run at once. Keep it below the number of workers. |
| `streams` | 8 | Open subscriptions of one user |
| `per_minute` | 600 | Requests and new subscriptions per minute, on average. 0 turns this off. |
| `burst` | 60 | How many of those may come at once after a pause |
| `users` | 10,000 | Users remembered at a time, which bounds the memory |

- A user over a limit gets `429` with `Retry-After` and the code `RATE_LIMITED`. Refused requests do not count towards the rate.
- Requests are refused, not queued, because a waiting request would hold a worker.
- The user is any text that identifies the caller. Use the account and not the token, or a second session doubles the limits.
- Signing in happens before the limits apply. Limit failed sign-ins in your reverse proxy.
- One request can still be expensive. `graft.Limits` bounds that.
- After a client leaves, its subscription counts until the source notices, usually within a second.
- **Each server process counts for itself.** Implement `UserQuota` over a shared store for limits across processes.

[Tests](pkg/graft_http/quota_tests.blood) cover the counting. [check-server.py](tools/check-server.py) checks that one member of the [notes server](#postgresql-example-server) cannot hold up another.

### Persisted queries

A client can send the SHA-256 of a document instead of its text. [`graft.http.expand`](pkg/graft_http/persisted.blood) looks up the text and returns an ordinary request for `start` and `respond`. Call it after signing in, and use only the request that it returns:

```blood
fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
    let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
    let .Ok(registry) = try Board.schema() else { return .Reply(http.Response.status(500)) }
    let ready = match graft.http.expand(registry, req, user) {
        .Ok(value) => value,
        .Err(refusal) => return .Reply(refusal),
    }
    if graft.http.start(registry, meta, ready) is .Some(outcome) { return outcome }
    provide { graft.Unrestricted, Board.Session(user), Board.Routes } { .Reply(graft.http.respond(registry, ready)) }
}
```

`StreamHandler.stream` receives the expanded request and needs no change. Add `graft.http.Documents` to the `needs` of the layer, and provide `graft.http.Documents.Memory(config, trusted)` once, before the handler. It has two modes:

- **Automatic persisted queries**, the default, work with Apollo Client's `createPersistedQueryLink`. A client sends `"extensions":{"persistedQuery":{"version":1,"sha256Hash":"..."}}` by POST or GET. An unknown hash gets `PersistedQueryNotFound`, and the client repeats the request with the text, which is then stored. This saves bandwidth and restricts nobody.
- **An allowlist** with `DocumentConfig { strict: true }`. Only the documents in `trusted` run, sent by hash or as exactly the same text. Any other text gets 403, and introspection does too unless it is listed.

Use `graft.http.TrustedDocuments.none()` if there are none. Otherwise load them at startup from a JSON object of the form `{"<sha256>": "<document>"}`. Every hash and document is checked, and `problems` lists everything that is wrong:

```blood
let trusted = graft.http.load_documents(registry, manifest) catch {
    graft.http.ManifestError { problems } => {
        for problem in problems { std.sys.Stdio.eprintln(problem) }
        return 1
    },
}
```

`jq '.operations | map({(.id): .body}) | add'` converts the manifest of Apollo's `generate-persisted-query-manifest`.

| `DocumentConfig` | Default | Limits |
|---|---|---|
| `entries` | 1,000 | Documents stored for clients. 0 stores none. |
| `bytes` | 8 MiB | Their text, plus 512 bytes for each |

- Unknown hashes and endpoints without `expand` answer with status 200, as Apollo Server does. A hash that does not match its text, or a malformed `persistedQuery`, gets 400. A client that accepts only events gets the 200 answers as an event.
- Hashes are 64 lower-case hexadecimal digits. Only documents that pass validation are stored. Trusted documents are never dropped and do not count towards the limits.
- Everything else stays the same. Mutations by hash over GET get 405, `Access` is asked for every request, and `graft.Limits` applies to the text.
- When the store is full, the user with the most documents loses the one that was unused for longest. Documents that two users have used are kept over others until they fill three quarters. So one user cannot push out the documents of others. **Someone with two accounts can**, and so can anyone if you leave out `user`. The cost is one more round trip for each lost document.
- `expand` runs before `limited`, so storing does not count towards the [limits for each user](#limits-for-each-user). Parsing and validating took 7 to 15 microseconds for queries of 158 and 275 bytes, so parsed documents are not cached.
- `expand` copies the request, including its credentials, and the copy is not wiped.
- Each server process has its own store. Implement `graft.http.Documents` over a shared one if clients often meet a different process.
- `documentId` from the [persisted documents proposal](https://github.com/graphql/graphql-over-http/pull/264) is not read. In December 2026 it was still an open draft whose text could change.

[Tests](pkg/graft_http/persisted_tests.blood) cover the handshake, both modes, eviction and subscriptions over sockets.

## Finding slow and failing operations

Graft can report every operation, resolver batch, SQL statement, HTTP response and subscription. Nothing is reported unless you provide the layers, and existing applications need no change.

[`graft.observe`](pkg/graft_observe/) has two consumers. `SlowLog` writes a line to `std.Log` for each slow operation. `Metrics.Memory` counts in memory. Provide them once, around the server:

```blood
provide {
    std.Log.Null, log.Stderr(log.Stderr.Config { format: .Json }),
    graft.observe.Timer,
    graft.observe.Metrics.Memory(graft.observe.MetricsConfig { operations: ["TeamPage"] }),
    graft.observe.SlowLog(graft.observe.SlowLogConfig { threshold_ms: 200 }),
    graft.http.Streams.Threads(graft.http.StreamConfig {}), graft.http.ObservedStreams,
    Worker(pool), graft.http.StreamEndpoint("/graphql"), graft.http.ObservedExchange,
} { .. }
```

Then connect each request, or each event of a subscription:

```blood
provide {
    sql.pg.Pooled(pool), graft.Observation.Request, graphed.ObservedDb,
    MemberPolicy(me), graphed.SqlTransaction, NotesGraph.Routes, graphed.PgResolver, graft.ObservedResolver,
} { graft.http.respond_atomic(registry, req) }
```

- Your worker or app layer must declare `graft.Observer` in its `needs`.
- The order matters, because each layer wraps the ones before it. Put `ObservedDb` directly above the connection, and `ObservedResolver` after all resolver layers.
- A slow log line has the kind, name, outcome and duration of the operation, its error codes, its SQL time and its slowest fields: `Note.length us=240 parents=2 errors=0 sql_us=223/2`. Times are in microseconds, and 2 is the number of statements.
- `graft.observe.Metrics.prometheus()` returns the metrics as text. Serve it from your own `http.Exchange` or `http.App` with the content type `graft.observe.PROMETHEUS`, and keep it from the public. The [notes server](examples/notes/main.blood) serves it at `/metrics` to whoever has a token.
- `ObservedExchange` sees every response, including 429 and the 503 of a full server. Use `ObservedApp` with `http.serve`. `ObservedStreams` reports subscriptions that open, close or are refused.
- Reports never hold arguments, variables, SQL text, SQL parameters or error messages. For the text of slow statements, add `sql.SlowLog`.
- Clients choose operation names. A metric label uses only the names listed in `operations`, and counts all others as `other`. The slow log prints a name only if it is a GraphQL name, and at most 64 bytes of it.
- For your own consumer, such as an OpenTelemetry exporter, implement [`graft.Observer`](pkg/graft/observe.blood). Wrap another observer and forward the rest with `..`. It runs on the thread of the request, so it must be quick and safe to share.

A query with 200 fields took 1% more CPU instructions than before without the layers, and 7% more with metrics and the slow log. The smallest possible query took 10% more with both.

Limits:

- A batch report covers only the resolver call. Introspection runs no resolver. Errors that Graft adds, such as for denied rows, count for the operation and not for the field.
- A request that `subscribe` refuses is no operation. It shows as a refused subscription.
- SQL that runs outside of a resolver, such as the commit of a transaction, has no field.
- `graphed.execute_for` runs its own resolver, so only its SQL is reported.
- A layer of your own that wraps `ObservedResolver` must forward the other functions of `Resolver` with `..`.
- **Each server process counts for itself**, and a restart begins at zero.

Tests cover [operations and batches](pkg/graft/observe_tests.blood), [HTTP](pkg/graft_http/observe_tests.blood), [SQL](pkg/graphed/observe_tests.blood) and the [consumers](pkg/graft_observe/observe_tests.blood).

## Generated PostgreSQL graphs

[`@derive(PgGraph)`](pkg/graphed/pg_graph.blood) emits a schema constructor and a Blood service layer. Declare one field per root or relationship. Its type is the target row model, which derives `PgModel`, `sql.Row`, `std.Json` and `Object`. The graph struct is only a declaration and never needs to be instantiated.

```blood
@derive(PgGraph)
priv struct LibraryGraph {
    @PgGraph(page: "BookPage", order: "-created_at,id", filter: "isAvailable", column: "is_available")
    pub books: BookRow,

    @PgGraph(order: "-created_at,-id")
    pub loans: LoanRow,

    @PgGraph(owner: "LoanRow", parent: "bookId")
    pub book: BookRow,

    @PgGraph(owner: "BookRow", parent: "id", result: "bookId", many: true,
        through: "library.book_authors", via: "author_id", order: "-position,name")
    pub authors: AuthorRow,
}
```

Build the registry once. Provide the generated routes with the resolver inside the scope of your `sql.Db` layer.

```blood
let registry = LibraryGraph.pg_schema()?
provide { MemberAccess(subject), LibraryGraph.Routes, PgResolver } {
    let response = registry.execute(query, variables_json)?
}
```

The [notes server](examples/notes/main.blood) is a complete example with its row definitions. [Offline tests](pkg/graphed/pg_graph_tests.blood) demonstrate a self-referencing graph with integer keys.

| Declaration | Behavior |
|---|---|
| No `owner` | Query root returning a list. Accepts `limit` and `offset`. |
| `page` | Return a connection type with `items` and `totalCount`, on a root or a `many` relationship. Fields of the same model that agree on `cursors` can share one type name. |
| `cursors: true` | Replace limit and offset on a field with `page` by [cursor arguments](#filters-sorting-and-cursors). |
| `name` | Override the GraphQL field name, for example when two owners use the same field name. |
| `owner`, `parent`, `result` | Read a projected key from the owner and match the target's projected result key, defaulting to `id`. Use Blood field names even for renamed SQL columns. Keys can be hidden from GraphQL. |
| `many` or `required` | Default is a nullable object. Use `many: true` for a non-null list of non-null objects, or `required: true` for a non-null object. `many` accepts [page arguments](#pages-within-relationships). |
| `kind` | Defaults to `uuid`. Use `text` for text columns or `integer` for i32/i64 keys. Optional keys are supported. |
| `through`, `via`, `target` | Join a schema-qualified bridge table on its `via` column and the target table's `target` column (default `id`). Mark the bridge result key with `@PgModel(joined: true, column: "book_id")`. |
| `order` | Comma-separated target SQL columns, default `id`. Prefix a descending column with `-`. |
| `aggregate: true` | Return counts, sums and other [aggregates](#aggregates) instead of rows. |
| `filterable: true` | Let filters on the owner follow this relationship. See [Filters on related rows](#filters-on-related-rows). |
| `filter`, `column` | Generate one optional Boolean filter on a root. The SQL column need not be part of the projection. Cannot be combined with other filters on the same model. |

Set `@PgModel(deleted: "deleted_at", ...)` on a row to exclude soft-deleted targets on both root and relationship reads. Registration checks owners, projected keys, key types, identifiers and field collisions before database access. It does not know the database itself, which [`pg_check`](#checking-the-database-at-startup) compares.

### Filters, sorting and cursors

Columns opt in on the model. Every root and `many` relationship of that model then accepts `filter` and `orderBy`.

```blood
@graft.Object(expose: true) @PgModel(filter: true, sort: true) pub title: str,
```

```graphql
{
  notes(
    first: 20
    after: "Y3Vyc29y"
    filter: { title: { contains: "plan" }, not: { authorId: { eq: "…" } } }
    orderBy: [{ title: ASC }, { createdAt: DESC }]
  ) {
    totalCount
    items { title }
    edges { cursor node { title } }
    pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
  }
}
```

| Comparison | Available for |
|---|---|
| `eq`, `ne`, `isNull` | Every type. `ne` also matches null. |
| `lt`, `lte`, `gt`, `gte`, `in` | Every type except Boolean. The order is the database's. |
| `contains`, `containsInsensitive`, `startsWith` | `String`. The text is matched as written, without wildcards. |

- Conditions side by side must all hold. Combine others with `and`, `or` and `not`. `not` also matches rows for which the condition is unknown because of a null. One filter may have 100 conditions.
- **Filtering and sorting reveal values, even if `read_field` hides them.** Implement `SqlAccess.queryable(model, field)` to refuse columns per caller. The default allows every column that opted in. The [notes server](examples/notes/main.blood) lets only administrators filter by email.
- A null comparison is an error, so that a missing variable cannot return every row. Use `isNull`. `filter: null` means no filter.
- Hidden columns can opt in too, and use their Blood type. Joined columns cannot, and `upper` formatted ones can only be sorted.
- Values are bound and cast to the column's type. One that does not fit, such as a malformed UUID, reports `Database read failed`.
- Nulls come last in ascending and first in descending order, as in PostgreSQL.
- Filters on a relationship apply to every parent.

#### Filters on related rows

Mark a relationship `filterable: true` to use the related model's filter inside the owner's:

```blood
@PgGraph(owner: "NoteRow", parent: "authorId", filterable: true) pub author: MemberRow,
```

```graphql
{
  notes(filter: { author: { name: { eq: "Ada" } } }) { items { title } }
  members(filter: { notes: { some: { title: { contains: "plan" } } } }) { name }
}
```

| Relationship | Condition |
|---|---|
| One row | The filter itself. It holds if the related row exists and matches. `author: {}` only asks that it exists, and `not: { author: {} }` that it does not. |
| `many` | `some`, `every` and `none` of the related rows match. `every` and `none` also hold without any rows. |

- Conditions see only rows that a read would return, so `SqlAccess.rows` and soft deletes of the related model apply. A hidden row counts as missing.
- **`SqlAccess.queryable` is asked for the relationship and for every column inside.** It receives the owner's model and the GraphQL field name, then the related model and its column. `select_field` is not asked.
- Filters can follow several relationships in a row, including ones through a bridge table. One filter may use 10 relationships, because each can cost a scan of the related table. They count towards the 100 conditions too.
- The key columns need types that PostgreSQL can compare without a cast, such as `uuid` with `uuid`.
- Index the related key. With 1,000 members and 300,000 notes, finding the notes of a named author took 0.6 ms, and finding members without notes took 2.8 ms. Inside `or`, a relationship cannot narrow the rows to read, and counting such notes took 146 ms.

#### Cursors

Cursor pages follow the [Relay connection specification](https://relay.dev/graphql/connections.htm). Name the page type `…Connection` if your client is Relay.

- The model needs a `key: true` column. Generated orders end with the key, so pages neither repeat nor skip rows that stay unchanged.
- Use `first` with `after`, or `last` with `before`. The default is 100 rows and the most is 1,000.
- A cursor belongs to one `orderBy`, and any other refuses it. It encodes the order values of its row, and clients can decode them. Do not sort by a secret column.
- `totalCount` runs its own query only if it is selected.
- `hasPreviousPage` with `first`, and `hasNextPage` with `last`, only tell whether a cursor was given.
- Give frequent orders an index that ends with the key. A page 250,000 rows deep took 0.1 ms, against 21 ms with `offset`. In ascending order this needs a first column that the model has as a non-`Option` field.

### Pages within relationships

Every `many` relationship accepts `limit` and `offset`. Add `page`, and optionally `cursors`, to return a connection for each parent:

```blood
@PgGraph(owner: "MemberRow", parent: "id", result: "authorId", many: true, name: "notes",
    page: "NoteConnection", cursors: true, order: "-created_at,id")
pub memberNotes: NoteRow,
```

```graphql
{ members { name notes(first: 5) { totalCount items { title } pageInfo { hasNextPage endCursor } } } }
```

- The size counts for each parent. One statement reads the pages of all parents, and one more counts them if `totalCount` is selected.
- Every parent has its own cursors. `after` applies to all parents of the field, so continue one parent's list in a query that selects only that parent.
- **A plain list without `limit` still returns every row.** With `page`, the default is 100 rows for each parent and the most is 1,000.
- A paged field, including a list given `limit` or `offset`, reads at most 100,000 rows for all parents together. Beyond that it reports `Too many rows. Ask for smaller pages`.
- Index the key together with the order, such as `(author_id, created_at DESC, id)`. PostgreSQL then reads only the start of each list. For 100 members with 3,000 notes each, the statement for five notes per member took 1.5 ms, and reading the full lists took 213 ms. Counting still visits every matching row, and took 340 ms.

[Offline tests](pkg/graphed/arrange_tests.blood) check the generated SQL and refusals, also for [relationship pages](pkg/graphed/related_pages_tests.blood) and [relationship filters](pkg/graphed/related_filter_tests.blood). The [live tests](tools/queries.blood.in) page through every order in both directions, across nulls and ties, and compare the results with plain SQL. They compare filters on related rows in the same way, with and without a policy that hides some of them. They run with [check-writes.sh](#behavior).

### Aggregates

`aggregate: true` on a graph field counts and summarizes rows instead of returning them. It works on a root and on a relationship:

```blood
@graft.Object(expose: true) @PgModel(aggregate: true) pub words: i32,
@graft.Object(scalar: "UUID") @PgModel(column: "author_id", format: "text", group: true) pub authorId: str,

@PgGraph(aggregate: true) pub noteStats: NoteRow,
@PgGraph(owner: "MemberRow", parent: "id", result: "authorId", aggregate: true, name: "noteStats") pub memberStats: NoteRow,
```

```graphql
{
  noteStats(filter: { title: { contains: "plan" } }, groupBy: [authorId], orderBy: [{ sum: { words: DESC } }], limit: 10) {
    key { authorId }
    count
    sum { words }
    avg { words }
    max { words }
  }
  members { name noteStats { count sum { words } } }
}
```

`periods` lets a column be grouped by `hour`, `day`, `week`, `month`, `quarter` or `year`. The column does not need `group` or `aggregate`. A `timestamptz` column must have the `utc` format, and a `date` column the `text` format. A date has no hours.

```blood
@graft.Object(scalar: "DateTime") @PgModel(column: "created_at", format: "utc", periods: "day,month") pub createdAt: str,
```

```graphql
{
  noteStats(groupBy: [createdAtMonth], timeZone: "Europe/Berlin", emptyPeriods: { from: "2026-01-01", to: "2026-12-31" }) {
    key { createdAtMonth }
    count
  }
}
```

- Each key is the first day of its period as text, such as `2026-03-01`. Weeks begin on Monday.
- An hour is the time at which it begins, with the type and format of the column. When daylight saving time ends, the clock shows one hour twice, and these are two groups.
- `timeZone` decides where a period begins, and is `UTC` by default. It takes names such as `Europe/Berlin` and follows daylight saving time. Abbreviations are refused. A name that PostgreSQL does not know is reported as `Unknown time zone`, except inside a transaction, where the failure stays `Database read failed`. `date` columns ignore it.
- **Periods without rows are left out, unless `emptyPeriods` asks for them.** They have a `count` of 0, and their other values are null. Sorting, `limit` and `offset` treat them like any group.
  - `from` and `to` are days, and the periods that contain them are included. Without them, the range begins or ends with the first or last period that has rows, so `emptyPeriods: {}` closes the gaps.
  - The range adds periods and never removes any. Use `filter` to leave out rows.
  - `groupBy` must be that one period. The range can have 10,000 periods for each parent, and more report `LIMIT_EXCEEDED`. A single row in the year 9999 is enough for that, so set `to` if a table has such dates.
  - In a relationship, a parent whose key is null has no groups at all.
- For a period that is not listed here, add a generated column to the table and group by that.

Without `groupBy` the list has one row for everything that matches, also if nothing does. Columns opt in one by one, and a model without any can still be counted.

| Value | Type |
|---|---|
| `count` | `Int`, so more than 2,147,483,647 rows are an error |
| `sum` of integers | `String` with exact decimal digits, because sums can exceed 64 bits |
| `sum` of floats, and every `avg` | `Float` |
| `min`, `max` and `key` | The type of the column, with its enum, custom scalar and format |

- `sum` and `avg` exist for integer and float columns, and `min` and `max` also for text. `Boolean` columns can only be grouped. A `numeric` column that the model reads as text has no `sum`.
- Nulls do not count towards a column's values. `sum`, `avg`, `min` and `max` of nothing are null, and `count` is 0. Rows with a null key form a group of their own.
- **Aggregates reveal values.** `min`, `max` and a group of one row show a stored value as it is, and comparing totals under different filters can do the same. `SqlAccess.rows` and soft deletes apply as for reads. `SqlAccess.queryable` is asked for every column that is filtered, grouped, sorted or aggregated. It allows opted-in columns by default, and `read_field` is not asked for the model's columns.
- A refused column in an argument fails the field before any SQL. A refused column among the values reports `Forbidden` where a query selects it, and the other values stay.
- A group shows only the keys in `groupBy`. Selecting another one is an error, so that it cannot be mistaken for null.
- Sort by `count`, `key` or any aggregate. Groups sort by their keys last, so the order is total. Nulls sort as in [filters and sorting](#filters-sorting-and-cursors).
- `limit` is 100 groups by default and at most 1,000, for each parent. Continue with `offset`. All parents of a field together get at most 100,000 groups, and more report `LIMIT_EXCEEDED`.
- Each field runs one statement, also for all parents of a relationship and for aliases with equal arguments. The statement computes only the values that the query selects. An unknown time zone takes a second statement to report.
- NaN and infinity are field errors. A float sum beyond the range of `Float` fails the whole field with `Database read failed`. So does selecting the `min` of a type that has none in PostgreSQL, such as `uuid` in version 17. Use `group` alone for those.
- Every matching row is read. Index the filter and relationship keys, and set a statement timeout.
- `Access` sees the generated types by name: `NoteRowAggregate`, and `NoteRowKey`, `NoteRowSum`, `NoteRowAvg`, `NoteRowMin` and `NoteRowMax`.

[Offline tests](pkg/graphed/aggregate_tests.blood) check the SQL, types and refusals. The [live tests](tools/queries.blood.in) compare the results with plain SQL.

## Generated PostgreSQL writes

A write needs three separate opt-ins: a column allowlist on the model, a write field on the graph and a `SqlWrite` policy at request time. Leaving out any one of them prevents the write.

```blood
@derive(PgModel, graft.Object, sql.Row, std.Json)
@PgModel(table: "notes", deleted: "deleted_at")
pub struct NoteRow {
    @graft.Object(scalar: "UUID") @PgModel(key: true, format: "text") pub id: str,
    @graft.Object(expose: true) @PgModel(create: true, update: true) pub title: str,
    @PgModel(column: "tenant_id", assign: "create") pub tenantId: i64,
    @graft.Object(expose: true) pub locked: bool,
}

@derive(PgGraph)
pub struct NoteGraph {
    pub notes: NoteRow,
    @PgGraph(write: "create") pub createNote: NoteRow,
    @PgGraph(write: "update") pub updateNote: NoteRow,
    @PgGraph(write: "delete") pub deleteNote: NoteRow,
}
```

This generates the following fields. `locked` is readable but cannot be written. `tenantId` appears in neither input nor output because the server fills it in.

```graphql
type Mutation {
  createNote(input: NoteRowCreateInput!): NoteRow
  updateNote(id: UUID!, input: NoteRowUpdateInput!): NoteRow
  deleteNote(id: UUID!): NoteRow
}
```

| Column attribute | Effect |
|---|---|
| `key: true` | Identifies the row for update and delete. Must be non-null and unique in the database. Mark several fields for a composite key. |
| `create: true` | Accepted by create. A non-`Option` field is required. |
| `optional: true` | A required column that create may omit so the database default applies. |
| `update: true` | Accepted by update. Omission keeps the stored value. Explicit null clears an `Option` field and is an error for others. |
| `assign: "create"` | Filled in by the write policy when creating a row, and absent from the input. Use `"update"` for updates, such as a last editor, or `"both"`. |

Input types follow the exposed GraphQL type, including enums and custom scalars. A hidden allowlisted column uses its Blood type. The derive refuses to write joined projections, `upper` formatted columns and the soft-delete column. Use `@PgGraph(mutation: "Write")` on the graph to rename the root and `name` on a field to rename a write.

### Write permissions

`graphed.Unrestricted` covers reads only. A graph with writes does not compile without a [`SqlWrite`](pkg/graphed/write.blood) provider. `UnrestrictedWrites` is the explicit opt-in for trusted tools.

```blood
priv layer TenantWrites(tenant: i64): SqlWrite {
    fn write_rows(model: str, action: WriteAction, args: std.json.Value) -> RowScope {
        if model != "NoteRow" || action == .Delete { return .Deny }
        .Where { predicate: sql"t.tenant_id = $tenant" }
    }
    fn assign(model: str, action: WriteAction, field: str) -> Option<std.json.Value> {
        if field == "tenantId" { return .Some(graft.id_value(tenant)) }
        .None
    }
}

provide { MemberReads, TenantWrites(tenant), SqlTransaction, NoteGraph.Routes, PgResolver } {
    registry.execute_atomic(document, operation_name, variables_json)?
}
```

- `.Deny` returns `Forbidden` before any SQL. Inspect `args` to restrict individual columns or values. `graft.Access.select_field` also runs with the mutation root as owner.
- For create, a `.Where` predicate checks the proposed row. Columns filled by database defaults or triggers are still null at that point, so a predicate on them rejects the row.
- `assign` supplies each `assign` column by its Blood field name. Take the value from the session. PostgreSQL casts it like client input, and the predicate checks the row that contains it. Returning `.None`, or null for a non-`Option` field, cancels the write before any SQL with `Database write failed`. The default implementation returns `.None`.
- For update, the predicate must hold for the stored row and for the row after the change. A caller cannot move a row out of its scope.
- Update and delete also apply `SqlAccess` and skip soft-deleted rows. A missing row and a row outside the scope both report `Not found`.
- The policy does not check rows referenced by a foreign key. Validate those in the predicate or with a composite foreign key.

### Many rows and upserts

Four more kinds of write change several rows, or either create or update one row. Each is one statement that changes everything or nothing.

```blood
@PgGraph(write: "createMany") pub createNotes: NoteRow,
@PgGraph(write: "updateMany", limit: 200) pub updateNotes: NoteRow,
@PgGraph(write: "deleteMany") pub deleteNotes: NoteRow,
@PgGraph(write: "upsert", conflict: "tenantId,slug") pub saveNote: NoteRow,
```

```graphql
createNotes(input: [NoteRowCreateInput!]!): [NoteRow!]
updateNotes(filter: NoteRowFilter!, input: NoteRowUpdateInput!): NoteRowBatch
deleteNotes(filter: NoteRowFilter!): NoteRowBatch
saveNote(input: NoteRowCreateInput!): NoteRow

type NoteRowBatch { count: Int!  items: [NoteRow!]! }
```

The policy must also allow the kind. The default is no, so a policy from before these writes refuses them with `FORBIDDEN`.

```blood
fn broad(model: str, write: BroadWrite) -> bool { model == "NoteRow" && write != .DeleteMany }
```

- `write_rows` then runs once per statement, with `.Create`, `.Update` or `.Delete`. An upsert asks for both `.Create` and `.Update` and needs both. Check that your policy understands `args`: `input` is a list for `createMany`, and a `filter` replaces the row keys. A predicate that counts stored rows does not see the other rows of the same statement.
- `assign` also runs once per statement. Only `key` columns of `createMany` get a value for each row.
- One write changes at most 1,000 rows. Set `limit` from 1 to 10,000 to change that. More rows report `LIMIT_EXCEEDED` and change nothing. The [request limits](#request-limits) apply as well.
- `createMany` returns rows in input order and needs PostgreSQL 17 or later. All rows must give the same fields, because an omitted field takes the database default. One refused row refuses all of them.
- `updateMany` and `deleteMany` need a column with `filter: true` or a `filterable` relationship. `SqlAccess.queryable` applies to the [filter](#filters-sorting-and-cursors) as it does for reads. Rows outside the read or write scope do not match and are not counted. If the change would move any row out of the write scope, nothing changes and the write reports `Forbidden`.
- A filter that matches every row by its form, such as `{}` or `{not: {or: []}}`, reports `BAD_USER_INPUT`. Graft does not recognize every such condition, for example `{or: [{points: {gt: 0}}, {points: {lte: 0}}]}`. The limit still applies.
- `conflict` names the Blood fields of a unique index. Each must be required and set on create. With `deleted` set, the index may cover only live rows (`WHERE deleted_at IS NULL`), so that a deleted row does not block a new one. An upsert never restores a deleted row.
- On a conflict, an upsert changes the given fields that have `update: true`, and the columns assigned on update. Other given fields only apply to a new row.
- The stored row must be readable and inside the update scope. Otherwise the upsert reports `Forbidden`, without saying whether the row belongs to someone else, is deleted or was refused. The caller can still conclude that the value is taken. Put the tenant column into the unique index to prevent that. A conflict with any other unique index reports `CONFLICT`.

[Offline tests](pkg/graphed/broad_tests.blood) and the [live check](tools/writes.blood.in) cover two tenants, rollback, order, limits and races.

### Behavior

- Each write is one statement with a single bound JSON object for input values, or a list of them for `createMany`. An upsert binds a second object with its changes. PostgreSQL casts them to the table's column types. Columns that an input leaves out are not checked, so a `NOT NULL` domain behaves like `NOT NULL` on the column. Other SQL text comes from validated identifiers and trusted predicates.
- Writes return the stored row through `RETURNING`, and selections can include relationships.
- With `deleted` set, delete stores `now()` in that column. Otherwise it removes the row.
- Failures are nullable field errors: `Constraint violation` with the code `CONFLICT` for unique, foreign key and check failures, and `Database write failed` with `DATABASE_ERROR` for other database errors. A write that matches no permitted row reports `Not found` with `NOT_FOUND`. Use `execute_atomic` to roll back the whole operation on any error.

[Offline tests](pkg/graphed/write_tests.blood) check the generated SQL and policies. The [live check](tools/writes.blood.in) executes the same graph against a scratch database in the [disposable PostgreSQL](#live-postgresql-checks).

```sh
tools/check-writes.sh
```

## Checking the database at startup

[`pg_check`](pkg/graphed/verify.blood) compares a graph with the connected database. A mistyped column is then reported before the server takes requests, instead of as `Database read failed` in a query. Run it after migrations, with the role that serves requests:

```blood
provide { sql.pg.Pooled(pool), sql.ReadOnly } {
    let problems = graphed.pg_check<NotesGraph>()?
    for problem in problems { std.sys.Stdio.eprintln(problem.text()) }
    if graphed.has_errors(problems) { return 1 }
}
```

```text
error: NoteRow.title: public.notes.titel does not exist
error: Mutation.deleteNote: the role needs UPDATE on public.notes.deleted_at, because this delete is soft
warning: MemberRow.notes: no index starts with public.notes.author_id, so this relationship scans the whole table
```

Each `PgProblem` has a `severity`, the `owner` and `field` in the graph, and a `message`. Messages name tables and columns, so keep them from clients.

| Severity | Reported |
|---|---|
| Error | Missing tables, bridge tables and columns, including those in `order`, `column`, `deleted`, `via` and `target`. |
| Error | Columns that the Blood type or `format` cannot read, and nullable columns behind a non-`Option` field. |
| Error | Keys, filters and orders that PostgreSQL cannot compare without a cast. |
| Error | Creates that leave out a `NOT NULL` column without a default, and writes to generated columns or read-only views. |
| Error | Missing `USAGE`, `SELECT`, `INSERT`, `UPDATE` or `DELETE`, for the table or for each column. |
| Warning | A `key` without a unique index, and relationship keys that no index starts with. |
| Warning | Types that only fit some values, such as `bigint` read as `i32`. |

- It also checks that `createMany` has PostgreSQL 17, that the `conflict` columns of an upsert have a unique index, and that aggregated types have a `min` and `max`.
- It runs at most six read-only statements, however large the graph is. It fails with a `sql.Error` if the database does not answer. A catalog that the role cannot read gives a warning.
- PostgreSQL does not say which columns of a view can be null, so those are not compared. Views are not checked for indexes either.
- A `BEFORE INSERT` trigger may fill in a missing column, so on such a table that is only a warning.
- Fields whose type has its own `sql.FromVal` are not checked for their column type.
- It cannot see row-level security, privileges on sequences, the labels of enums, or anything that your access policies and own SQL refer to.

[Offline tests](pkg/graphed/verify_tests.blood) check the rules. The [live test](tools/schema.blood.in) also compares them with what PostgreSQL and the driver really accept. It runs with [check-writes.sh](#behavior).

## Live PostgreSQL updates

A `watch` field in a `PgGraph` generates a subscription for one model. PostgreSQL announces which row changed, and each subscriber then reads that row under its own policy.

```blood
@PgGraph(watch: true) pub noteChanged: NoteRow,
```

```graphql
type Subscription {
  noteChanged: NoteRowChange!
}
type NoteRowChange {
  action: ChangeAction!   # CREATED, UPDATED or DELETED
  id: UUID!               # every `key: true` column, which must be exposed
  row: NoteRow            # null after DELETED
}
```

1. Add a trigger that calls `pg_notify`. The payload is a JSON object with the `topic`, the `action`, and the `key` by database column. The [notes schema](examples/notes/schema.sql) has a complete one. Writes from any program count, and nothing is sent if the transaction rolls back.
2. Implement [`graphed.SqlWatch`](pkg/graphed/watch.blood) in the request's policy. `topic(model)` returns the same topic from trusted session data, or `.None` to refuse.
3. Run [`graphed.pg.listen`](pkg/graphed_pg/listen.blood) on one thread per server process, with `graft.Topics.Memory` shared by all threads.
4. Provide `NotesGraph.Streams` with `NotesGraph.Routes` and `PgResolver` for [`stream_with`](#subscriptions-over-http).

- **A notification never carries data.** `SqlAccess` and `Access` decide on the row that is read, for deletes too. A row that the policy hides gives no event. Keep row contents out of the payload, because anyone who can connect to the database can listen.
- Name the root with `@PgGraph(subscription: "Live")` on the graph, and a field with `name`.
- An event shows the row as it is when it is read. Two quick updates can give two events with the same content.
- Only [soft deletes](#generated-postgresql-writes) are reported. After a hard delete no row is left to check the policy against. A row that leaves the subscriber's scope gives no event either.
- PostgreSQL keeps nothing for a listener that is away. When the connection is lost, all streams end without `complete`. **Clients must read the current state again after they reconnect.** Subscribe first and then query, so that nothing falls in between.
- The listener looks for notifications every 50 ms. It also notices a connection that fails silently, within about 30 seconds. Adjust `poll_ms` and `beat_ms` in `ListenConfig`.
- Connect to PostgreSQL directly. PgBouncer in transaction mode does not deliver notifications.
- Each event costs every subscriber at least one query. PostgreSQL also commits transactions that notify one at a time, which can limit a very busy table.

## PostgreSQL example server

[examples/notes](examples/notes/main.blood) combines generated reads and writes, connection pooling, request transactions and the HTTP endpoint. Each request takes these steps:

1. Hash the bearer token and look up an unexpired session. A missing or unknown session gets `401`. A database failure gets `503`.
2. Build `MemberPolicy` from that session. One layer implements `graft.Access`, `graphed.SqlAccess` and `graphed.SqlWrite`.
3. Look up a [persisted query](#persisted-queries) if the client sent a hash.
4. Run `respond_atomic` inside `SqlTransaction`, so a mutation commits completely or not at all.

Members read their own tenant and change only their own notes. Administrators can edit or delete any note in the tenant. Email addresses are visible to their owner and to administrators.

The [schema](examples/notes/schema.sql) expects a `notes_app` role. The role owns no tables and has column-level write grants, so PostgreSQL limits the damage of a mistake in the application policy.

```sh
psql "$ADMIN_URL" -c "CREATE ROLE notes_app LOGIN PASSWORD 'choose-one'" -f examples/notes/schema.sql
token=$(openssl rand -hex 32)
psql "$ADMIN_URL" <<SQL
WITH m AS (INSERT INTO members (tenant_id, name, email) VALUES (1, 'Ada', 'ada@example.com') RETURNING id)
INSERT INTO sessions SELECT '$(printf %s "$token" | sha256sum | cut -d' ' -f1)', id, now() + interval '1 day' FROM m;
SQL
DATABASE_URL='postgres://notes_app:choose-one@127.0.0.1/app?sslmode=disable' blood run notes.main
```

`PORT` defaults to 8080. Issue sessions from your own sign-in flow.

- Eight workers with one pooled connection each run requests in [parallel](#parallel-requests), and 56 more can wait. Each statement ends after five seconds, so a blocked query cannot hold a worker for long.
- Each member has [limits](#limits-for-each-user): four requests at once, 8 subscriptions and 600 requests per minute. Set `USER_RUNNING`, `USER_STREAMS` and `USER_PER_MINUTE` to change them.
- At startup the server [compares its graph with the database](#checking-the-database-at-startup), and stops if a column or privilege is missing. Apply migrations first.
- `TRUSTED_QUERIES` names a JSON file with the [only queries](#persisted-queries) that may run. Without it, any query may run, and clients can send hashes to save bandwidth.
- Operations that take 500 ms or longer are [logged with their slowest fields](#finding-slow-and-failing-operations). Set `SLOW_MS` to change that. With `METRICS_TOKEN` set, `/metrics` answers requests that send it as a bearer token. Without it there is no such page.
- `noteStats` [counts notes](#aggregates), optionally by author, day or month, inside the caller's tenant.
- The pool probes idle connections before reuse, so requests recover after PostgreSQL restarts.
- Notes use [cursor pages](#filters-sorting-and-cursors) and can be filtered and sorted. Notes can be filtered by their author, and members by their notes. Members can be found by email only by administrators.
- `subscription { noteChanged { action id row { title } } }` sends [live updates](#live-postgresql-updates) of the tenant's notes, from every server process. Up to 64 streams share four more connections, so they cannot take those of requests. One more connection listens.
- A stream looks its session up again every five seconds. It ends if the session was revoked or the member's role changed.
- The session [assigns](#write-permissions) the tenant and author of each new note. Clients cannot send either one.

[Offline tests](examples/notes/main_tests.blood) cover sign-in, email filters and policy denials. The [live check](tools/check-server.py) starts the server against a temporary database and role in the [disposable PostgreSQL](#live-postgresql-checks). It covers cross-tenant access, cursor pages, aggregates, persisted queries, startup with a wrong database, metrics and the slow log, rollback, concurrent requests, limits per member, blocked queries, overload, dropped connections and shutdown. The [live update check](tools/check-live.py) runs two server processes and covers policies per subscriber, rollback, forged notifications, revoked sessions, 64 streams, and lost and silent connections.

```sh
python3 tools/check-server.py
python3 tools/check-live.py
```

## PostgreSQL resolver adapter

[PgModel](pkg/graphed/postgres.blood) derives a quoted table reference and SELECT projection from a dedicated row struct. [`@derive(PgGraph)`](#generated-postgresql-graphs) wires models like this into the general resolver engine. Applications provide `sql.Db` via `sql.pg.Pooled`. This package keeps `sql.pg` in test dependencies so consumers choose their own connection layer.

```blood
@derive(PgModel, sql.Row, std.Json, graft.Object)
@PgModel(schema: "library", table: "books")
pub struct BookRow {
    @graft.Object(scalar: "UUID") @PgModel(format: "text") pub id: str,
    @graft.Object(expose: true) @PgModel(column: "display_title") pub displayTitle: str,
    @PgModel(column: "shelf_id", format: "text") pub shelfId: Option<str>,
}
```

- Every struct field is projected and available to resolvers. Keep the row narrow. Only fields opted into `Object` appear in the derived GraphQL type. The example keeps the shelf key for joins. Column names default to Blood field names. The derive checks identifiers and accepts fixed formats for text casts, uppercase text and UTC timestamps. The table alias is `t` and `joined: true` selects from `j`.
- For custom policies or queries outside the generated subset, implement `PgRoutes.load` in a request layer with `needs { sql.Db }`. Provide that layer with `PgResolver` to call `registry.execute`. Dispatch by owner and schema field. Choose authorized predicates and ordering in application code, and pass request values through bound SQL interpolation. Use `properties` for registered scalar fields. The adapter returns a generic database error to clients.
- `pg_page<T>` accepts a boolean predicate without WHERE and binds LIMIT and OFFSET in PostgreSQL. The default page size is 100, capped at 1,000. Negative limits and offsets fail. A list takes one read. A connection takes a second read for totalCount, including empty pages. For consistent snapshots under concurrent writes, supply a transaction with suitable isolation.
- `pg_related<T>` deduplicates non-null parent keys and sends one bound JSON array per relationship batch. Set `PgRelation.kind` to UUID, text or integer. Supply a trusted `join` fragment (empty for direct relations), a boolean `predicate` without WHERE, a key expression in `column` and deterministic ordering. The adapter groups projected rows by the result key and restores parent order. A missing match yields null or an empty list. All-null keys skip SQL.
- Use a least-privilege database role and apply row access policies in real applications. The live checks disable TLS because they connect over loopback.

## Live PostgreSQL checks

The live checks need Docker. [tools/compose.yml](tools/compose.yml) starts an empty PostgreSQL on loopback port 15434 and keeps its data in memory. Each check creates and drops its own database.

```sh
docker compose -f tools/compose.yml up -d --wait
tools/check-writes.sh
python3 tools/check-server.py
python3 tools/check-live.py
docker compose -f tools/compose.yml down
```

## License

Graft is available under the [MIT License](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your option. The [website's fonts and adapted styles](site/licenses/) keep their own licenses.

Unless you state otherwise, a contribution that you submit for inclusion in Graft is licensed under both, without additional terms.
