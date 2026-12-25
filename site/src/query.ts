// Finds fields in a query by response path, so that a click on a branch can
// remove the field that grew it. It only needs well-formed documents: the
// engine has already accepted the text.
export type Span = {path: string; name: string; start: number; end: number; open: number; close: number}

export function fields(source: string): Span[] {
  const out: Span[] = []
  const token = /#[^\n]*|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|\.\.\.|[A-Za-z_]\w*|[{}()[\]:@]/g
  const tokens = [...source.matchAll(token)].filter(t => t[0][0] !== "#").map(t => ({text: t[0], at: t.index, end: t.index + t[0].length}))
  const is = (i: number, s: string) => tokens[i]?.text === s
  const skip = (i: number, open: string, close: string) => {
    let depth = 0
    do { if (is(i, open)) depth++; else if (is(i, close)) depth--; i++ } while (depth && i < tokens.length)
    return i
  }
  const directives = (i: number) => {
    while (is(i, "@")) { i += 2; if (is(i, "(")) i = skip(i, "(", ")") }
    return i
  }
  // `i` is just after an opening brace. Returns the index of its closing brace.
  const set = (i: number, path: string): number => {
    while (i < tokens.length && !is(i, "}")) {
      if (is(i, "...")) {
        i++
        if (is(i, "on")) i += 2
        else if (!is(i, "@") && !is(i, "{")) i++
        i = directives(i)
        if (is(i, "{")) i = set(i + 1, path) + 1
        continue
      }
      const first = tokens[i]!, key = first.text
      let name = key, last = i++
      if (is(i, ":")) { name = tokens[i + 1]?.text ?? key; last = i + 1; i += 2 }
      if (is(i, "(")) { i = skip(i, "(", ")"); last = i - 1 }
      const after = directives(i)
      if (after > i) { i = after; last = i - 1 }
      const span: Span = {path: path ? `${path}.${key}` : key, name, start: first.at, end: tokens[last]?.end ?? first.end, open: -1, close: -1}
      out.push(span)
      if (is(i, "{")) {
        span.open = tokens[i]!.end
        i = set(i + 1, span.path)
        span.close = tokens[i]?.at ?? source.length
        span.end = tokens[i]?.end ?? source.length
        i++
      }
    }
    return i
  }
  let root = ""
  for (let i = 0; i < tokens.length;) {
    if (is(i, "(")) i = skip(i, "(", ")")
    else if (is(i, "{")) { i = set(i + 1, root) + 1; root = "" }
    else if (is(i++, "fragment")) root = "?"
  }
  return out
}

/** Remove a field and any parent that it leaves empty. `null` if the text has no such field. */
export function prune(source: string, path: string): string | null {
  const all = fields(source)
  // A field of a fragment has no full path, so match the end of the path.
  const found = all.find(f => f.path === path) ?? all.find(f => f.path[0] === "?" && path.endsWith(f.path.slice(1)))
  if (!found) return null
  let hit: Span = found
  for (;;) {
    const {start, end} = hit
    const parent: Span | undefined = all.findLast(f => f.open >= 0 && f.open <= start && f.close >= end)
    if (!parent || (source.slice(parent.open, hit.start) + source.slice(hit.end, parent.close)).trim()) break
    hit = parent
  }
  let {start, end} = hit
  // Take the whole line when nothing else is on it.
  const line = source.lastIndexOf("\n", start - 1) + 1
  if (!source.slice(line, start).trim()) {
    const next = source.slice(end).match(/^[ \t]*\n/)
    if (next) { start = line; end += next[0].length }
  } else if (/\s/.test(source[start - 1]!)) end += source.slice(end).match(/^ */)![0].length
  return source.slice(0, start) + source.slice(end)
}

/** Add a selection at the end of the first field called `parent`. */
export function graft(source: string, parent: string, selection: string): string | null {
  const host = fields(source).find(f => f.name === parent && f.open >= 0)
  if (!host) return null
  const line = source.lastIndexOf("\n", host.start - 1) + 1
  const indent = source.slice(line, host.start).match(/^\s*/)![0]
  const before = source.slice(0, host.close).trimEnd()
  return `${before}\n${indent}  ${selection}\n${indent}${source.slice(host.close)}`
}
