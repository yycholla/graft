# PostgreSQL reads

This page explains the SQL behind a [generated graph](../how-to/generate-a-postgresql-api.md), and how to keep it fast.

## Statements per query

| Selection | Statements |
|---|---|
| A root list | 1 |
| A relationship, for all parents together | 1 |
| `totalCount` on a page | 1 more |
| A filter on related rows | None more, it is part of the statement |
| An [aggregate](postgresql-aggregates.md), also for all parents | 1 |

So `{ notes { totalCount items { title author { name } } } }` runs three statements, whether the page has 1 note or 1,000. Relationships whose keys are all null skip SQL.

The statements of one request see different snapshots if other clients write in between. Use a transaction with a suitable isolation level if that matters.

## Filters

- One filter may have 100 conditions.
- `not` also matches rows for which the condition is unknown because of a null.
- A null comparison is an error, so that a missing variable cannot return every row. Use `isNull`. `filter: null` means no filter.
- Hidden columns can opt in too, and use their Blood type. Joined columns cannot, and `upper` formatted ones can only be sorted.
- Values are bound and cast to the column's type. One that does not fit, such as a malformed UUID, reports `Database read failed`.
- Nulls come last in ascending and first in descending order, as in PostgreSQL.
- Filters on a relationship apply to every parent.

### Time ranges

PostgreSQL reads each value with the column's own type, inside a subquery. It cannot see such a value when it plans, so for `lt`, `lte`, `gt` and `gte` it assumes that a third of the rows match. For a short time window it may then read far too many rows. Declare the type to avoid that:

```blood
@graft.Object(scalar: "DateTime") @PgModel(column: "created_at", format: "utc", type: "timestamptz", filter: true) pub createdAt: str,
```

- The column must be exactly `timestamptz`. A precision such as `timestamptz(0)` rounds values and a domain can refuse them, so the declaration could change which rows match. [`pg_check`](../how-to/check-the-database-at-startup.md) reports an error for them.
- Grouping the last day of 100,000 notes by author read 12 pages instead of 14,651. A window of a year read the same pages as before.
- Keep the statistics fresh, as autovacuum does by default. After 50,000 rows newer than the last `ANALYZE`, PostgreSQL took a wide window for a short one, and a page in title order took 22 ms instead of 3 ms. A second filter that matches few rows suffers too: counting or listing the notes of one small author in the last hour took 20–24 ms instead of 2–3 ms after 48,000 new rows, which is too few for autovacuum's default threshold on 600,000 rows. The extra time grows with the rows in the window. If you insert in bulk, run `ANALYZE` afterwards.
- A malformed time is always an error. Without the declaration, PostgreSQL may not notice it if no row gets that far.

### Filters on related rows

- Conditions see only rows that a read would return, so `SqlAccess.rows` and soft deletes of the related model apply. A hidden row counts as missing.
- **`SqlAccess.queryable` is asked for the relationship and for every column inside.** It receives the owner's model and the GraphQL field name, then the related model and its column. `select_field` is not asked.
- Filters can follow several relationships in a row, including ones through a bridge table. One filter may use 10 relationships, because each can cost a scan of the related table. They count towards the 100 conditions too.
- The key columns need types that PostgreSQL can compare without a cast, such as `uuid` with `uuid`.

A filter that follows a relationship [asks `queryable`](access-control.md#ways-around-read_field) at every step.

## Pages

| Field | Without a size | Most |
|---|---|---|
| Root list or page | 100 rows | 1,000 rows |
| Relationship with `page` | 100 rows for each parent | 1,000 rows for each parent |
| Relationship without `page` | **Every row**, up to the limit below | 1,000 rows for each parent if `limit` is given |

A relationship returns at most 100,000 rows for all parents together, with or without `page`. Parents can share a key, and then its rows count for each of them. Beyond that the field reports `Too many rows. Ask for smaller pages`. It never returns a shortened list.

### Cursors

- The model needs a `key: true` column. Generated orders end with the key, so pages neither repeat nor skip rows that stay unchanged.
- A cursor belongs to one `orderBy`, and any other refuses it. It encodes the order values of its row, and clients can decode them. Do not sort by a secret column.
- `totalCount` runs its own query only if it is selected.
- A cursor has at most 520,000 characters, which is about 390 KB of order values. A row with longer values has no cursor, so asking for it is an error. Limit the length of a text column that clients can sort by. A lower `variable_bytes` in [the limits](request-limits.md) can refuse a cursor earlier.
- A JSON `null` in a `jsonb` order column counts as a missing value, and the next page may be empty. Do not order by such a column.
- `hasPreviousPage` with `first`, and `hasNextPage` with `last`, only tell whether a cursor was given.

A cursor page starts at a value in an index, while `offset` makes PostgreSQL read and discard every row before the page.

The rows after a cursor can lie in several places of the index: first those that tie with it, then the others, and after those the nulls. If one comparison cannot describe them, the statement has a subquery for each place, up to six, and each has the whole policy and filter. PostgreSQL reads the next place only if the page is not full. Without an index on the order, each place that it reads can take a scan of its own.

### Offsets

From an offset of 3,000 rows and 10 page sizes on, a generated root list first picks the keys of its page, and then reads only those rows by key. Skipped rows cost less, but the time still grows with the offset.

- This needs an order that contains every `key: true` column. An `orderBy` always does. Otherwise end the `order` of the graph with the key.
- The key needs a unique index, or one that starts with the columns of `rows`. Without an index, PostgreSQL may scan the whole table for the page.
- If a key finds several rows, the page is read again with the plain statement.
- Relationships and `pg_page` calls always use the plain statement.

## Indexes

| For | Create an index on |
|---|---|
| A root with cursors | The columns of `rows` that are equal for all results, then the order, then the key: `(tenant_id, created_at DESC, id)` |
| A page within a relationship | The related key, then the order, then the key: `(author_id, created_at DESC, id)` |
| A plain relationship, or a filter that follows it | The related key |
| `contains` and `containsInsensitive` with `trigram: true` | [The equal columns of `rows`, then the text](../how-to/filter-sort-and-page.md#create-the-indexes), as GIN |

[`pg_check`](../how-to/check-the-database-at-startup.md) warns if no index starts with a relationship key.

These times were measured on one computer. Compare them with each other, not with yours.

| Read | With the index | Otherwise |
|---|---|---|
| A page 250,000 rows deep | 0.1 ms by cursor | 21 ms with `offset` |
| Five notes for each of 100 members with 3,000 notes | 1.5 ms | 213 ms for the full lists |
| Notes of a named author, among 300,000 | 0.6 ms | |
| Members without notes, among 1,000 | 2.8 ms | |

### Trigram indexes

`trigram: true` changes the SQL of `contains` and `containsInsensitive` from `strpos` to `LIKE`, which matches the same rows and can use a trigram index. Searches for fewer than three characters keep `strpos`, because the index cannot help them.

| One page of a list with an index for its order | `strpos` | `trigram` |
|---|---|---|
| A rare word, among 1,200,000 notes of a tenant | 550 ms | 4 ms |
| The same, `containsInsensitive` | 1,263 ms | 11 ms |
| A word in every second note | 3 ms | 3 ms |
| 20 characters from one title, among 1,200,000 notes | 570 ms | 15 ms |
| 20 characters from one title, among 1,000 notes | 4 ms | 25 ms |

- It is not the default, because PostgreSQL expects a `LIKE` to match few rows. Without the index it may read the whole table where `strpos` stops at a full page.
- Text that one row in 200 contains was also slower for the largest tenant: 29 instead of 3 ms.
- PostgreSQL ignores the statistics of a partial index on `lower(title)`. Without `CREATE STATISTICS`, a common word took 189 instead of 0.4 ms.
- Each index took 183 MB for 1,400,000 notes of 353 MB, and about 45 s to build. Both added 0.1 ms and 1.6 KB of write-ahead log to an insert. PostgreSQL collects new entries and merges them every 4 MB, and the insert that triggers this took over a second.

### What stays slow

- **`totalCount` visits every matching row**, whatever the page size. It took 340 ms for the 300,000 notes above. It runs only if it is selected.
- Inside `or`, a relationship cannot narrow the rows to read. Counting such notes took 146 ms.
