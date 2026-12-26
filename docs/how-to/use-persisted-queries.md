# Use persisted queries

A client can send the SHA-256 of a document instead of its text. Choose a mode:

| Mode | Purpose |
|---|---|
| Automatic, the default | Saves bandwidth. Restricts nobody. |
| Allowlist, `strict: true` | Runs only the queries that you list. |

## 1. Look up the hash

[`graft.http.expand`](../../pkg/graft_http/persisted.blood) returns an ordinary request for `start` and `respond`. Call it after signing in, and use only the request that it returns. `REGISTRY` is the schema [as a constant](serve-over-http.md#build-the-schema-once):

```blood
fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome {
    let .Some(user) = sign_in(req, token) else { return .Reply(unauthorized()) }
    let .Some(registry) = REGISTRY else { return .Reply(http.Response.status(500)) }
    let ready = match graft.http.expand(registry, req, user) {
        .Ok(value) => value,
        .Err(refusal) => return .Reply(refusal),
    }
    if graft.http.start(registry, meta, ready) is .Some(outcome) { return outcome }
    provide { graft.Unrestricted, Board.Session(user), Board.Routes } { .Reply(graft.http.respond(registry, ready)) }
}
```

`StreamHandler.stream` receives the expanded request and needs no change. Add `graft.http.Documents` to the `needs` of the layer.

### With limits for each user

`expand` also validates and stores new documents. Use [`limited`](limit-each-user.md) to keep that work inside the limits of the user. Call `look_up` in place of `expand`, and `remember` inside the limits:

```blood
let ready = match graft.http.look_up(req, user) {
    .Ok(value) => value,
    .Err(refusal) => return .Reply(refusal),
}
if graft.http.start(registry, meta, ready) is .Some(outcome) { return outcome }
let answer = graft.http.limited(user) {
    graft.http.remember(registry, ready, user)
    provide { graft.Unrestricted, Board.Session(user), Board.Routes } { graft.http.respond(registry, ready) }
}
.Reply(answer)
```

In `stream`, call `graft.http.remember(registry, req, user)` first inside `limited_stream`. **Without `remember` nothing is stored.** The [notes server](../../examples/notes/main.blood) does both.

## 2a. Store what clients send

Provide this once, before the handler:

```blood
graft.http.Documents.Memory(graft.http.DocumentConfig {}, graft.http.TrustedDocuments.none())
```

This works with Apollo Client's `createPersistedQueryLink`. A client sends `"extensions":{"persistedQuery":{"version":1,"sha256Hash":"..."}}` by POST or GET. An unknown hash gets `PersistedQueryNotFound`, and the client repeats the request with the text, which is then stored.

## 2b. Allow only listed queries

Load the documents at startup from a JSON object of the form `{"<sha256>": "<document>"}`. Every hash and document is checked, and `problems` lists everything that is wrong:

```blood
let trusted = graft.http.load_documents(registry, manifest) catch {
    graft.http.ManifestError { problems } => {
        for problem in problems { std.sys.Stdio.eprintln(problem) }
        return 1
    },
}
```

Then provide `graft.http.Documents.Memory(graft.http.DocumentConfig { strict: true }, trusted)`. Clients may send the hash or exactly the same text. Any other text gets 403, and introspection does too unless it is listed.

`jq '.operations | map({(.id): .body}) | add'` converts the manifest of Apollo's `generate-persisted-query-manifest`.

## Reuse validated documents

After loading the manifest, call `let ready = trusted.install(move registry)?` at startup and serve requests with `ready`. This optional step checks the documents against the serving schema and returns `graft.QueryError` on failure. Continue to provide the documents layer for hash lookup and strict mode.

The registry retains parsed documents keyed by exact text. The default limits are 128 sources and 262,144 combined source bytes. Parsed trees use additional memory. Pass `entries` and `bytes` after the registry to change these limits. Installation replaces the set as a whole. Calling `Registry.with_limits` clears it. Client registrations never grow this set.

Operation selection, variables, directives, access checks and resolver results remain request-specific. Outside HTTP, use `graft.Registry.with_documents(move registry, [source])?` for the same behavior.

## Set the size of the store

| `DocumentConfig` | Default | Limits |
|---|---|---|
| `entries` | 1,000 | Documents stored for clients. 0 stores none. |
| `bytes` | 8 MiB | Their text, plus 512 bytes for each. A document that needs more than a quarter of this is never stored. |

[Server capacity](../deep-dives/server-capacity.md#stored-queries) explains which documents are dropped when the store is full. Several processes can [share one store](share-limits-between-servers.md).
