# Aggregate rows

`aggregate: true` on a graph field counts and summarizes rows instead of returning them. It works on a root and on a relationship:

## 1. Opt in

```blood
@graft.Object(expose: true) @PgModel(aggregate: true) pub words: i32,
@graft.Object(scalar: "UUID") @PgModel(column: "author_id", format: "text", group: true) pub authorId: str,

@PgGraph(aggregate: true) pub noteStats: NoteRow,
@PgGraph(owner: "MemberRow", parent: "id", result: "authorId", aggregate: true, name: "noteStats") pub memberStats: NoteRow,
```

`aggregate` on a column allows `sum`, `avg`, `min` and `max`. `group` allows `groupBy`. A model without either can still be counted.

**Aggregates reveal values**, so refuse sensitive columns in `SqlAccess.queryable`. See [What totals reveal](../deep-dives/postgresql-aggregates.md#what-totals-reveal).

## 2. Ask for totals

```graphql
{
  noteStats(filter: { title: { contains: "plan" } }, groupBy: [authorId], orderBy: [{ sum: { words: DESC } }], limit: 10) {
    key { authorId }
    count
    sum { words }
    avg { words }
    max { words }
  }
  members { name noteStats { count sum { words } } }
}
```

- Without `groupBy` the list has one row for everything that matches, also if nothing does.
- A group shows only the keys in `groupBy`. Selecting another one is an error, so that it cannot be mistaken for null.
- `limit` is 100 groups by default and at most 1,000, for each parent. Continue with `offset`. All parents of a field together get at most 100,000 groups, and more report `LIMIT_EXCEEDED`.

## Group by time

`periods` lets a column be grouped by `hour`, `day`, `week`, `month`, `quarter` or `year`. The column does not need `group` or `aggregate`. A `timestamptz` column must have the `utc` format, and a `date` column the `text` format. A date has no hours.

```blood
@graft.Object(scalar: "DateTime") @PgModel(column: "created_at", format: "utc", periods: "day,month") pub createdAt: str,
```

```graphql
{
  noteStats(groupBy: [createdAtMonth], timeZone: "Europe/Berlin", emptyPeriods: { from: "2026-01-01", to: "2026-12-31" }) {
    key { createdAtMonth }
    count
  }
}
```

- Each key is the first day of its period as text, such as `2026-03-01`. Weeks begin on Monday.
- `timeZone` decides where a period begins, and is `UTC` by default. It takes names such as `Europe/Berlin`.
- Periods without rows are left out, unless `emptyPeriods` asks for them. `emptyPeriods: {}` closes the gaps between the first and the last period that has rows.
- For a period that is not listed here, add a generated column to the table and group by that.

## Keep it fast

Every matching row is read. Index the filter and relationship keys, and set a statement timeout.

### Read extremes from an index

`indexed: true` on a root aggregate leaves out the count if a query selects only `min` and `max`, without `filter` or `groupBy`. PostgreSQL can then read them from the ends of an index:

```blood
@PgGraph(aggregate: true, indexed: true) pub noteStats: NoteRow,
```

```sql
CREATE INDEX notes_by_age ON notes (tenant_id, created_at) WHERE deleted_at IS NULL;
```

At startup, `pg_indexes` finds the indexes that fit. Return them from the policy:

```blood
let found = graphed.pg_indexes<NotesGraph>()?

layer MemberPolicy(me: Viewer, found: Vec<graphed.PgIndex>): graft.Access, graphed.SqlAccess {
    fn indexes() -> Vec<graphed.PgIndex> { found.clone() }
    // ...
}
```

The field runs its usual statement unless an index fits the [row policy and the selected columns](../deep-dives/postgresql-aggregates.md#extremes-without-a-count), so a missing index costs nothing. [`pg_check`](check-the-database-at-startup.md) warns if no index can fit. Restart the server after you drop such an index.

[PostgreSQL aggregates](../deep-dives/postgresql-aggregates.md) covers the result types, nulls, daylight saving time and limits.
