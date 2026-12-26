# Graft website

A static page whose examples run Graft itself, compiled to WebAssembly. TypeScript handles the page. Blood handles GraphQL, the tree layout, the halftone drawing, and the forest and fog behind the page.

```sh
cd site
mise install          # Bun, unless you have it
bun install
bun run dev           # http://127.0.0.1:4173, rebuilds on change
bun run build         # writes dist/, ready for any static host
bun run check && bun test
```

Every push to `master` publishes the site once the `Verify and ratchet` and `Website` jobs of [CI](../.github/workflows/ci.yml) pass. To publish again without a change, run that workflow by hand on `master`.

You need Blood on `PATH`, plus Clang and `wasm-ld`. `bun build.ts --page` reuses the last engine. Run a build before `bun test`, which tests that engine.

| Path | Purpose |
|---|---|
| [engine/orchard.blood](engine/orchard.blood) | The example schema, data, access policy and transaction |
| [engine/ledger.blood](engine/ledger.blood) | The PostgreSQL graph and policy of the filter example, which records its SQL |
| [records.ts](records.ts) | Runs that SQL on PostgreSQL (PGlite) during the build and keeps the rows |
| [engine/tree.blood](engine/tree.blood) | Lays out a JSON response as a tree |
| [engine/ink.blood](engine/ink.blood) | Draws it as a halftone |
| [engine/forest.blood](engine/forest.blood) | Grows the forest and moves the fog around the cursor |
| [src/stalker.ts](src/stalker.ts) | Decides when the thing among the trees may move |
| [src/night.ts](src/night.ts) | The shader that adds the moon and the flashlight, and prints the forest |
| [engine/run.blood](engine/run.blood) | WebAssembly exports, called by [src/engine.ts](src/engine.ts) |
| [src/load.ts](src/load.ts) | Retries the engine download, and hears about fonts that arrive late |
| [src/limb.ts](src/limb.ts) | Grows the branches under highlights and tabs |
| [src/query.ts](src/query.ts) | Edits the query when you click a branch or a field |
| [src/demos.ts](src/demos.ts) | The queries on the page |

`build.ts` runs the engine and prints its answers into `index.html`, so the page reads well without JavaScript. The examples start as soon as the engine is ready, without waiting for fonts. If the engine cannot be downloaded in three tries, they keep the printed answers. Without WebGL 2, a plain moon stands in for the forest. The fog stays still for readers who prefer reduced motion, and a button stills it for everyone else. The Blood code on the page is cut from `orchard.blood` and `ledger.blood` between `// [name]` markers, the schema is Graft's own SDL, and the status table comes from [CONFORMANCE.md](../CONFORMANCE.md).

After changing the Blood tests, run `blood run gdev.main -- ratchet` from the repository root.

The look and the halftone screen are adapted from [blood-lang.org](https://github.com/anomalyco/blood/tree/dev/site) (MIT). The fonts are OpenMono and Anton (OFL). See [licenses](licenses/).
