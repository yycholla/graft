# PostgreSQL writes

[Write to PostgreSQL](../how-to/write-to-postgresql.md) shows how to declare writes. This page explains how a write is decided.

## One statement

- Each write is one statement with a single bound JSON object for input values, or a list of them for `createMany`. An upsert binds a second object with its changes. PostgreSQL casts them to the table's column types. Columns that an input leaves out are not checked, so a `NOT NULL` domain behaves like `NOT NULL` on the column. Other SQL text comes from validated identifiers and trusted predicates.
- Writes return the stored row through `RETURNING`, and selections can include relationships.
- With `deleted` set, delete stores `now()` in that column. Otherwise it removes the row.

The derive refuses to write joined projections, `upper` formatted columns and the soft-delete column.

## The policy

`write_rows` receives the model, the action and `args`, which hold the client's input.

- `.Deny` returns `Forbidden` before any SQL. Inspect `args` to restrict individual columns or values. `graft.Access.select_field` also runs with the mutation root as owner.
- For create, a `.Where` predicate checks the proposed row. Columns filled by database defaults or triggers are still null at that point, so a predicate on them rejects the row.
- For update, the predicate must hold for the stored row and for the row after the change. A caller cannot move a row out of its scope.
- Update and delete also apply `SqlAccess` and skip soft-deleted rows. A missing row and a row outside the scope both report `Not found`.
- The policy does not check rows referenced by a foreign key. Validate those in the predicate or with a composite foreign key.

`assign` receives each `assign` column by its Blood field name. PostgreSQL casts the value like client input, and the predicate checks the row that contains it. Returning `.None`, or null for a non-`Option` field, cancels the write before any SQL with `Database write failed`. The default implementation returns `.None`.

## Many rows

- `write_rows` runs once per statement, with `.Create`, `.Update` or `.Delete`. An upsert asks for both `.Create` and `.Update` and needs both. Check that your policy understands `args`: `input` is a list for `createMany`, and a `filter` replaces the row keys. A predicate that counts stored rows does not see the other rows of the same statement.
- `assign` also runs once per statement. Only `key` columns of `createMany` get a value for each row.
- One write changes at most 1,000 rows. Set `limit` from 1 to 10,000 to change that. More rows report `LIMIT_EXCEEDED` and change nothing. The [request limits](request-limits.md) apply as well.
- `createMany` returns rows in input order and needs PostgreSQL 17 or later. All rows must give the same fields, because an omitted field takes the database default. One refused row refuses all of them.
- `updateMany` and `deleteMany` need a column with `filter: true` or a `filterable` relationship. `SqlAccess.queryable` applies to the [filter](../how-to/filter-sort-and-page.md) as it does for reads. Rows outside the read or write scope do not match and are not counted. If the change would move any row out of the write scope, nothing changes and the write reports `Forbidden`.
- A filter that matches every row by its form, such as `{}` or `{not: {or: []}}`, reports `BAD_USER_INPUT`. Graft does not recognize every such condition, for example `{or: [{points: {gt: 0}}, {points: {lte: 0}}]}`. The limit still applies.

## Upserts

- `conflict` names the Blood fields of a unique index. Each must be required and set on create. With `deleted` set, the index may cover only live rows (`WHERE deleted_at IS NULL`), so that a deleted row does not block a new one. An upsert never restores a deleted row.
- On a conflict, an upsert changes the given fields that have `update: true`, and the columns assigned on update. Other given fields only apply to a new row.
- The stored row must be readable and inside the update scope. Otherwise the upsert reports `Forbidden`, without saying whether the row belongs to someone else, is deleted or was refused. The caller can still conclude that the value is taken. Put the tenant column into the unique index to prevent that. A conflict with any other unique index reports `CONFLICT`.

## Errors

| Failure | Message | Code |
|---|---|---|
| The policy refused before SQL | `Forbidden` | `FORBIDDEN` |
| The new row is outside the scope of the policy | `Forbidden` | `FORBIDDEN` |
| Update or delete: no permitted row matches | `Not found` | `NOT_FOUND` |
| Unique, foreign key or check constraint | `Constraint violation` | `CONFLICT` |
| Too many rows | `One write can change at most 1000 rows` | `LIMIT_EXCEEDED` |
| Another database error | `Database write failed` | `DATABASE_ERROR` |

Generated write fields are nullable, so a failure does not remove the results of other writes. Use [`execute_atomic`](transactions.md) to roll back all of them.
