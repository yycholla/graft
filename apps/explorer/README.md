# Graft explorer

A desktop window for reading a GraphQL schema, building requests and running them. It is written with Blood UI.

```sh
apps/explorer/build
.blood/graft-explorer http://127.0.0.1:8080/graphql
```

It works with any GraphQL server that allows introspection. Set `GRAFT_TOKEN` to send a bearer token. The token is never shown. It is not sent over plain HTTP, except to this machine.

`--help` lists the options. `--picture FILE` draws the window into a PNG file without opening it, and `--do STEP` carries out steps first, so a script can check a view.

## What it does

There are two views. The Workbench has the schema, the request and the response side by side. The Forest draws the schema as a wood, with the request beside it. Both work on the same request, so a change in one shows in the other. Red is in the request, and amber needs your attention.

| Workbench | Purpose |
|---|---|
| Builder | Tick fields and arguments. Each argument becomes a variable with a value to fill in. |
| Docs | Search types and fields, and see the ways to reach one from the root. Add puts a way into the request. |
| SDL | Read the schema as text. |
| Saved | Keep a request, and open it again in a tab. |
| History | Go back to a request that you ran. |
| Request | Edit the request as text, in as many as 40 tabs. Names are offered while you type, and mistakes are underlined with a repair where one is close. Tidy lays the text out. |
| Response | Read the answer as JSON. |
| Table | Read a list in the answer as rows. Click a column to sort, or type to filter. |
| Tree | See the shape of the answer. |
| Trace | See how long each resolver took. This needs a server that sends `extensions.tracing`, or your own program. |

In the Forest, each tree is a type. Similar types stand together in a grove, so a schema with hundreds of types still fits. Go to a tree to see its fields as branches, and tick a branch to pick it. The roots lead to other types. Arguments are carved under the trunk, and an input object has a tree of its own to fill in. "Only what I picked" leaves the types in the request.

| Keys | |
|---|---|
| Ctrl+K | Search fields, types and actions. Enter adds a field or goes to a type. |
| Ctrl+Enter | Run the request. If the text holds several operations, the one with the caret runs. |
| Ctrl+Space | Offer names |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo |
| Ctrl+1, Ctrl+2 | Workbench and Forest |
| Ctrl+R | Read the schema again |

Drag the lines between the panes to resize them. "Still the fog" stops the movement in the drawings.

## What it keeps

The explorer keeps your tabs, saved requests, history and pane sizes for each address, in `$XDG_STATE_HOME/graft-explorer` or `~/.local/state/graft-explorer`. Only you can read the files. They hold the variables that you typed, which may be secret. Headers, answers and `GRAFT_TOKEN` are never kept.

"Copy as cURL" copies the headers that you typed. For the token it names `$GRAFT_TOKEN` instead of the value.

`--forget` opens a window that neither reads nor writes these files. To forget an address for good, delete its file. The part of an address after `?` does not count, because it may hold a key. If two windows are open on one address, the last one to change wins.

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
- The builder shows up to 600 rows, and follows a query down to 200 levels. Deeper text can still be edited and run.
- The table shows up to 5,000 rows and 60 columns.
- A ticked field fills in at most 200 members of its required input objects. You add the rest.
- A schema with a name that GraphQL does not allow, or with one field name twice in a type, is refused.
- `GRAFT_TOKEN` and Headers apply to every request, including the one that reads the schema.

The tree drawing is adapted from the Graft website and from [Blood](https://github.com/anomalyco/blood), under the MIT license in [licenses](../../pkg/graft_explorer/licenses/).
