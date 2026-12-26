# PostgreSQL aggregates

[Aggregate rows](../how-to/aggregate-rows.md) shows how to declare and query them.

## Types

| Value | Type |
|---|---|
| `count` | `Int`, so more than 2,147,483,647 rows are an error |
| `sum` of integers | `String` with exact decimal digits, because sums can exceed 64 bits |
| `sum` of floats, and every `avg` | `Float` |
| `min`, `max` and `key` | The type of the column, with its enum, custom scalar and format |

- `sum` and `avg` exist for integer and float columns, and `min` and `max` also for text. `Boolean` columns can only be grouped. A `numeric` column that the model reads as text has no `sum`.
- Nulls do not count towards a column's values. `sum`, `avg`, `min` and `max` of nothing are null, and `count` is 0. Rows with a null key form a group of their own.
- NaN and infinity are field errors. A float sum beyond the range of `Float` fails the whole field with `Database read failed`. So does selecting the `min` of a type that has none in PostgreSQL, such as `uuid` in version 17. Use `group` alone for those.

## What totals reveal

`min`, `max` and a group of one row show a stored value as it is. Comparing totals under different filters can do the same: the sum for everyone, minus the sum for everyone but Ada, is Ada's value.

- `SqlAccess.rows` and soft deletes apply as for reads.
- `SqlAccess.queryable` is asked for every column that is filtered, grouped, sorted or aggregated. It allows opted-in columns by default.
- **`read_field` is not asked for the model's columns.** It sees the generated types instead: `NoteRowAggregate`, and `NoteRowKey`, `NoteRowSum`, `NoteRowAvg`, `NoteRowMin` and `NoteRowMax`. Like `visible`, it gets the selected values and always the `count`, except where [`indexed: true`](#extremes-without-a-count) leaves it out.
- A refused column in an argument fails the field before any SQL. A refused column among the values reports `Forbidden` where a query selects it, and the other values stay.

## Groups

- Sort by `count`, `key` or any aggregate. Groups sort by their keys last, so the order is total. Nulls sort [as in lists](postgresql-reads.md#filters).
- All parents of a field together get at most 100,000 groups, and more report `LIMIT_EXCEEDED`. Groups of a key that several parents share count for each of them.
- Each field runs one statement, also for all parents of a relationship and for aliases with equal arguments. The statement computes only the values that the query selects. An unknown time zone takes a second statement to report.

## Extremes without a count

Every statement counts, also if the query does not ask for it. That makes PostgreSQL read all matching rows, even if an index knows the `min` and `max`. A root aggregate with `indexed: true` leaves the count out if a query selects only `min` and `max`, without `filter` or `groupBy`. Over a million notes of one tenant this read about 10 pages instead of 5,900.

Without the right index, PostgreSQL may walk past the rows of every other tenant. So the count stays unless `pg_indexes` found, for each selected column, an index that

- begins with the columns of the row policy, in any order, and continues with the selected column,
- has the condition `deleted_at IS NULL` if the model has soft deletes, and otherwise none,
- is a valid B-tree with the default order, on a table without partitions, child tables or row-level security.

The policy must be `.All`, or compare columns with bound values and nothing else, such as `sql"t.tenant_id = $tenant AND t.author_id = $author"`. These columns must be integers, `uuid`, `text` or `varchar`. Any other policy keeps the count.

- **The indexes are read once.** If one is dropped while the server runs, these queries can become several times slower until it restarts.
- **Policies see a count of 1.** `visible` and `read_field` for the aggregate type get that instead of the real count if the query does not select it. A policy that hides small totals then hides these too.

## Periods

- An hour is the time at which it begins, with the type and format of the column. When daylight saving time ends, the clock shows one hour twice, and these are two groups.
- `timeZone` decides where a period begins, and is `UTC` by default. It takes names such as `Europe/Berlin` and follows daylight saving time. Abbreviations are refused. A name that PostgreSQL does not know is reported as `Unknown time zone`, except inside a transaction, where the failure stays `Database read failed`. `date` columns ignore it.
- **Periods without rows are left out, unless `emptyPeriods` asks for them.** They have a `count` of 0, and their other values are null. Sorting, `limit` and `offset` treat them like any group.
  - `from` and `to` are days, and the periods that contain them are included. Without them, the range begins or ends with the first or last period that has rows, so `emptyPeriods: {}` closes the gaps.
  - The range adds periods and never removes any. Use `filter` to leave out rows.
  - `groupBy` must be that one period. The range can have 10,000 periods for each parent, and more report `LIMIT_EXCEEDED`. A single row in the year 9999 is enough for that, so set `to` if a table has such dates.
  - In a relationship, a parent whose key is null has no groups at all.
