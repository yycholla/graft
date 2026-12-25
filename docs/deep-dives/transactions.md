# Transactions

A mutation can contain several writes. The function that you call decides what happens when one of them fails:

| | `execute`, `respond` | `execute_atomic`, `respond_atomic` |
|---|---|---|
| Transaction | None | One around all writes of the operation |
| A nullable field fails | Later writes still run | Later writes do not run |
| Stored afterwards | Writes that succeeded | Nothing |
| `data` | Partial | `null` |
| Specification | Conforms | [Deviates](../../CONFORMANCE.md#deviations), because the partial data would describe writes that were rolled back |

Use the atomic functions unless each write makes sense alone.

## Without a transaction

Each top-level response key runs in selection order, including its nested fields. Merged occurrences of the same key run once. Different aliases always run separately.

A nullable error allows later writes to continue. An error that nulls the root stops them. Earlier writes stay stored in both cases, and the client must work out from `errors` which ones happened.

## With a transaction

1. Graft validates, authorizes and coerces as usual. A refused request opens no transaction.
2. `Transaction.start` runs. Queries, and mutations that select no write, skip it.
3. The writes run in order, and all nested fields are resolved inside the transaction.
4. If the response has no error, `Transaction.finish` commits. Otherwise `Transaction.cancel` rolls back, and the response has `data: null` with the original error paths.

Any error counts, including one in a nested field that has nothing to do with the write. A `read_field` that refuses a field of the created row therefore undoes the write.

## When the commit fails

A failed start, finish or cancellation raises `QueryError.TransactionFailed`, with the code `TRANSACTION_FAILED` and status 500 over HTTP. **A failed commit may still have been applied**, for example when the connection broke after PostgreSQL received it. Read the data again before you retry, or make the write safe to repeat, such as with an [upsert](../how-to/write-to-postgresql.md#write-many-rows-or-upsert).

## What takes part

`graphed.SqlTransaction` routes ordinary SQL statements and batches through the active handle, and blocks the commit after a failed database call. Outside the transaction it uses Blood's `sql.ReadOnly` layer.

- Provide it **before** the application service. A service that captured the database earlier writes outside the transaction.
- Scripts, explicit handles, nested transactions and savepoints are unsupported in this layer.
- External calls and in-memory updates cannot roll back. An event that is published inside a transaction is sent even if it rolls back. A `pg_notify` is not, so [live updates](../how-to/send-live-updates.md) are safe here.

To use another database or resource, implement `graft.Transaction` with `start`, `finish` and `cancel`. A failed `start` must leave nothing open, and `cancel` must still work after a failed `finish`.
