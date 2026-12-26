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

### Equal values and lists

For `eq` and `in`, declare the exact column type with `@PgModel(type: "uuid", filter: true)`. Supported types are `timestamptz`, `uuid` and `text` for a `str`, `bigint` and `integer` for an integer, and `boolean`. PostgreSQL then plans for the values themselves instead of an average one. **This can make a page faster or slower, so measure it with your data.**

| First 50 of 1,200,000 rows, on one computer | Undeclared | Declared |
|---|---|---|
| `in` with a value that no row has | 513 ms | 2 ms |
| `eq` with an author of 80% of the rows, in another order | 3,517 ms | 3 ms |
| `eq` with an author of 0.5% of the rows, all old, newest first | 33 ms | 429 ms |

- The last row is the risk. PostgreSQL assumes that matching rows are spread evenly over the order, walks it, and finds them only at its end. An index on the column and then the order, such as `(author_id, created_at DESC, id)`, avoids that. Declare a column if it has such an index for the orders that clients use, or if they often ask for values that few rows have.
- `totalCount` and aggregates read every match, so they do not have this risk.
- `varchar(n)`, `char(n)`, `citext`, enums and domains cut, refuse or compare values in their own way, so they cannot be declared. `pg_check` reports a declaration that is not the exact type. A collation is fine, because the column's own still applies.
- `ne` and values without a declaration keep the subquery.

### Filters on related rows

- Conditions see only rows that a read would return, so `SqlAccess.rows` and soft deletes of the related model apply. A hidden row counts as missing.
- **`SqlAccess.queryable` is asked for the relationship and for every column inside.** It receives the owner's model and the GraphQL field name, then the related model and its column. `select_field` is not asked.
- Filters can follow several relationships in a row, including ones through a bridge table. One filter may use 10 relationships, because each can cost a scan of the related table. They count towards the 100 conditions too.
- The key columns need types that PostgreSQL can compare without a cast, such as `uuid` with `uuid`.

A filter that follows a relationship [asks `queryable`](access-control.md#ways-around-read_field) at every step.

### Time ranges

Without a type declaration, PostgreSQL cannot see the filter value when it plans a query. It assumes that `lt`, `lte`, `gt` and `gte` each match a third of the rows, and may read the whole table for one hour of it.

If a time range is the only condition in the `filter` of a root aggregate, `updateMany` or `deleteMany`, the SQL also has a second range that PostgreSQL can see. This needs a column with `format: "utc"` and no declared type. With `type: "timestamptz"`, PostgreSQL can plan the exact range directly. The second range is up to two days wider and never decides which rows match, so a `timestamp`, `date` or domain column keeps its own rules. Lists, and filters with another condition, do not get it, because the estimate could then draw PostgreSQL away from a better index.

The estimate comes from the statistics of the table. After a large import, run `ANALYZE`, or a range over the new rows can take about twice as long as without this.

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

A generated root list saves work on the rows that a large offset skips, but the time still grows with the offset. The order must contain every `key: true` column. An `orderBy` always does. Otherwise end the `order` of the graph with the key.

- From 1,000 rows on, only the rows of the page are formatted.
- From 10,000 rows and 10 page sizes on, the page is found by key, so that the skipped rows can stay inside an index. The statement does this only if PostgreSQL proves that a key has one row: a unique B-tree index without a `WHERE` whose key columns are all part of the model key. Each index key must use the column’s collation and the default operator class. The model key columns must be non-nullable.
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

`trigram: true` lets `contains` and `containsInsensitive` use a trigram index. The query uses `LIKE` on the last space-separated word with at least three characters, keeping only the last 12 characters of long ASCII words. When that covers only part of the search, `strpos` checks the full text. Searches without a qualifying word use only `strpos`.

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
