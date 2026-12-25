# Write to PostgreSQL

A write needs three separate opt-ins: columns on the model, a write field on the graph, and a `SqlWrite` policy at request time. Leaving out any one of them prevents the write.

## 1. Allow the columns

```blood
@derive(PgModel, graft.Object, sql.Row, std.Json)
@PgModel(table: "notes", deleted: "deleted_at")
pub struct NoteRow {
    @graft.Object(scalar: "UUID") @PgModel(key: true, format: "text") pub id: str,
    @graft.Object(expose: true) @PgModel(create: true, update: true) pub title: str,
    @PgModel(column: "tenant_id", assign: "create") pub tenantId: i64,
    @graft.Object(expose: true) pub locked: bool,
}
```

| Column attribute | Effect |
|---|---|
| `key: true` | Identifies the row for update and delete. Must be non-null and unique in the database. Mark several fields for a composite key. |
| `create: true` | Accepted by create. A non-`Option` field is required. |
| `optional: true` | A required column that create may omit so the database default applies. |
| `update: true` | Accepted by update. Omission keeps the stored value. Explicit null clears an `Option` field and is an error for others. |
| `assign: "create"` | Filled in by the write policy when creating a row, and absent from the input. Use `"update"` for updates, such as a last editor, or `"both"`. |

Input types follow the exposed GraphQL type, including enums and custom scalars. A hidden column on the list uses its Blood type.

## 2. Declare the writes

```blood
@derive(PgGraph)
pub struct NoteGraph {
    pub notes: NoteRow,
    @PgGraph(write: "create") pub createNote: NoteRow,
    @PgGraph(write: "update") pub updateNote: NoteRow,
    @PgGraph(write: "delete") pub deleteNote: NoteRow,
}
```

This generates the following fields. `locked` is readable but cannot be written. `tenantId` appears in neither input nor output because the server fills it in.

```graphql
type Mutation {
  createNote(input: NoteRowCreateInput!): NoteRow
  updateNote(id: UUID!, input: NoteRowUpdateInput!): NoteRow
  deleteNote(id: UUID!): NoteRow
}
```

Use `@PgGraph(mutation: "Write")` on the graph to rename the root, and `name` on a field to rename a write.

## 3. Write a policy

`graphed.Unrestricted` covers reads only. A graph with writes does not compile without a [`SqlWrite`](../../pkg/graphed/write.blood) provider. `UnrestrictedWrites` is the explicit opt-in for trusted tools.

```blood
priv layer TenantWrites(tenant: i64): SqlWrite {
    fn write_rows(model: str, action: WriteAction, args: std.json.Value) -> RowScope {
        if model != "NoteRow" || action == .Delete { return .Deny }
        .Where { predicate: sql"t.tenant_id = $tenant" }
    }
    fn assign(model: str, action: WriteAction, field: str) -> Option<std.json.Value> {
        if field == "tenantId" { return .Some(graft.id_value(tenant)) }
        .None
    }
}

provide { MemberReads, TenantWrites(tenant), SqlTransaction, NoteGraph.Routes, PgResolver } {
    registry.execute_atomic(document, operation_name, variables_json)?
}
```

- `.Deny` returns `Forbidden` before any SQL.
- `.Where` must hold for the row that the write leaves behind. An update also needs it to hold for the stored row, so a caller cannot move a row out of its scope.
- `assign` fills the `assign` columns. Take these values from the session.
- **Rows that a foreign key refers to are not checked.** Validate them in the predicate or with a composite foreign key.

`execute_atomic` rolls back the whole operation if any write fails.

## Write many rows, or upsert

Four more kinds of write change several rows, or either create or update one row. Each is one statement that changes everything or nothing.

```blood
@PgGraph(write: "createMany") pub createNotes: NoteRow,
@PgGraph(write: "updateMany", limit: 200) pub updateNotes: NoteRow,
@PgGraph(write: "deleteMany") pub deleteNotes: NoteRow,
@PgGraph(write: "upsert", conflict: "tenantId,slug") pub saveNote: NoteRow,
```

```graphql
createNotes(input: [NoteRowCreateInput!]!): [NoteRow!]
updateNotes(filter: NoteRowFilter!, input: NoteRowUpdateInput!): NoteRowBatch
deleteNotes(filter: NoteRowFilter!): NoteRowBatch
saveNote(input: NoteRowCreateInput!): NoteRow

type NoteRowBatch { count: Int!  items: [NoteRow!]! }
```

The policy must also allow the kind. The default is no:

```blood
fn broad(model: str, write: BroadWrite) -> bool { model == "NoteRow" && write != .DeleteMany }
```

- One write changes at most 1,000 rows. Set `limit` from 1 to 10,000 to change that.
- `createMany` needs PostgreSQL 17 or later.
- `updateMany` and `deleteMany` need a column with `filter: true` or a `filterable` relationship.
- `conflict` names the Blood fields of a unique index. Each must be required and set on create. Put the tenant column into that index.

[PostgreSQL writes](../deep-dives/postgresql-writes.md) explains how policies see these writes, what an upsert reveals, and which error each failure reports.
