// HTML shared by the build, which prints each demo's first state, and the page.
import type {Body, Report} from "./engine"
import {escape, highlight} from "./highlight"

export const pretty = (body: Body) => {
  // Short objects stay on one line, so a list of trees reads as rows.
  const show = (v: unknown, pad: string): string => {
    const flat = JSON.stringify(v, null, 1)?.replace(/\n\s*/g, " ") ?? "null"
    if (v === null || typeof v !== "object" || flat.length + pad.length <= 58) return flat
    const inner = pad + "  "
    return Array.isArray(v)
      ? `[\n${v.map(x => inner + show(x, inner)).join(",\n")}\n${pad}]`
      : `{\n${Object.entries(v).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${show(x, inner)}`).join(",\n")}\n${pad}}`
  }
  return show(body, "")
}

export const response = (body: Body) => highlight(pretty(body), "json")

export const problems = (body: Body) => (body.errors ?? []).map(e => {
  const at = e.locations?.[0]
  return `<li>${at ? `<span class="stamp">${at.line}:${at.column}</span> ` : ""}${escape(e.message)}</li>`
}).join("")

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export function calls(report: Report) {
  const naive = report.calls.reduce((n, c) => n + c.parents, 0)
  const rows = report.calls.map(c => `<li><code>${c.field}</code><span class="call">${"<i></i>".repeat(c.parents)}</span><span class="n">${
    c.field.startsWith("Query") ? "the root" : count(c.parents, "tree")}</span></li>`).join("")
  return `<ol class="calls">${rows}</ol><p class="tally"><b class="stamp">${count(report.calls.length, "call")}</b> with Graft. One call per tree would take ${naive}.</p>`
}

type Row = {variety: string; sponsor: string; notes: string | null}
export function orchard(all: Report, seen: Report) {
  const rows = (r: Report) => ((r.body.data as {trees: Row[]} | undefined)?.trees ?? [])
  const refused = !seen.body.data
  const mine = new Map(rows(seen).map(t => [t.variety, t]))
  const denied = new Set((seen.body.errors ?? []).map(e => rows(seen)[Number(e.path?.[1])]?.variety))
  const lines = rows(all).map(t => {
    const own = mine.get(t.variety)
    const notes = refused ? "" : !own ? `<span class="stamp">not listed</span>`
      : denied.has(t.variety) ? `<span class="stamp">null</span>` : escape(own.notes ?? "")
    return `<tr${own ? "" : ' class="gone"'}><td>${escape(t.variety)}</td><td>${t.sponsor}</td><td>${notes}</td></tr>`
  }).join("")
  const summary = refused
    ? `<b class="stamp">${escape(seen.body.errors?.[0]?.message ?? "refused")}</b> The whole request was refused. ${count(seen.calls.length, "resolver call")}.`
    : `${count(mine.size, "tree")}, ${count(seen.body.errors?.length ?? 0, "field error")}, ${count(seen.calls.length, "resolver call")}.`
  return `<table><thead><tr><th>variety</th><th>sponsor</th><th>notes</th></tr></thead><tbody>${lines}</tbody></table><p class="tally">${summary}</p>`
}
