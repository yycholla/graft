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

## Keeping responses

A tool usually asks for the whole schema, and building that response took 7 ms for 100 types and 54 ms for 1,000, with 10 fields each. From a kept response it took 0.4 ms and 2.2 ms. Two layers keep them:

```blood
provide { graft.IntrospectionCache.Memory(graft.IntrospectionCacheConfig {}) } {
    // For each request, after the resolver layers:
    provide { MemberAccess(user), Shop.Routes, graft.CachedIntrospection, graft.ObservedResolver } { .. }
}
```

**A kept response is not trusted to fit another user.** The engine keeps it with every question that `Access.read_field` was asked. The policy of each request answers all of them again, with the same arguments and in the same order. After one refusal the request runs as if nothing had been kept, so a user whose policy hides a part of the schema gets no faster answer.

- Every request is still parsed, validated, checked against the limits and passed to `select_field` and to observers.
- Kept are only responses without errors, to queries that select `types` of `__schema` and no application data.
- The key is a hash of the schema, its limits and the planned operation with its arguments. So servers with different schemas can share one cache, and a changed schema needs no reset.
- `entries` and `bytes` bound the memory, 16 responses and 32 MiB by default. The response that was unused for longest goes first. One that needs more than `bytes` is never kept. The full query needs about 1.5 MB for 100 types and 13 MB for 1,000.
- A response is kept when the same query is asked for again. The first request costs only the hash of the schema, and the second also writes the questions down. If none could be kept, the engine tries again after 4, 8, 16 and so on requests, so a policy that refuses everyone does not make each request slower.
- Clients choose the queries, so they can push out each other's responses.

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
