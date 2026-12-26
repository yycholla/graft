# Filter, sort and page

These features belong to a [generated PostgreSQL graph](generate-a-postgresql-api.md).

## Let clients filter and sort

Columns opt in on the model. Every root and `many` relationship of that model then accepts `filter` and `orderBy`:

```blood
@graft.Object(expose: true) @PgModel(filter: true, sort: true) pub title: str,
```

```graphql
{
  notes(
    filter: { title: { contains: "plan" }, not: { authorId: { eq: "…" } } }
    orderBy: [{ title: ASC }, { createdAt: DESC }]
  ) {
    items { title }
  }
}
```

| Comparison | Available for |
|---|---|
| `eq`, `ne`, `isNull` | Every type. `ne` also matches null. |
| `lt`, `lte`, `gt`, `gte`, `in` | Every type except Boolean. The order is the database's. |
| `contains`, `containsInsensitive`, `startsWith` | `String`. The text is matched as written, without wildcards. |

Conditions side by side must all hold. Combine others with `and`, `or` and `not`.

Declaring the exact column type [helps some filters and slows others](../deep-dives/postgresql-reads.md#equal-values-and-lists).

**Filtering and sorting reveal values, even if `read_field` hides them.** Implement `SqlAccess.queryable(model, field)` to refuse columns per caller. The default allows every column that opted in. The [notes server](../../examples/notes/main.blood) lets only administrators filter by email.

[PostgreSQL reads](../deep-dives/postgresql-reads.md#filters) covers nulls and the size of a filter.

## Filter by related rows

Mark a relationship `filterable: true` to use the related model's filter inside the owner's:

```blood
@PgGraph(owner: "NoteRow", parent: "authorId", filterable: true) pub author: MemberRow,
```

```graphql
{
  notes(filter: { author: { name: { eq: "Ada" } } }) { items { title } }
  members(filter: { notes: { some: { title: { contains: "plan" } } } }) { name }
}
```

| Relationship | Condition |
|---|---|
| One row | The filter itself. It holds if the related row exists and matches. `author: {}` only asks that it exists, and `not: { author: {} }` that it does not. |
| `many` | `some`, `every` and `none` of the related rows match. `every` and `none` also hold without any rows. |

## Page through a list

Add `page` and `cursors` to a root. The model needs a `key: true` column:

```blood
@PgGraph(page: "NoteConnection", cursors: true, order: "-created_at,id") pub notes: NoteRow,
```

```graphql
{
  notes(first: 20, after: "Y3Vyc29y") {
    totalCount
    edges { cursor node { title } }
    pageInfo { hasNextPage endCursor }
  }
}
```

Pass `endCursor` as `after` to get the next page, or use `last` with `before` to go backwards. The default is 100 rows and the most is 1,000.

Cursor pages follow the [Relay connection specification](https://relay.dev/graphql/connections.htm). Name the page type `…Connection` if your client is Relay. Without `cursors`, a page takes `limit` and `offset`, which get slower the further a client goes.

## Page within a relationship

Every `many` relationship accepts `limit` and `offset`. Add `page`, and optionally `cursors`, to return a connection for each parent:

```blood
@PgGraph(owner: "MemberRow", parent: "id", result: "authorId", many: true, name: "notes",
    page: "NoteConnection", cursors: true, order: "-created_at,id")
pub memberNotes: NoteRow,
```

```graphql
{ members { name notes(first: 5) { totalCount items { title } pageInfo { hasNextPage endCursor } } } }
```

- The size counts for each parent.
- Every parent has its own cursors. `after` applies to all parents of the field, so continue one parent's list in a query that selects only that parent.
- **A plain list without `limit` still returns every row.** More than 100,000 rows for all parents together are an error. With `page`, the default is 100 rows for each parent and the most is 1,000.

## Create the indexes

Paging is only fast with an index that ends with the key:

```sql
CREATE INDEX notes_by_age ON notes (tenant_id, created_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX notes_by_author ON notes (author_id, created_at DESC, id) WHERE deleted_at IS NULL;
```

These come from the [notes schema](../../examples/notes/schema.sql).

`contains` and `containsInsensitive` read every row of the list until the page is full. For large tables, create trigram indexes and set `trigram: true` on the column:

```blood
@graft.Object(expose: true) @PgModel(filter: true, sort: true, trigram: true) pub title: str,
```

```sql
CREATE EXTENSION pg_trgm;
CREATE EXTENSION btree_gin;
CREATE INDEX notes_contains ON notes USING gin (tenant_id, title gin_trgm_ops);
CREATE INDEX notes_contains_insensitive ON notes USING gin (tenant_id, lower(title) gin_trgm_ops);
CREATE STATISTICS notes_lower_title ON lower(title) FROM notes;
ANALYZE notes;
```

- **Create all of them before you set `trigram`.** Without them, a search can become much slower than without `trigram`.
- Use indexes that cover all rows. `pg_check` warns if either expression lacks a full trigram index.
- Begin the index with the columns of `rows` that are equal for all results. Otherwise a search in a small tenant reads the matches of all tenants.

[PostgreSQL reads](../deep-dives/postgresql-reads.md#indexes) has measurements.
