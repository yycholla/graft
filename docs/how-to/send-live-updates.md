# Send live updates

A `watch` field in a [generated graph](generate-a-postgresql-api.md) tells subscribers which rows of a model changed. PostgreSQL announces the change, and the row is then read under the policy of each subscriber.

You need a server that [streams subscriptions](stream-subscriptions-over-http.md), and the `graphed.pg` package from `pkg/graphed_pg`:

```blood
Dep { name: "graphed.pg", source: .Git { url: "https://github.com/yycholla/graft.git", tag: "v0.0.1", path: "pkg/graphed_pg" }, caps: [.Clock, .Fs, .Net, .Random] }
```

## 1. Declare the field

```blood
@PgGraph(watch: true) pub noteChanged: NoteRow,
```

```graphql
type Subscription {
  noteChanged: NoteRowChange!
}
type NoteRowChange {
  action: ChangeAction!   # CREATED, UPDATED or DELETED
  id: UUID!               # every `key: true` column, which must be exposed
  row: NoteRow            # null after DELETED
}
```

Name the root with `@PgGraph(subscription: "Live")` on the graph, and a field with `name`.

## 2. Add a trigger

The trigger calls `pg_notify` on the channel `graphed_changes`. The payload is a JSON object with the `topic`, the `action`, and the `key` by database column:

```sql
PERFORM pg_notify('graphed_changes', json_build_object(
    'topic', 'notes:' || NEW.tenant_id,
    'action', CASE
        WHEN NEW.deleted_at IS NOT NULL THEN 'DELETED'
        WHEN TG_OP = 'INSERT' OR OLD.deleted_at IS NOT NULL THEN 'CREATED'
        ELSE 'UPDATED' END,
    'key', json_build_object('id', NEW.id))::text);
```

The [notes schema](../../examples/notes/schema.sql) has the whole function and its triggers. **Keep row contents out of the payload**, because anyone who can connect to the database can listen.

## 3. Choose who may listen

Implement [`graphed.SqlWatch`](../../pkg/graphed/watch.blood) in the request's policy. Return the topic that the trigger writes, from trusted session data, or `.None` to refuse:

```blood
fn topic(model: str) -> Option<str> {
    if model == "NoteRow" { .Some("notes:${me.tenant}") } else { .None }
}
```

## 4. Listen

Run [`graphed.pg.listen`](../../pkg/graphed_pg/listen.blood) on one thread per server process, with `graft.Topics.Memory` shared by all threads. `follow_changes` in the [notes server](../../examples/notes/main.blood) shows how to start and stop it.

Connect to PostgreSQL directly. PgBouncer in transaction mode does not deliver notifications.

## 5. Stream

Provide `NotesGraph.Streams` with `NotesGraph.Routes` and `PgResolver` for `stream_with`.

## 6. Share reads between subscribers (optional)

By default each subscriber reads the changed row for itself. If many subscribers have the same row policy, let them share the read.

1. Provide `graphed.RowReads.Shared(graphed.RowReadLimits {})` next to `graft.Topics.Memory`. Pass the `graft.Topics` that it provides to both `listen` and the subscribers.
2. Provide `NotesGraph.SharedStreams` in place of `NotesGraph.Streams`, and add `graphed.RowReads` to the `needs` of the functions in between.
3. Let all subscribers read from one database with one login that is not a superuser.
4. In `SqlAccess.rows`, only compare columns with parameters, as in `t.tenant_id = $tenant`.

A read that could depend on the session, for example through row-level security or `current_setting`, is not shared. [Which reads are shared](../deep-dives/subscription-delivery.md#sharing-the-read-of-a-row) has the full list, and says how to see whether it works.

## 7. Prepare the clients

**Clients must read the current state again after they reconnect.** Subscribe first and then query, so that nothing falls in between. [Subscription delivery](../deep-dives/subscription-delivery.md#changes-in-postgresql) explains which changes are not reported.
