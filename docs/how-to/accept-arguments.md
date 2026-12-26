# Accept arguments

## Take arguments in a field

Use a dedicated `Arguments` record for the parameters of one field. Every member becomes an argument. Output models still require an explicit exposure annotation. The [viewer example](../../examples/viewer/main.blood) uses these declarations.

```blood
@derive(Copy, graft.Arguments)
priv struct Lookup {
    @graft.Arguments(id: true) pub id: i64,
}
```

Use the record as the only parameter of a root operation, or as the second parameter of a [computed field](define-a-schema.md#add-a-related-or-computed-field).

- Use `str` with `id: true` for opaque IDs. An `i64` ID must fit a signed decimal integer.
- `Vec<T>` and `Option` can nest. For example, `Vec<Option<Vec<i32>>>` maps to `[[Int!]]!`.

## Make an argument optional

`Option<T>` maps both omission and explicit null to `.None`. A field with a default, such as `pub first: Option<i32> = .Some(20)`, keeps it when the client omits the argument. Such defaults do not appear in the schema.

If omission and null must differ, [write the resolver by hand](write-a-resolver-by-hand.md) and read the raw argument object.

## Group values in an input object

```blood
@derive(graft.InputType)
pub struct UserFilter {
    @graft.InputType(expose: true) pub isActive: bool,
}
```

Register `UserFilter.input_type()` and refer to it with `TypeRef { name: "UserFilter" }`. See [the complete registry example](../../pkg/graft/input_tests.blood). An `InputType` can be a field of an `Arguments` record or of another `InputType`, including itself through `Vec` or `Box`, and then binds to the Blood struct. Pass each one in `QueryOptions.inputs`.

- An unexposed member needs a default or an `Option` type, because clients cannot set it.
- `@graft.InputType(one_of: true)` on the struct requires exactly one member that is not null. Every exposed member must be an `Option`.

## Send values from the client

Pass variables as a JSON object, separate from the document:

```blood
let query = r#"query One($id: ID!) { person(id: $id) { name } }"#
let response = registry.execute(query, r#"{"id":"7"}"#)?
```

Do not build documents by joining client text. [How a request runs](../deep-dives/how-a-request-runs.md#variables-and-coercion) lists the rules for converting values.

Use a raw string for a document with variables, because Blood would replace `$id` in an ordinary one.

## Describe arguments without the derives

For independent schemas, define arguments with `Field.args` and register input objects via `Registry.with_inputs(objects, custom_scalars, inputs)?`. An input definition has a name, TypeRef and optional JSON fallback. Define nested objects and lists through these descriptors. Scalar input fields can also be derived independently of output fields.
