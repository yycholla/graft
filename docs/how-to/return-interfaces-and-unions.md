# Return interfaces and unions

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

These types need a registry built by hand. The derived services return concrete types only.

## 1. Register the types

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

For custom roots, codecs, enums or input objects, use `Registry.with_types(query_root, objects, codecs, enums, inputs, interfaces, unions)`. [Registration](../../pkg/graft/abstract.blood) checks return type covariance, argument compatibility and explicit implementation of inherited interfaces. SDL and introspection report these relationships.

## 2. Return the concrete type

Put a `__typename` with the registered name into every object that your resolver returns:

```json
{"__typename": "Book", "label": "Frankenstein", "isbn": "978-0"}
```

The default `Resolver.resolve_type` reads a string `__typename` from each returned abstract object, even if the client omits that field. A resolver layer can override `fn resolve_type(abstract_name: str, row: std.json.Value) -> Option<str>` to map its own discriminator. Return the registered concrete name. Missing or invalid names produce a field error at the response path and follow ordinary null propagation.

## 3. Check access

Graft batches matching selections by concrete type and restores list order. `select_field` checks the declared selection owner and each applicable concrete owner before execution. Visibility checks use the declared result type and concrete type. Per-row field checks and resolver batches receive the concrete owner. Custom plan consumers can inspect `owner` and `on_types` on each field. See [the mixed library example](../../pkg/graft/conformance_tests.blood).
