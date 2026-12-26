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
- **`read_field` is not asked for the model's columns.** It sees the generated types instead: `NoteRowAggregate`, and `NoteRowKey`, `NoteRowSum`, `NoteRowAvg`, `NoteRowMin` and `NoteRowMax`. Like `visible`, it gets the selected values and always the `count`, except on a field with [`indexed: true`](#extremes-without-a-count).
- A refused column in an argument fails the field before any SQL. A refused column among the values reports `Forbidden` where a query selects it, and the other values stay.

## Groups

- Sort by `count`, `key` or any aggregate. Groups sort by their keys last, so the order is total. Nulls sort [as in lists](postgresql-reads.md#filters).
- All parents of a field together get at most 100,000 groups, and more report `LIMIT_EXCEEDED`. Groups of a key that several parents share count for each of them.
- Each field runs one statement, also for all parents of a relationship and for aliases with equal arguments. The statement computes only the values that the query selects. An unknown time zone takes a second statement to report.

## Extremes without a count

Every statement counts, also if the query does not ask for it. That makes PostgreSQL read all matching rows, even if an index knows the `min` and `max`. A root aggregate with `indexed: true` leaves the count out if a query selects only `min` and `max`, without `filter` or `groupBy`. Over a million notes of one tenant this read about 10 pages instead of 5,900.

- **It needs an index** that begins with the columns of the row policy and continues with the aggregated column. With an index on the aggregated column alone, PostgreSQL may walk past the rows of every other tenant. For a tenant with a tenth of a million rows, all at the far end, that took 225 ms instead of 34 ms.
- **Policies do not see the count.** `visible` and `read_field` for the aggregate type get no `count` unless the query selects it. Do not use it with a policy that hides small totals.
- A `filter` keeps the count, because the index may not cover it.

## Periods

- An hour is the time at which it begins, with the type and format of the column. When daylight saving time ends, the clock shows one hour twice, and these are two groups.
- `timeZone` decides where a period begins, and is `UTC` by default. It takes names such as `Europe/Berlin` and follows daylight saving time. Abbreviations are refused. A name that PostgreSQL does not know is reported as `Unknown time zone`, except inside a transaction, where the failure stays `Database read failed`. `date` columns ignore it.
- **Periods without rows are left out, unless `emptyPeriods` asks for them.** They have a `count` of 0, and their other values are null. Sorting, `limit` and `offset` treat them like any group.
  - `from` and `to` are days, and the periods that contain them are included. Without them, the range begins or ends with the first or last period that has rows, so `emptyPeriods: {}` closes the gaps.
  - The range adds periods and never removes any. Use `filter` to leave out rows.
  - `groupBy` must be that one period. The range can have 10,000 periods for each parent, and more report `LIMIT_EXCEEDED`. A single row in the year 9999 is enough for that, so set `to` if a table has such dates.
  - In a relationship, a parent whose key is null has no groups at all.
