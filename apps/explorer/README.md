# Graft explorer

A desktop window for reading a GraphQL schema, building requests and running them. It is written with Blood UI.

```sh
apps/explorer/build
.blood/graft-explorer http://127.0.0.1:8080/graphql
```

It works with any GraphQL server that allows introspection. Set `GRAFT_TOKEN` to send a bearer token. The token is never shown. It is not sent over plain HTTP, except to this machine.

`--help` lists the options. `--picture FILE` draws the window into a PNG file without opening it, and `--do STEP` carries out steps first, so a script can check a view.

## What it does

| Place | Purpose |
|---|---|
| Builder | Tick fields and arguments. Each argument becomes a variable with a value to fill in. |
| Docs | Search types and fields, and see what uses a type. |
| SDL | Read the schema as text. |
| History | Go back to a request that you ran in this window. |
| Request | Edit the same query as text. Names are offered while you type, and mistakes are underlined with a repair where one is close. |
| Response | Read the answer as JSON or as a tree. |
| Overview | Climb the schema as a tree. The trunk is the current type and the boughs are its fields. Click a bough to climb, or a fruit to add or remove the field. Red is in the query. |

The ticks, the text and the tree all show one request, so a change in any of them shows in the others.

Ctrl+Enter runs the request. If the text holds several operations, the one with the caret runs. Ctrl+Space offers names.

## In your own program

A program can open the explorer on its own schema, with no server. Provide your resolvers and access rules as usual, add `graft.explorer.Endpoint.Local(name, registry)`, and call `graft.explorer.window.run(options)`. [examples/library](../../examples/library/main.blood) does this.

```sh
apps/explorer/build --app examples/library
.blood/graft-library
```

## Building

Use `apps/explorer/build` instead of `blood build`. Blood does not let an external package include headers from outside its own folder, which `ui` needs for wgpu. The script builds in a generated workspace under `.blood`, with the versions from `package.lock`. It puts `graft-explorer-fonts` beside the program. Keep the two together, or set `GRAFT_EXPLORER_FONTS`. It needs Clang 19 or newer and [wgpu-native](https://github.com/gfx-rs/wgpu-native), in `~/.local/wgpu-native` or the folder that `WGPU_NATIVE` names. Without the fonts, the window uses the system's monospaced face.

For the same reason, `blood test` cannot run tests in a package that depends on `ui`. The logic and its tests are in [graft.explorer](../../pkg/graft_explorer/) and [graft.explorer.remote](../../pkg/graft_explorer_remote/), and [graft.explorer.window](../../pkg/graft_explorer_window/) only draws.

So far this has only been built and run on Linux with Wayland.

## Limits

- Subscriptions can be written, but not run.
- History is kept until the window closes.
- The builder shows up to 600 rows, and follows a query down to 200 levels. Deeper text can still be edited and run.
- A ticked field fills in at most 200 members of its required input objects. You add the rest.
- A schema with a name that GraphQL does not allow, or with one field name twice in a type, is refused.
- `GRAFT_TOKEN` and Headers apply to every request, including the one that reads the schema.

The tree drawing is adapted from the Graft website and from [Blood](https://github.com/anomalyco/blood), under the MIT license in [licenses](../../pkg/graft_explorer/licenses/).
