import {access, batching, chips, examples, mutation, snoop, type Example} from "./demos"
import {Engine, type Body, type Found, type Json, type Viewer} from "./engine"
import {highlight, type Lang} from "./highlight"
import {stamp} from "./limb"
import {download, eachFont} from "./load"
import {night} from "./night"
import {calls, orchard, problems, response, snooping} from "./parts"
import {fields, graft, prune} from "./query"
import {Tree} from "./tree"

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s)!

/** Arrow keys move between tabs, as in the ARIA tabs pattern. */
function tabs(list: HTMLElement, choose: (name: string) => void) {
  const all = [...list.querySelectorAll<HTMLButtonElement>("[role=tab]")]
  const select = (tab: HTMLButtonElement | undefined) => {
    for (const t of all) {
      t.setAttribute("aria-selected", String(t === tab))
      t.tabIndex = t === (tab ?? all[0]) ? 0 : -1
    }
  }
  for (const tab of all) tab.addEventListener("click", () => { select(tab); choose(tab.dataset.tab!) })
  list.addEventListener("keydown", e => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[e.key]
    if (!step) return
    e.preventDefault()
    const next = all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]!
    next.focus()
    next.click()
  })
  return {clear: () => select(undefined)}
}

function hero(engine: Engine) {
  const box = $<HTMLTextAreaElement>("#query"), ink = $("#query-ink"), notes = $("#problems"), json = $("#json")
  const bar = $("#chips"), note = $("#tree-note")
  const say = (text: string) => { note.textContent = text }
  const tree = new Tree(engine, $("#tree"), {
    labels: matchMedia("(max-width: 700px)").matches ? 104 : 190, reach: .3,
    onPick: path => {
      const next = prune(box.value, path)
      if (next === null || !fields(next).length) return say("The last field has to stay.")
      box.value = next
      update()
    },
  })
  const fit = () => {
    box.style.height = "0"
    box.style.height = `${box.scrollHeight}px`
  }
  const update = () => {
    ink.innerHTML = highlight(box.value, "graphql") + "\n"
    fit()
    try { draw(engine.run(box.value).body) }
    catch (error) {
      console.error(error)
      say("This answer is too large to draw.")
    }
  }
  const draw = (body: Body) => {
    notes.innerHTML = problems(body)
    json.innerHTML = response(body)
    box.setAttribute("aria-invalid", String(!body.data))
    const all = fields(box.value), host = all.find(f => f.name === "trees")
    for (const chip of bar.querySelectorAll<HTMLButtonElement>("button")) {
      chip.disabled = !host
      chip.setAttribute("aria-pressed", String(!!host && all.some(f => f.path === `${host.path}.${chip.dataset.field}`)))
    }
    // A refused request has no data, so only the stump is left.
    tree.show(body.data ?? null)
    say(body.data ? "Click a fruit to cut that field." : "Refused before any resolver ran. Fix the query to regrow the tree.")
  }
  const picker = tabs($("#examples"), name => { box.value = examples[name as Example]; update() })
  tabs($("#views"), name => { $("#tree").hidden = name !== "tree"; json.hidden = name !== "json" })
  let wait = 0
  box.addEventListener("input", () => {
    picker.clear()
    ink.innerHTML = highlight(box.value, "graphql") + "\n"
    clearTimeout(wait)
    wait = window.setTimeout(update, 220)
  })
  box.addEventListener("scroll", () => { ink.scrollLeft = box.scrollLeft })
  bar.addEventListener("click", e => {
    const chip = (e.target as Element).closest("button")
    if (!chip) return
    const host = fields(box.value).find(f => f.name === "trees")
    if (!host) return
    const on = chip.getAttribute("aria-pressed") === "true"
    const next = on ? prune(box.value, `${host.path}.${chip.dataset.field}`)
      : graft(box.value, "trees", chips.find(([name]) => name === chip.dataset.field)![1])
    if (next === null || !fields(next).length) return say("The last field has to stay.")
    box.value = next
    picker.clear()
    update()
  })
  box.disabled = false
  update()
  // The tree follows the size of its box, so only the query needs another look.
  eachFont(document.fonts, fit)
}

function batches(engine: Engine) {
  const range = $<HTMLInputElement>("#count")
  const show = () => {
    $("#count-value").textContent = range.value
    range.parentElement!.style.setProperty("--at", String(range.valueAsNumber - 1))
    $("#calls").innerHTML = calls(engine.run(batching(Number(range.value))))
  }
  range.disabled = false
  range.addEventListener("input", show)
  show()
}

function policies(engine: Engine) {
  const all = engine.run(access, {viewer: "head gardener"})
  tabs($("#viewers"), who => { $("#orchard").innerHTML = orchard(all, engine.run(access, {viewer: who as Viewer})) })
}

function filters(engine: Engine) {
  // The build ran each reader's SQL on PostgreSQL and left the rows here.
  const found: Record<string, Found> = JSON.parse($("#found").textContent!)
  tabs($("#readers"), who => {
    const {table, sql} = snooping(engine.search(snoop, who as Viewer, found[who]))
    $("#snoop").innerHTML = table
    $("#snoop-sql").innerHTML = sql
  })
}

function mutations(engine: Engine) {
  const old = Array.from({length: 7}, (_, i) => [i, [i]])
  const trees = [1, 3].map(id => ({id, tree: new Tree(engine, $(`#graft-${id}`), {labels: 0, reach: .36})}))
  const show = (mode: string) => {
    const report = engine.run(mutation, {atomic: mode === "atomic"})
    for (const {id, tree} of trees) {
      const took = report.unions.some(u => u.tree === id)
      const scion: Json = took ? [1, 2, 3, 4, 5] : null
      tree.show([old.slice(0, 4), old.slice(4), scion] as Json, {red: path => path.startsWith("data.2")})
      $(`#graft-${id} + figcaption b`).outerHTML = stamp(took ? "saved" : id === 3 ? "refused" : "rolled back", !took)
    }
    $("#mutation-response").innerHTML = response(report.body)
  }
  tabs($("#modes"), show)
  // Grow these when they are first seen.
  const seen = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return
    seen.disconnect()
    show($("#modes [aria-selected=true]").dataset.tab!)
  }, {threshold: .25})
  seen.observe($("#graft-1"))
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
  button.hidden = false
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($(button.dataset.copy!).textContent!.trim())
      button.textContent = "copied"
    } catch { button.textContent = "copy failed" }
    setTimeout(() => { button.textContent = "copy" }, 1600)
  })
}
for (const code of document.querySelectorAll<HTMLElement>("code[data-lang]")) {
  if (!code.querySelector("i")) code.innerHTML = highlight(code.textContent!, code.dataset.lang as Lang)
}

try {
  const engine = await Engine.load(await download(document.documentElement.dataset.engine!))
  night(engine, $<HTMLCanvasElement>("#night"), $<HTMLButtonElement>("#still"))
  for (const demo of [hero, batches, policies, filters, mutations]) demo(engine)
  document.documentElement.dataset.live = ""
} catch (error) {
  console.error(error)
  $("#tree-note").textContent = "The live engine could not start in this browser. The examples show recorded answers."
}
