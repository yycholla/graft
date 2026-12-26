# Generate a PostgreSQL API

Declare your tables and relationships, and Graft generates the schema and its SQL. For other databases, or for queries of your own, see [Run your own SQL](run-your-own-sql.md).

**Blood 0.0.22's PostgreSQL authentication and TLS are pre-alpha and unaudited. Do not use them in production.**

## 1. Add the packages

Add these to the `deps` of your `package.blood`, then run `blood pkg lock`:

```blood
Dep { name: "graft", source: .Git { url: "https://github.com/yycholla/graft.git", tag: "v0.0.1", path: "pkg/graft" } },
Dep { name: "graphed", source: .Git { url: "https://github.com/yycholla/graft.git", tag: "v0.0.1", path: "pkg/graphed" }, caps: [.Clock] },
Dep { name: "sql", source: .Blood, caps: [.Clock] },
Dep { name: "pg", source: .Blood, caps: [.Clock, .Fs, .Net, .Random] },
Dep { name: "sql.pg", source: .Blood, caps: [.Clock, .Fs, .Net, .Random] }
```

Blood prints the `Grant` lines that are still missing, if any.

## 2. Describe the rows

One struct describes one table:

```blood
@derive(PgModel, sql.Row, std.Json, graft.Object)
@PgModel(schema: "library", table: "books")
pub struct BookRow {
    @graft.Object(scalar: "UUID") @PgModel(format: "text") pub id: str,
    @graft.Object(expose: true) @PgModel(column: "display_title") pub displayTitle: str,
    @PgModel(column: "shelf_id", format: "text") pub shelfId: Option<str>,
}
```

- Every field is read from the database, so keep the row narrow. Only fields opted into `Object` appear in GraphQL. Here `shelfId` stays hidden and serves as a join key.
- Column names default to Blood field names. Use `column` for others.
- `format` casts to text, uppercase text or UTC timestamps. An infinite timestamp is the text `infinity` or `-infinity`, which a [scalar codec](add-scalars-and-enums.md) can refuse.
- NaN and infinity in a float column are errors of that field, also for an `Option`.
- `@PgModel(deleted: "deleted_at", ...)` hides soft-deleted rows from root and relationship reads.

## 3. Declare the graph

[`@derive(PgGraph)`](../../pkg/graphed/pg_graph.blood) emits a schema constructor and a Blood service layer. Declare one field per root or relationship. Its type is the target row model, which derives `PgModel`, `sql.Row`, `std.Json` and `Object`. The graph struct is only a declaration and never needs to be instantiated.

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

## 4. Run it

Build the registry once. Provide the generated routes with the resolver inside the scope of your `sql.Db` layer.

```blood
let registry = LibraryGraph.pg_schema()?
provide { MemberAccess(subject), LibraryGraph.Routes, PgResolver } {
    let response = registry.execute(query, variables_json)?
}
```

`graphed.Unrestricted` allows every read. [Control access](control-access.md#limit-rows-in-postgresql) shows how to limit rows. Connect as a database role with few privileges as well.

## 5. Check it against the database

Registration checks owners, projected keys, key types, identifiers and field collisions before any database access. It does not know the database itself, so also [run `pg_check` at startup](check-the-database-at-startup.md).

## All declarations

One graph can have about 500 fields. The compiler refuses a larger one.

| Declaration | Behavior |
|---|---|
| No `owner` | Query root returning a list. Accepts `limit` and `offset`. |
| `page` | Return a connection type with `items` and `totalCount`, on a root or a `many` relationship. Fields of the same model that agree on `cursors` can share one type name. |
| `cursors: true` | Replace limit and offset on a field with `page` by [cursor arguments](filter-sort-and-page.md). |
| `name` | Override the GraphQL field name, for example when two owners use the same field name. |
| `owner`, `parent`, `result` | Read a projected key from the owner and match the target's projected result key, defaulting to `id`. Use Blood field names even for renamed SQL columns. Keys can be hidden from GraphQL. |
| `many` or `required` | Default is a nullable object. Use `many: true` for a non-null list of non-null objects, or `required: true` for a non-null object. `many` accepts [page arguments](filter-sort-and-page.md#page-within-a-relationship). |
| `kind` | Defaults to `uuid`. Use `text` for text columns or `integer` for i32/i64 keys. Optional keys are supported. |
| `through`, `via`, `target` | Join a schema-qualified bridge table on its `via` column and the target table's `target` column (default `id`). Mark the bridge result key with `@PgModel(joined: true, column: "book_id")`. |
| `order` | Comma-separated target SQL columns, default `id`. Prefix a descending column with `-`. |
| `aggregate: true` | Return counts, sums and other [aggregates](aggregate-rows.md) instead of rows. |
| `indexed: true` | Let a root aggregate read `min` and `max` [from an index](aggregate-rows.md#read-extremes-from-an-index), without counting. Off by default. |
| `filterable: true` | Let filters on the owner follow this relationship. See [Filters on related rows](filter-sort-and-page.md#filter-by-related-rows). |
| `filter`, `column` | Generate one optional Boolean filter on a root. The SQL column need not be part of the projection. `SqlAccess.queryable` is asked for the field that reads this column, or for the name of the filter if no field does. Cannot be combined with other filters on the same model. |

## Next

- [Filter, sort and page](filter-sort-and-page.md)
- [Aggregate rows](aggregate-rows.md)
- [Write to PostgreSQL](write-to-postgresql.md)
- [Send live updates](send-live-updates.md)
- [Run the notes server](run-the-notes-server.md), a complete example with its row definitions
