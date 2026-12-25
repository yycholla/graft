# Connect two SQL models

This small adapter serves one parent model and its children from any `sql.Db`, such as SQLite. It has no writes. For PostgreSQL, [generate the API](generate-a-postgresql-api.md) instead.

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

## 1. Link the models

[Models](../../pkg/graphed/lib.blood) derive `sql.Table` and `graft.Object`. [`Link`](../../pkg/graphed/link.blood) adds the name of the GraphQL field, its cardinality and the key:

- Mark the parent's primary key with `@Link(list: "authors")`.
- Mark the child's foreign key with `@Link(list: "posts")`.
- Use `@Link(one: "viewer")` for a required single object. Zero rows or multiple rows raise `QueryError.Cardinality`.

Both keys must be i64. SQL column names come from the derived row metadata, including column overrides. A link does not expose its key as a scalar, and does not verify that the database has a foreign key.

## 2. Run a query

Name the pair, inside the scope of your `sql.Db` layer and of `graphed.Unrestricted` or a policy of your own:

```blood
let schema = graphed.schema_for<Parent, Child>()?
let response = graphed.execute_for_with<Parent, Child>(query, variables_json)?
```

- `execute_for` takes no variables. `execute_for_operation` also takes an operation name.
- The adapter supports one root edge and one child edge, each a required object or a required list of required objects.
- It returns JSON, and raises `graft.QueryError` or `sql.Error`.

[A test](../../pkg/graphed/connection_tests.blood) shows a single connection, a renamed foreign key and a hidden join column.

## Know its limits

- Lists take `limit` and `offset`, but the adapter reads all rows first. **Pages do not make the database read less.** Use it for small tables.
- All root fields of a request together hold at most 100,000 rows and children. Aliases with different arguments count separately. A larger request raises `QueryError.Limit`.
- Omission and null return all remaining rows from offset zero. Negative values fail before SQL.
- For a single root marked `@Link(connection: "departments")`, the window applies to the child list and leaves `totalCount` unchanged.
- Authors are ordered by ID. The order of children is unspecified.
- One query loads the parents. One more loads the children for each batch of bound keys, and none runs if no children are selected.
- A denied field fails the entire request.
