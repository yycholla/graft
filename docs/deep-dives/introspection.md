# Introspection

[Schema discovery](../../pkg/graft/introspection.blood) runs through the normal registry and resolver engine. Metadata-only queries make no application resolver calls or database reads. `Access.visible` is not asked about introspection types. Use `__typename` on any object, including nested results. Use `__schema` and `__type(name: String!)` on the query root.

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

- Unknown type names return null.
- Follow `ofType` through each list and non-null wrapper to reach the named type.
- Defaults use GraphQL literal syntax. Defaults of a Blood struct field do not appear.
- Implicit meta-fields stay out of ordinary field lists and SDL.
- Custom scalars can publish a specification URL.
- Descriptions, deprecations, `@oneOf` and custom directives appear when the [schema declares them](../how-to/define-a-schema.md#describe-and-deprecate).

Introspection has its own allowance in the [request limits](request-limits.md), so a tool can read a large schema without a higher limit for ordinary queries.

## What it reveals

Schema discovery lists registered fields, including ones that a policy might deny when reading data. It excludes storage-only columns. So a client can learn that `email` exists, but not its values.

## Turning it off

Deny `__schema` and `__type` in `Access.select_field`:

```blood
fn select_field(owner: str, field: str, args: std.json.Value) -> bool {
    field != "__schema" && field != "__type"
}
```

- Allow `__typename`, because many clients add it to every object.
- A policy that lists what it allows, and permits discovery, must also handle the introspection object types in `select_field` and `read_field`. `visible` is not asked about them.
- Hiding the schema protects no data. Validation still tells which fields exist, and your clients contain queries. An [allowlist](../how-to/use-persisted-queries.md) is the stronger tool, and refuses introspection as well.
