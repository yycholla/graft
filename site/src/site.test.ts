import {expect, test} from "bun:test"
import {readers, record} from "../records"
import {access, batching, examples, mutation, snoop} from "./demos"
import {Engine} from "./engine"
import {highlight} from "./highlight"
import {bough, cluster, grow, limb, stamp, vine} from "./limb"
import {stalk, stalker, WAIT} from "./stalker"
import {lines, snooping} from "./parts"
import {fields, graft, prune} from "./query"

const engine = await Engine.load(await Bun.file(`${import.meta.dir}/../node_modules/.cache/orchard.wasm`).arrayBuffer())

test("every example answers as its tab promises", () => {
  for (const [name, query] of Object.entries(examples)) {
    const {body, calls} = engine.run(query)
    if (name === "mistake") {
      expect(body.data).toBeUndefined()
      expect(body.errors!.length).toBe(2)
      expect(calls).toEqual([])
    } else expect(body.errors).toBeUndefined()
  }
})

test("batching makes three calls for any number of trees", () => {
  for (let n = 1; n <= 12; n++) expect(engine.run(batching(n)).calls.map(c => c.parents)).toEqual([1, n, n])
})

test("policies and transactions behave as the page says", () => {
  expect(engine.run(access, {viewer: "visitor"}).calls).toEqual([])
  expect(engine.run(access, {viewer: "Ada"}).body.errors!.length).toBeGreaterThan(0)
  expect(engine.run(mutation).unions.length).toBe(1)
  expect(engine.run(mutation, {atomic: true}).unions).toEqual([])
})

test("the same filter finds only what each reader may read, on PostgreSQL", async () => {
  const found = await record(engine)
  const answers = readers.map(who => engine.search(snoop, who, found[who]))
  const [visitor, ada, head] = answers.map(a => (a.body.data as {trees: {variety: string}[]} | null)?.trees.map(t => t.variety))
  expect(visitor).toBeUndefined()
  expect(answers[0]!.sql).toEqual([])
  expect(ada).toEqual(["Cox's Orange Pippin"])
  expect(head).toEqual(["Cox's Orange Pippin", "Bramley's Seedling", "Egremont Russet"])
  // The page marks the policy in the SQL, and shows every tree it knows of.
  expect(snooping(answers[1]!).sql).toMatch(/<b class="stamp">AND \(t\.author = \$2\)<svg/)
  expect(snooping(answers[1]!).table.match(/not found/g)!.length).toBe(2)
  expect(snooping(answers[2]!).table).not.toContain("not found")
  const {text} = answers[1]!.sql[0]!
  expect(lines(text).replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "))
})

test("cutting any field leaves a query that Graft accepts", () => {
  for (const [name, query] of Object.entries(examples)) {
    if (name === "mistake" || name === "introspect") continue
    for (const f of fields(query)) {
      const next = prune(query, f.path)!
      expect(next.length).toBeLessThan(query.length)
      if (fields(next).some(x => !x.path.startsWith("?"))) expect(engine.run(next).body.errors).toBeUndefined()
    }
  }
})

test("a cut field can be grafted back", () => {
  const cut = prune(examples.fields, "trees.harvests")!
  expect(cut).not.toContain("harvests")
  expect(engine.run(graft(cut, "trees", "harvests { kilos }")!).body.errors).toBeUndefined()
  expect(graft("{ tree(id: 1) { variety } }", "trees", "species")).toBeNull()
})

test("cutting a branch that a fragment grew edits the fragment", () => {
  expect(prune(examples.fragment, "dwarf.rootstock.name")).toContain("rootstock { vigour }")
})

test("parentheses, strings and comments do not confuse the field finder", () => {
  const q = `query A($x: Int = 1) { # trees { fake }\n  a: trees(limit: $x) @include(if: true) { variety }\n  ... on Query { tree(id: "}") { id } }\n}`
  expect(fields(q).map(f => f.path)).toEqual(["a", "a.variety", "tree", "tree.id"])
})

test("highlighting keeps the text", () => {
  const text = `@derive(a.B) fn x() -> str { "<&>" } // done`
  expect(highlight(text, "blood").replace(/<\/?i[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")).toBe(text)
})

test("branches keep their shape, and every highlight and tab gets one", () => {
  expect(stamp("saved")).toBe(stamp("saved"))
  expect(limb("null", true, "a")).not.toBe(limb("null", true, "b"))
  for (let n = 1; n <= 200; n++) {
    const text = n.toString(36).repeat(1 + n % 14)
    for (const cut of [false, true]) expect(limb(text, cut)).toMatch(/^<svg [^>]+>(<path[^>]* d="(M\d+ \d+h\d+v1h-\d+z)+"\/>)+<\/svg>$/)
  }
  for (let n = 1; n <= 12; n++) expect(cluster(n, "Tree.harvests") + vine(n + 1)).not.toMatch(/NaN|Infinity|undefined/)
  expect(bough("modes", ["one", "two"]).join("")).not.toContain("NaN")
  const page = grow('<a class="stamp" href="#x">roots</a> <div class="tabs" role="tablist" id="t"><button>a</button><button>b</button></div>')
  expect(page).toContain(`roots${limb("roots")}</a>`)
  expect(page.match(/class="bough"/g)!.length).toBe(2)
})

test("the forest fills its frame, and fog clears where the cursor was", () => {
  for (const depth of [0, 1, 2, 3, 4]) {
    const tones = engine.wood(depth, 300, 200)
    expect(tones.length).toBe(60000)
    expect(tones.some(t => t > 0)).toBe(true)
  }
  const fog = new Float32Array(40 * 24 * 3)
  engine.waft(fog, 40, [10, 12], [20, 12], 4, .03)
  expect(fog[12 * 40 + 20]).toBe(1)
  expect(fog[39]).toBeLessThan(.01)
})

test("the walker freezes in the light, and moves only after a while in the dark", () => {
  const s = stalker(1.3), away = [.4, .5] as const
  const frames = (lamp: readonly [number, number], seconds: number) => {
    for (let t = 0; t < seconds; t += .02) stalk(s, [s.x, .88], lamp, .2, [.8, 1.5], .02)
  }
  frames([1.3, .7], 20)
  expect(s).toEqual(stalker(1.3))
  frames(away, WAIT - .1)
  expect(s.walked).toBe(0)
  frames(away, 2)
  expect(s.walking).toBe(true)
  expect(s.walked).toBeGreaterThan(.03)
  expect(s.x).toBeLessThan(1.3)
  // Caught again, it holds the very same step, and the wait starts over.
  const {x, walked, facing} = s
  frames([x, .7], 5)
  expect(s.walking).toBe(false)
  frames(away, WAIT - .1)
  expect(s).toMatchObject({x, walked, facing})
  frames(away, 90)
  expect(s.x).toBeGreaterThanOrEqual(.8)
  expect(s.x).toBeLessThanOrEqual(1.5)
})
