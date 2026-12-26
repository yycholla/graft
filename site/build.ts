// Builds the engine and the page into dist/. With --serve, also serves dist/
// and rebuilds when a source changes. With --page, reuses the last engine.
import {cp, mkdir, rm, watch} from "node:fs/promises"
import {access, batching, chips, examples, mutation, snoop} from "./src/demos.ts"
import {Engine} from "./src/engine.ts"
import {escape, highlight, type Lang} from "./src/highlight.ts"
import {grow, vine} from "./src/limb.ts"
import {calls, orchard, response, snooping} from "./src/parts.ts"
import {record} from "./records.ts"

const here = import.meta.dir, root = `${here}/..`, dist = `${here}/dist`
const repo = "https://github.com/yycholla/graft"
const wasm = `${here}/node_modules/.cache/orchard.wasm`

async function engine() {
  await mkdir(`${here}/node_modules/.cache`, {recursive: true})
  const run = Bun.spawn(["blood", "build", "orchard", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", wasm],
    {cwd: root, stdout: "inherit", stderr: "inherit"})
  if (await run.exited) throw new Error("blood build failed")
}

/** The text between `// [name]` and `// [/name]`, without its common indent. */
function excerpt(source: string, name: string) {
  const found = source.match(new RegExp(`^ *// \\[${name}\\]\\n([\\s\\S]*?)^ *// \\[/${name}\\]`, "m"))
  if (!found) throw new Error(`The engine has no [${name}] excerpt`)
  const lines = found[1]!.trimEnd().split("\n")
  const indent = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)![0].length))
  return lines.map(l => l.slice(indent).replace(/^priv /, "")).join("\n")
}

/** Only the types that the page talks about, without the introspection preamble. */
function trimSdl(sdl: string) {
  return sdl.replace(/^schema \{[^}]*\}\s*/, "").trim()
}

async function page() {
  const bytes = await Bun.file(wasm).arrayBuffer()
  const live = await Engine.load(bytes)
  const source = await Bun.file(`${here}/engine/orchard.blood`).text()
  const ledger = await Bun.file(`${here}/engine/ledger.blood`).text()
  const found = await record(live)
  const asAda = snooping(live.search(snoop, "Ada", found.Ada))
  const code = (text: string, lang: Lang) => highlight(text, lang)
  const conformance = await Bun.file(`${root}/CONFORMANCE.md`).text()
  const status = conformance.split("## Status")[1]!.split("##")[0]!.trim().split("\n").slice(2)
    .map(line => line.split("|").map(s => s.trim()))
    .map(([, section, state]) => `<tr><td>${escape(section!)}</td><td>${escape(state!)}</td></tr>`).join("")
  const toolchain = (await Bun.file(`${root}/workspace.blood`).text()).match(/toolchain: "([^"]+)"/)![1]!

  await rm(dist, {recursive: true, force: true})
  await cp(`${here}/public`, dist, {recursive: true})
  await cp(`${here}/licenses`, `${dist}/licenses`, {recursive: true})
  const built = await Bun.build({
    entrypoints: [`${here}/src/main.ts`, `${here}/src/style.css`],
    outdir: dist, target: "browser", minify: true, naming: "[name]-[hash].[ext]", external: ["*.woff2"],
  })
  if (!built.success) throw new AggregateError(built.logs, "bundle failed")
  const file = (ext: string) => "./" + built.outputs.find(o => o.path.endsWith(ext))!.path.split("/").at(-1)!
  const engineFile = `orchard-${Bun.hash(bytes).toString(36)}.wasm`
  await Bun.write(`${dist}/${engineFile}`, bytes)

  const first = live.run(examples.fields)
  const values: Record<string, string> = {
    engine: `./${engineFile}`, css: file(".css"), js: file(".js"), repo, toolchain,
    query: escape(examples.fields), "query-ink": code(examples.fields, "graphql"), json: response(first.body),
    chips: chips.map(([name]) => `<button type="button" data-field="${name}" aria-pressed="${examples.fields.includes(name)}">${name}</button>`).join(""),
    model: code(excerpt(source, "model"), "blood"), service: code(excerpt(source, "service"), "blood"),
    sdl: code(trimSdl(live.sdl()), "graphql"),
    vine: vine(12), calls: calls(live.run(batching(6))),
    orchard: orchard(live.run(access, {viewer: "head gardener"}), live.run(access, {viewer: "Ada"})),
    access: code(excerpt(source, "access"), "blood"),
    snoop: code(snoop, "graphql"), "snoop-table": asAda.table, "snoop-sql": asAda.sql,
    scope: code(excerpt(ledger, "scope"), "blood"), found: JSON.stringify(found).replace(/</g, "\\u003c"),
    mutation: code(mutation, "graphql"), "mutation-response": response(live.run(mutation).body),
    size: `${Math.round(Bun.gzipSync(new Uint8Array(bytes)).length / 1000)} kB`, conformance: status,
  }
  const html = grow(await Bun.file(`${here}/index.html`).text()).replace(/\{\{([\w-]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`index.html asks for an unknown value: ${key}`)
    return values[key]!
  })
  await Bun.write(`${dist}/index.html`, html)
  console.log(`built dist/ with a ${values.size} engine`)
}

if (!process.argv.includes("--page") || !await Bun.file(wasm).exists()) await engine()
await page()

if (process.argv.includes("--serve")) {
  const server = Bun.serve({
    port: Number(process.env.PORT ?? 4173), hostname: "127.0.0.1",
    async fetch(req) {
      const path = new URL(req.url).pathname
      const file = Bun.file(dist + (path === "/" ? "/index.html" : path))
      return await file.exists() ? new Response(file, {headers: {"Cache-Control": "no-store"}}) : new Response("Not found", {status: 404})
    },
  })
  console.log(`http://127.0.0.1:${server.port}`)
  let busy = Promise.resolve()
  const follow = async (dir: string, rebuild: () => Promise<void>) => {
    for await (const _ of watch(dir, {recursive: true})) busy = busy.then(rebuild).catch(e => console.error(e))
  }
  void follow(`${here}/src`, page)
  void follow(`${here}/index.html`, page)
  void follow(`${here}/engine`, async () => { await engine(); await page() })
}
