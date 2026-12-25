# Run your own SQL

Use these when a [generated graph](generate-a-postgresql-api.md) cannot express a query.

## Load rows for a generated model

[`PgModel`](../../pkg/graphed/postgres.blood) gives a row struct its table reference and `SELECT` projection. The table alias is `t`, and `joined: true` selects a column from `j`.

- `pg_page<T>` reads one page of a root.
- `pg_related<T>` reads the children of many parents at once.
- For custom policies or queries outside the generated subset, implement `PgRoutes.load` in a request layer with `needs { sql.Db }`. Provide that layer with `PgResolver` to call `registry.execute`. Dispatch by owner and schema field. Choose authorized predicates and ordering in application code, and pass request values through bound SQL interpolation. Use `properties` for registered scalar fields. The adapter returns a generic database error to clients.

## Read a page

`pg_page<T>` accepts a boolean predicate without WHERE and binds LIMIT and OFFSET in PostgreSQL. The default page size is 100, capped at 1,000. Negative limits and offsets fail. A list takes one read. A connection takes a second read for totalCount, including empty pages. For consistent snapshots under concurrent writes, supply a transaction with suitable isolation.

## Read related rows

`pg_related<T>` deduplicates non-null parent keys and sends one bound JSON array per relationship batch. Set `PgRelation.kind` to UUID, text or integer. Supply a trusted `join` fragment (empty for direct relations), a boolean `predicate` without WHERE, a key expression in `column` and deterministic ordering. The adapter groups projected rows by the result key and restores parent order. A UUID may have any spelling that PostgreSQL accepts. Other keys must have the same text on both sides, and a row that matches no parent is an error. A `many` relation returns at most 100,000 rows for all parents together, so end its ordering with `LIMIT 100001` to keep the statement bounded too. A missing match yields null or an empty list. All-null keys skip SQL.

## Any other source

A service operation can run any SQL or call any other service. Return one result per key from a [computed field](define-a-schema.md#add-a-related-or-computed-field), and load all keys with one statement. The [SQL example](../../pkg/graphed/resolver_tests.blood) groups posts with `sql.load_many`.

**Raw SQL and `pg_select` bypass `Access` and `SqlAccess`.** Scope your own reads, counts and pages. Bind request values with SQL interpolation, and never join them into the text.

To keep the cost of one request bounded, use `sql.QueryBudget` and a statement timeout, as the [notes server](../../examples/notes/main.blood) does.
