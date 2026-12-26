# Define a schema

Derive the schema from Blood types and a service. For fields that the derives cannot express, [write a resolver by hand](write-a-resolver-by-hand.md).

## Expose a type

Derive `graft.Object` and annotate each field that clients may read:

```blood
@derive(graft.Object)
priv struct Viewer {
    @graft.Object(id: true) pub id: i64,
    @graft.Object(expose: true) pub name: str,
    pub internal_note: str,
}
```

| Blood field | Annotation | GraphQL output |
|---|---|---|
| str | `@graft.Object(expose: true)` | String! |
| bool | `@graft.Object(expose: true)` | Boolean! |
| i32 | `@graft.Object(expose: true)` | Int! |
| f64 | `@graft.Object(expose: true)` | Float! |
| i64 | `@graft.Object(id: true)` | ID! serialized as a string |
| str | `@graft.Object(scalar: "UUID")` | UUID! serialized as a string |

Wrap these fields in `Option` for nullable values. The derive omits unmarked fields and refuses unsupported exposed types at compile time. A custom scalar mapping names a schema type. Register a codec to enforce the format. The registry validates object and field relationships when constructed.

If an exposed field has an enum type, [derive the enum too](add-scalars-and-enums.md).

## Declare root fields

Put `@derive(graft.Query)` on a dedicated Blood service. Each operation becomes a GraphQL field. Keep internal operations on a separate service. The [viewer](../../examples/viewer/main.blood) uses the following service and request-scoped implementation.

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

In a checkout of Graft, `blood run viewer.main` runs this example.

- Root operations take zero parameters or one read-only `Arguments` record. Add `@graft.Query(root: "Catalog")` to the service to rename the root. Use `@graft.field(name: "people")` on an operation to rename its field.
- Use `str`, `bool`, `i32`, `f64`, derived objects or derived enums as results. `Option` makes its position nullable and `Vec` adds a list. `Option<Vec<Option<Viewer>>>` becomes `[Viewer]`. For custom scalar mappings on models or arguments, pass `graft.QueryOptions { codecs: [code] }` to `Directory.schema_with`.
- For a root query or mutation, declare a single mapped failure, for example `fn book(input: Lookup) -> Option<Book> fails { BookError }`. Implement `graft.Failure` for `BookError` with a safe public message and [code](../deep-dives/errors.md#codes). The route catches it at the field boundary. The return type still determines nullability. A field error also rolls back an atomic mutation.
- You can still return `Result<T, E>`. Use per-parent results for batch errors and `Result<Stream<T>, E>` for subscription setup. Combine multiple domain failures into one explicitly mapped type before exposing them.

## Add a related or computed field

For a computed field, declare an operation such as `@graft.field(owner: "Viewer", name: "friends") fn friends(keys: Vec<ViewerKey>) -> Vec<Vec<Viewer>>`. Derive `Arguments` on `ViewerKey` using fields present in the public parent projection. An optional second parameter carries field arguments. Return one result per valid, authorized key in order. The outer vector represents the batch and the inner vector represents the GraphQL list. See the [generated resolver tests](../../pkg/graft/query_tests.blood).

The keys arrive for all parents together, so load them with one query. [How a request runs](../deep-dives/how-a-request-runs.md#batching) explains when Graft makes one call and when it makes several.

Registration collects returned objects before linking fields. It rejects missing owners, duplicate field names and collisions with projected properties. Ordinary projected properties resolve automatically. Use the manual resolver API for abstract types and custom runtime type resolution.

## Describe and deprecate

- Write `@graft.Object(expose: true, description: "...", deprecated: "...")` on a field. `InputType`, `Arguments` and `Enum` accept the same attributes, as do `@graft.field`, `@graft.mutation` and `@graft.subscription`.
- `///` comments stay private. Put `docs: true` on a type, as in `@graft.Object(docs: true)`, to publish the comments of that type and its exposed members.

[examples/library](../../examples/library/main.blood) uses both kinds of description.

## Declare custom directives

`Registry.build` takes a `graft.Schema` with everything a schema can declare. `Directory.schema_parts()?` returns that value for a derived service, so you can extend it.

```blood
let schema = Directory.schema_parts()?
schema.description = .Some("The staff directory")
schema.directives.push(graft.DirectiveDef { name: "trace", locations: ["QUERY", "FIELD"] })
let registry = graft.Registry.build(move schema)?
```

- Graft validates custom directives and lists them in introspection. They do not change execution.
- By default no type may refer to the mutation or subscription root, so a query can never reach a write. `Schema.allow_root_references` turns that rule off. `execute_query`, which the HTTP endpoint uses for GET, still refuses such selections, and so does `subscribe_query` for subscriptions.

## Rename the root types

- `@graft.Query(root: "Catalog")` on the service renames `Query`.
- `@graft.Query(mutation_root: "Write")` renames `Mutation`.
- For registries built by hand, use `Registry.with_query_root("Catalog", types, scalars, inputs)?` or `Registry.with_roots`.

Access checks, resolver dispatch, type conditions, SDL and introspection use the new name.

## Print the schema

`registry.sdl()` returns the schema in GraphQL's schema language. Graft prints this language but does not read it.

## Update only supplied fields

Use `std.FieldPatch<T>` on an `Arguments` field or an exposed `InputType` member.

```blood
@derive(graft.Arguments)
priv struct Edit {
    pub title: std.FieldPatch<str>,
    pub tags: std.FieldPatch<Vec<str>>,
}
```

The schema exposes `title: String` and `tags: [String!]`. Match on `.Unchanged` to leave a value alone, `.Clear` to remove it, or `.Set { value }` to replace it. An omitted variable with a GraphQL default supplies that default. A missing key without a default stays unchanged. Keep the wrapped type non-optional and use ordinary `Option` members for one-of inputs.
