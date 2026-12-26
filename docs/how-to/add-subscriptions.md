# Add subscriptions

## 1. Declare a stream

Mark a stream on a `@derive(graft.Query)` service with `@graft.subscription`. It returns a `graft.Stream<T>`, whose id your event source chooses.

```blood
@derive(graft.Query)
priv service Board {
    fn messages() -> Vec<str>
    @graft.mutation
    fn post(input: Message) -> Result<Option<str>, BoardError>
    @graft.subscription(name: "posted")
    fn watch() -> Result<graft.Stream<str>, BoardError>
}
```

This is part of the [example server](../../examples/server/main.blood), which you can run.

## 2. Supply events

[`graft.Topics`](../../pkg/graft/topics.blood) delivers events inside one server process. Publish to a topic, and forward `next` and `close` to it:

```blood
priv layer Board.Session(user: str): Board, graft.EventFeed needs { Store, graft.Topics } {
    fn messages() -> Vec<str> { Store.all() }
    fn post(input: Message) -> Result<Option<str>, BoardError> {
        if input.text.is_empty() { return .Err(.Empty) }
        if input.text.len() > LONGEST { return .Err(.Long) }
        let line = "$user: ${input.text}"
        Store.add(line)
        let _ = graft.Topics.publish("posted", graft.event("posted", line))
        .Ok(.Some(line))
    }
    fn watch() -> Result<graft.Stream<str>, BoardError> {
        let .Some(id) = graft.Topics.listen("posted") else { return .Err(.Full) }
        .Ok(graft.Stream { id })
    }
    fn next(stream: u64) -> graft.SourceEvent { graft.Topics.next(stream) }
    fn close(stream: u64) { graft.Topics.close(stream) }
}
```

- Name the event after the GraphQL field, here `posted`, and not after the Blood function.
- Build topic names from trusted values, such as the caller's tenant.
- Publish after a write is committed. An event published inside a transaction is sent even if the transaction rolls back.
- Provide `graft.Topics.Memory(graft.TopicLimits {})` once and share it between all requests.
- Every subscriber gets a copy of the event. `TopicLimits.waiting` limits how many may wait for one subscriber, and `waiting_bytes` how much memory they use. If clients choose the content, publish an id and let a resolver read the rest.

## 3. Send them to clients

[Stream subscriptions over HTTP](stream-subscriptions-over-http.md), or read the responses yourself:

```blood
let s = registry.subscribe(document, operation_name, variables_json)?
defer { graft.Subscription.cancel(move s) }
match s.next() {
    .Response { body } => send(body),
    .Failed { fault } => stop(fault.message),
    .Waiting | .Done => (),
}
```

- Provide the generated `Board.Streams` and `Board.Routes` layers around this.
- `cancel` closes the source. The compiler requires it on every path, and the source closes exactly once.
- `run_subscription` sends every response to a `graft.EventSink` until the stream ends or the sink returns false.
- `subscribe` fails with a `RequestError`. Send `graft.refusal([error])` to the client. See the [tests](../../pkg/graft/subscribe_tests.blood).

## Use another source of events

- Implement `graft.EventFeed` over your own source. Its `next` waits for an event. When there is none, return `Waiting` at least about once a second, because nothing can cancel a call that waits.
- Hand-built schemas implement `graft.EventSource` instead.
- For events that must reach every server process, publish the messages of your broker to `Topics`. [Live updates](send-live-updates.md) do this with PostgreSQL.

Events can be lost. [Subscription delivery](../deep-dives/subscription-delivery.md) says when, and what clients must do about it.
