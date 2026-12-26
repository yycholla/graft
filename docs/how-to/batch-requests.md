# Accept batches of operations

Apollo's `BatchHttpLink` and similar clients put several operations into one POST, as a JSON array. [`graft.http.batch`](../../pkg/graft_http/batch.blood) runs each one and answers with an array in the same order.

Call it after signing in, and do everything that belongs to one operation inside the closure:

```blood
let answers = graft.http.batch(req, graft.http.BatchConfig {}, { one => match graft.http.look_up(one, user) {
    .Ok(ready) => execute(registry, user, ready),
    .Err(refusal) => refusal,
} })
if answers is .Some(response) { return .Reply(response) }
// An ordinary request goes on as before.
```

`execute` stands for your own function around `limited`, `remember` and `respond`. Leave out `look_up` and `remember` if you do not use [persisted queries](use-persisted-queries.md).

## Good to know

- Operations run one after another on one worker. Each has its own transaction, and counts by itself towards the [limits of the user](limit-each-user.md).
- `BatchConfig.operations` allows 10 operations. A longer or an empty batch gets 422.
- The status is 200, unless all operations ended with the same other status. Then the batch has that status and its headers, such as `Retry-After`.
- Subscriptions cannot be part of a batch.
