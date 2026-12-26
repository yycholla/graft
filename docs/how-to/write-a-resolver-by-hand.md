# Write a resolver by hand

Implement `graft.Resolver` yourself for abstract types, for data that is already JSON, or for full control over loading. Otherwise [derive the routes](define-a-schema.md).

## Implement `batch`

This registry has one field, `Query.viewer: String!`:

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

- Supply authenticated context through the layer. The engine calls `batch` with the owner type, schema field name, coerced arguments and all parent objects for that selection. Query roots receive one empty object. Return one result per parent in the original order. A provider may use SQL, another service or in-memory data. The [SQL example](../../pkg/graphed/resolver_tests.blood) groups posts with `sql.load_many`.
- `selected` names what the query reads of the result: the fields below this one, such as `author`, and the fields below those, such as `author.name`. Use it to skip expensive values, or ignore it. A layer that wraps another resolver passes it on, and one that caches results across requests needs it in the cache key.
- Use `properties` only for trusted JSON-backed fields. It looks up the requested property on each parent. Hidden join keys can stay on the parent object. Only registered selections appear in responses.

Return safe messages in `graft.fault(code, message)`, because [clients see them](return-errors.md).

## Keep typed arguments and results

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
- `graft.related_batch<Args, ParentKey, Output, E>` binds a second `Arguments` record against each authorized parent. Return one result per valid key in order. Invalid keys stay out of the callback and get individual errors. See the [batch tests](../../pkg/graft/typed_tests.blood).
- `Viewer.project(row)` and `graft.project_list(rows)` include only marked fields and stringify numeric IDs. Neither requires the entire model to implement `std.Json`. Primitive arguments and common output fields convert directly. Enums, custom numeric arguments and some output values still use JSON conversion.

For existing JSON-backed resolvers, use `graft.decode_args<PageArgs>(args)?` inside a fallible helper to decode coerced arguments into a Blood type deriving `std.Json`. Return `graft.resolved(value)` for a typed result. These helpers round-trip through JSON. `resolved` reports NaN and infinity as errors except inside an `Option`, and it cannot carry `graft.failed`. Only serialize fields appropriate for the resolver boundary.

## Build the registry

[Registry](../../pkg/graft/registry.blood) owns a validated set of object definitions and custom scalar names. Its query root defaults to `Query`. References resolve after all types are registered, so a field can refer to a later object or back to its own type. Construction rejects invalid and reserved names, duplicate definitions, empty objects, missing types and a missing query root.

```blood
let sdl = registry.sdl()
registry.validate("{ viewer }")?
```

Use `Registry.new(objects, custom_scalars)?` for independent schemas. [Registry tests](../../pkg/graft/registry_tests.blood) show multiple root fields, nullable objects and recursion. `TypeRef` starts with a nullable named type. Set `required: true` for a non-null leaf. Each `.list(required)` adds a wrapper, so `TypeRef { name: "User" }.list(true).list(false)` renders as `[[User]!]`. Both selection validation and SDL generation read the same definitions. Validation checks field existence and whether each selection needs a subselection.

## Load everything before resolving

If a loader must see the whole operation first, plan it with [`graft.prepare_execution`](../deep-dives/how-a-request-runs.md#planning-ahead).
