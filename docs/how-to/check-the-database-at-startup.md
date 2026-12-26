# Check the database at startup

[`pg_check`](../../pkg/graphed/verify.blood) compares a graph with the connected database. A mistyped column is then reported before the server takes requests, instead of as `Database read failed` in a query. Run it after migrations, with the role that serves requests:

```blood
provide { sql.pg.Pooled(pool), sql.ReadOnly } {
    let problems = graphed.pg_check<NotesGraph>()?
    for problem in problems { std.sys.Stdio.eprintln(problem.text()) }
    if graphed.has_errors(problems) { return 1 }
}
```

```text
error: NoteRow.title: public.notes.titel does not exist
error: Mutation.deleteNote: the role needs UPDATE on public.notes.deleted_at, because this delete is soft
warning: MemberRow.notes: no index starts with public.notes.author_id, so this relationship scans the whole table
```

Each `PgProblem` has a `severity`, the `owner` and `field` in the graph, and a `message`. Messages name tables and columns, so keep them from clients.

## What it reports

| Severity | Reported |
|---|---|
| Error | Missing tables, bridge tables and columns, including those in `order`, `column`, `deleted`, `via` and `target`. |
| Error | Columns that the Blood type or `format` cannot read, and nullable columns behind a non-`Option` field. |
| Error | Columns that do not have exactly the `type` that the model declares, but another one, a length or precision such as `timestamptz(0)`, or a domain. |
| Error | Keys, filters and orders that PostgreSQL cannot compare without a cast, and orders by a type that has none, such as `box`. |
| Error | `uuid` relationships from a column that never holds a UUID, such as a date. |
| Error | Creates that leave out a `NOT NULL` column without a default, writes to generated columns or read-only views, and soft deletes in a column that cannot store a time. |
| Error | Missing `USAGE`, `SELECT`, `INSERT`, `UPDATE` or `DELETE`, for the table or for each column. |
| Warning | A `key` or the key of a relationship without `many` that has no unique index, and relationship keys that no index starts with. |
| Warning | Fields with [`indexed: true`](aggregate-rows.md#read-extremes-from-an-index) on a table without an index for `min` and `max`. |
| Warning | A `trigram: true` column without full trigram indexes on the column and its lowercase expression. |
| Warning | Inputs that accept null for a `NOT NULL` column, and `required` relationships whose key can be null. |
| Warning | `text` relationship keys with `format: "upper"` or of type `char(n)`, whose text differs from the stored value. |
| Warning | Nullable columns of a foreign table behind a non-`Option` field. |
| Warning | Types that only fit some values, such as `bigint` read as `i32` or `u64`. |

It also checks that `createMany` has PostgreSQL 17 and no foreign table, that the `conflict` columns of an upsert have a unique index, and that aggregated types have a `min` and `max`.

It runs at most seven read-only statements, however large the graph is. It fails with a `sql.Error` if the database does not answer.

## What it cannot see

- It cannot see row-level security, privileges on sequences, the labels of enums, or anything that your access policies and own SQL refer to.
- PostgreSQL does not say which columns of a view can be null, so those are not compared. Views are not checked for indexes either, not even for the `conflict` of an upsert.
- A `BEFORE INSERT` trigger may fill in a missing column, so on such a table that is only a warning.
- Fields whose type has its own `sql.FromVal` are not checked for their column type.
- A catalog that the role cannot read gives a warning.
