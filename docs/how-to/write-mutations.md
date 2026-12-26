# Write mutations

## 1. Mark the writes

Mark each write operation on a `@derive(graft.Query)` service with `@graft.mutation`. Keep at least one query operation. The [SQLite tests](../../pkg/graphed/transaction_tests.blood) show typed writes and batched receipt fields.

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

## 2. Run them

```graphql
mutation Add($name: String!) {
  first: append(name: $name)
  second: append(name: "Lin")
}
```

Fields run one after the other, in the order in which the document selects them. Each alias is a write of its own, even when the arguments match.

`execute` and `respond` do not open a transaction. If the second write fails, the first one stays.

## 3. Roll back on failure

Use `execute_atomic`, or `respond_atomic` over HTTP, to store everything or nothing. It needs a `graft.Transaction`. For SQL, `graphed.SqlTransaction` is one:

With an existing `sql.Db` and a `graft.Access` policy, install the transaction layer **before** the application service so that the service captures the transactional database. The generated routes then call that service.

```blood
let registry = Names.schema()?
provide { graphed.SqlTransaction, Names.Database, Names.Routes } {
    registry.execute_atomic(document, .Some("Add"), variables_json)?
}
```

- Provide a new `SqlTransaction` for each request.
- Use parameterized SQL helpers and trusted statements.
- Send emails and call other services after the commit, because they cannot roll back.

[Transactions](../deep-dives/transactions.md) explains what clients receive and what can still go wrong.

## Restrict them

Use the mutation root's schema name in your [access policy](control-access.md), as in `owner == "Mutation" && field == "append"`.

To write to tables without a service, see [Write to PostgreSQL](write-to-postgresql.md).
