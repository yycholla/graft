# Developing a Graft service

From the workspace root, use Blood 0.0.22 and Python 3.10 or newer. The CLI builds a temporary executable from the service's development entry point. All commands except the local server work offline. There are no Python dependencies.

```sh
./graft check examples/viewer/lookup.graphql
./graft generate examples/viewer/lookup.graphql --namespace viewer \
  --output /tmp/lookup.blood --manifest /tmp/operations.json
./graft lookup 7
./graft lookup opaque
./graft schema print
./graft schema snapshot /tmp/schema.json
./graft schema diff /tmp/schema.json
./graft dev
```

The default entry point is [viewer.dev.main](../examples/viewer/dev.blood). For another service use `./graft --entry myapp.dev.main ...`. Adapt [run_command](../examples/viewer/main.blood) to construct your registry and layers. The executable reads a single JSON command from stdin, writes the result to stdout and reports failures on stderr. Subscription results use one compact JSON response per line. The command includes an action, document in `query`, variables as JSON text in `variables` and a synthetic role. The entry point owns all authorization decisions.

`./graft init path/to/new-directory` copies the viewer API, development entry point, named operation, generated client and tests to a new directory. It supplies source files for a Blood package named `viewer` with the `graft` dependency and Stdio capability. It leaves package and workspace configuration to the caller.

## Operation contracts

[Registry.generate](../pkg/graft/generate.blood) accepts one named operation per document with its fragments. It validates the entire document before emitting namespace-free Blood declarations and a name-to-document manifest. The CLI accepts several files, rejects duplicate names and sorts operations by name. Store the manifest on the server if you want to look up documents by name. The server must still authorize each request.

The [generated example](../examples/viewer/lookup.blood) has an `Op_Lookup_Variables` record with `f_id: str`. The prefix avoids collisions with Blood keywords. `request()` returns an encoded GraphQL request. `send` takes a transport closure from request text to `Result<str, str>`. Transport and JSON decoding failures return errors. A GraphQL field error remains in the decoded response alongside any available typed data. Try the opaque ID above to see that case.

Nullable variables have two option layers for omission and explicit null. Defaulted non-null variables have one for omission. List items keep their own nullability. Aliases determine response keys. Conditional and type-specific fields may be absent. The generator merges fragment selections and bounds expansion with the registry limits. Recursive input records are currently refused. Custom scalar payloads and GraphQL error objects use `std.json.Value`. Generated one-of inputs still rely on server validation.

Commit a JSON snapshot from `schema snapshot` and compare it with `schema diff` in CI. The diff exits nonzero for removals, incompatible type or nullability changes and newly required inputs on existing elements. The snapshot excludes documentation, deprecations, exact default values and scalar codec behavior. `check --policy policies.json` also checks for a nonempty declaration per field in a JSON map such as `{"Query.viewer":"signed-in"}`. Run policy tests to verify the implementations.

## Explorer and policy tests

`dev` listens on loopback with a random session URL. Keep the URL private. Use `--no-open` or `--port 0` for a headless or dynamically assigned port. The watcher rebuilds Blood sources under pkg, examples and apps and switches binaries only after the candidate returns a schema. Failed builds leave the previous binary serving requests.

Play the sample subscription to see ten events. Stop cancels the fetch and preserves the timeline. The server monitors disconnects even during idle periods. Reconnect makes at most three retries and restarts the subscription. The timeline holds the most recent 100 events. The bridge spaces events by half a second for the sample. This is a local SSE inspector. The production GraphQL HTTP endpoint still refuses subscriptions.

Choose Lookup and switch from member to guest. Explain runs validation, coercion and the same selection policy as execution. It reports the first denied schema field and counts planned selections before list expansion. It never runs a mutation. Row-dependent read checks require execution. Play an authorized query to include actual batch sizes in Explain. The viewer is in memory and makes zero SQL calls. A database driver should provide its own statement count from `sql.QueryBudgetCtrl` or a tracing layer.

Use [Registry.explain and Registry.observe](../pkg/graft/observe.blood) in local tests. Observe executes once with normal access checks. Keep these reports out of public GraphQL responses. See the [policy tests](../pkg/graft/access_tests.blood) and [SQL recorder tests](../pkg/graphed/write_tests.blood). For a read-only guarantee on arbitrary custom SQL, use a database role or read-only transaction. Blood's `sql.ReadOnly` checks operation kinds.

## Blood types and modules

* Use `@derive(graft.Union)` on an enum with one object per variant, for example `enum Hit { Book { value: Book }, Author { value: Author } }`. The query schema includes the members. Projection adds `__typename` and respects object exposure.
* Use `@derive(graft.OneOf)` for a tagged input such as `enum Choice { Name { value: str }, Index { value: i32 } }`. Register `Choice.input_type()` through QueryOptions. Variant names are the wire keys. Use named payload fields with this compiler. Supported payloads are strings, booleans, i32, f64 and input objects.
* Register `ScalarCodec.uuid()`, `ScalarCodec.timestamp()` or `ScalarCodec.decimal()` through QueryOptions. Annotate UUID and Timestamp members with their scalar names. Decimal uses validated plain decimal strings to retain precision and scale. For domain IDs implement `ArgumentValue` and `QueryOutput` and register the matching codec.
* Compose derived services with `graft.compose([A.graph_module(), B.graph_module()], graft.QueryOptions {})`. Use the first service's Routes layer and subsequent services' Overlay layers. The overlays delegate unmatched fields to the previous resolver. The registry resolves relationships after collecting all models and rejects duplicate fields. Provide a request-level Access layer that dispatches policies for the participating models. Route services may use their own dependencies. Subscription source routing remains application-owned.
* Implement `graft.PublicError` and derive `graft.Failure` to specify the message clients may see. Non-stream routes accept one typed failure or a typed Result. See the [service tests](../pkg/graft/query_tests.blood).
* Derive `graft.InputType` and `sql.Patch` on the same update record. Exposed `std.FieldPatch<T>` members bind omission to Unchanged, null to Clear and supplied values to Set. Use `@sql.Patch(not_null: false)` for clearable columns. The [NoteEdit example](../pkg/graphed/write_tests.blood) rejects empty patches before calling the database and keeps keys and tenant scope outside the client record. Existing generated PostgreSQL writes retain their allowlists and proposed-row policy checks.

## Tracing

Bind a request-local `graft.Tracer` and call `Registry.execute_traced`. For database spans install `graphed.TracedDb` around the underlying Db before transaction and resolver layers. The tracer receives operation, resolver and statement boundaries without SQL text, arguments or row data.

[graft.otel.Request](../pkg/graft/otel.blood) takes a validated trace ID, parent span ID and maximum number of spans. It maintains a synchronous nesting stack. Supply an `Exporter` layer for timestamps, fresh span IDs and delivery of OTLP/JSON span records. The host owns trace context validation, sampling, resource and scope metadata, batching and network export. A zero limit disables emission. Use separate request layers for concurrent executions.

## Tests

Run `python3 -B -m unittest dev.test_cli` for the local HTTP and generation tests, `node --check dev/explorer.js` for browser syntax and `blood test` for library and adapter coverage.
