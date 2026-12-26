# Add scalars and enums

## Add an enum

`@derive(graft.Enum)` accepts public unit variants. Pair it with `std.Json` if an output model exposes it. On an exposed enum field, the object and input derives infer the enum name. The registry collects variants from derived fields and rejects conflicting definitions. For manual fields, register `Priority.enum_type()` once, or construct `graft.EnumType` with a name and ordered string values.

Resolvers receive and return enum names as JSON strings. Names are case-sensitive.

## Add a scalar

A [codec](../../pkg/graft/leaves.blood) checks and converts the values of a scalar. This example registers an enum and a scalar that accepts nonempty text:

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

- `parse` converts external input to the resolver representation. `serialize` converts resolver results to response values. Use pure named functions taking and returning JSON values, including lists and objects. Return `.None` to reject a value. Graft handles lists and nullability. Invalid documents and variable values prevent execution. An explicit null variable supplied to a defaulted required argument produces a field error during execution. Invalid outputs follow field error and null propagation rules.
- Set `specified_by_url` on a codec to publish `@specifiedBy` in SDL and `specifiedByURL` in introspection. Schema defaults use external JSON values. Enum defaults render without quotes, including inside input objects and lists.

## Register them with a derived schema

Name the scalar on the field, as in `@graft.Object(scalar: "UUID")`. Then pass the codec to the schema:

```blood
let registry = Directory.schema_with(graft.QueryOptions { codecs: [code] })?
```

For a [generated PostgreSQL graph](generate-a-postgresql-api.md), use `TicketGraph.pg_schema_with([code], [Priority.enum_type()])?`. Such graphs require a codec for non-string custom scalars. A string-backed mapping defaults to a string codec, so register its enum explicitly if you store enum names in a `str` column.

## Add a scalar without checks

If a scalar needs no checks beyond being text, declare it as data:

```blood
let schema = Directory.schema_parts()?
schema.text_scalars.push(graft.TextScalar { name: "UUID" })
let registry = graft.Registry.build(move schema)?
```

`TextScalar` takes `specified_by_url` and `description` too. A PostgreSQL graph declares its string-backed scalars this way by itself.

`ScalarCodec.string` checks the same, but a codec holds functions. A server can [build the schema once](serve-over-http.md#build-the-schema-once) only if it has no codecs. Otherwise each request builds the schema.

## Use them in a query

Write `{ label(priority: HIGH) }` in the document. For a variable of type `Priority!`, send `{"priority":"HIGH"}` as JSON. A quoted GraphQL literal or an unregistered value fails validation.
