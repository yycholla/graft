// Draws the branches behind highlights and under tabs, as inline SVG. The page
// font is monospaced, so a label's length gives its width and nothing is measured.
import {escape} from "./highlight"

/** Units per character and per line. Both match pixels at the body's 15px. */
const CH = 9, LINE = 24
/** The space between two tabs, in characters. style.css sets the same gap. */
const GAP = 2.6
type Point = [x: number, y: number, r: number]
type Random = () => number

/** The same words always grow the same branch. */
function seeded(text: string): Random {
  let h = 2166136261
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ h >>> 15, 2246822507)
    h = Math.imul(h ^ h >>> 13, 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`
const path = (d: string, name = "") => `<path${name && ` class="${name}"`} d="${d}"/>`
const smooth = (n: number) => { const k = Math.max(0, Math.min(1, n)); return k * k * (3 - 2 * k) }

function wander(random: Random, size: number) {
  const [a, b, c] = [random() * 9, random() * 9, random() * 9] as const
  return (x: number) => size * (Math.sin(x / 31 + a) * .6 + Math.sin(x / 13 + b) * .28 + Math.sin(x / 5 + c) * .12)
}

/** The outline of a stroke that is `r` thick to each side of every point. */
function outline(points: Point[]) {
  const left: string[] = [], right: string[] = []
  points.forEach(([x, y, r], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)]!, [bx, by] = points[Math.min(points.length - 1, i + 1)]!
    const span = Math.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / span * r, dy = (by - ay) / span * r
    left.push(at(x - dy, y + dx))
    right.push(at(x + dy, y - dx))
  })
  return `M${left.join("L")}L${right.reverse().join("L")}Z`
}

function sample(from: number, to: number, point: (x: number) => Point) {
  const steps = Math.max(2, Math.ceil((to - from) / 3))
  return Array.from({length: steps + 1}, (_, i) => point(from + (to - from) * i / steps))
}

function twig(x: number, y: number, angle: number, length: number, r: number, bend: number) {
  const points: Point[] = []
  for (let i = 0; i <= 8; i++) {
    points.push([x, y, r * (1 - .08 * i)])
    x += Math.cos(angle + bend * i / 8) * length / 8
    y += Math.sin(angle + bend * i / 8) * length / 8
  }
  return points
}

function bud(x: number, y: number, angle: number, length: number) {
  const c = Math.cos(angle), s = Math.sin(angle)
  const p = (u: number, v: number) => at(x + u * c - v * s, y + u * s + v * c)
  return path(`M${p(-1, 0)}Q${p(length * .45, -length * .42)} ${p(length, 0)}Q${p(length * .45, length * .42)} ${p(-1, 0)}Z`, "bud")
}

/** A cut end: pale wood with its rings showing. */
const sawn = ([x, y, r]: Point) =>
  `<ellipse class="cut" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(r * .42).toFixed(1)}" ry="${r.toFixed(1)}"/>`
  + `<ellipse class="ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(r * .23).toFixed(1)}" ry="${(r * .58).toFixed(1)}"/>`

const svg = (name: string, width: number, height: number, body: string) =>
  `<svg class="${name}" aria-hidden="true" viewBox="0 0 ${+width.toFixed(1)} ${height}" preserveAspectRatio="none" style="width:${+(width / CH).toFixed(2)}ch">${body}</svg>`

/** Letters that stand above the others, and letters that hang below. */
const TALL = /[A-Z0-9bdfhklt()$]/, LOW = /[gjpqy()$]/

/**
 * The branch behind `text`, and the shape of its wood. It is as long as the words
 * and as thick as their small letters. Twigs sprout where a letter leaves the wood.
 * It ends in a fork, unless it was cut there too.
 */
export function limb(text: string, cut = false) {
  const random = seeded(text), width = (text.length + 1) * CH
  const drift = wander(random, 1.3), swell = wander(random, 1)
  const spine = sample(-1, width + (cut ? 1 : 3), x => {
    const neck = cut ? 0 : smooth((x - width + 6) / 9)
    return [x, LINE / 2 + .6 + drift(x), (6.7 + swell(x * 1.7)) * (1 - .62 * neck)]
  })
  const near = (x: number) => spine.find(p => p[0] >= x) ?? spine.at(-1)!
  let wood = path(outline(spine)), furrows = ""
  const sprout = (x: number, side: number, long: number) => {
    const [, y, r] = near(x), edge = y + side * (r - 1.5), thick = 1.3 + long * .06
    // Long shoots lean over and run along the limb. Short ones stand up.
    const shoot = twig(x, edge, side * (1.15 - long * .03 + random() * .2), long, thick, -side * (.35 + long * .022)), end = shoot[8]!
    // A knuckle, then the shoot and its forks, on alternate sides.
    wood += path(outline(sample(x - 7, x + 6, k => [k, edge, .4 + thick * smooth(1 - Math.abs(k - x) / 7)]))) + path(outline(shoot))
    if (!cut) wood += bud(end[0], end[1], side * .2, 4.5)
    for (const [joint, out] of long > 13 ? [[3, 1.25], [5, -.35]] as const : long > 7 ? [[4, 1.3]] as const : []) {
      const fork = twig(shoot[joint]![0], shoot[joint]![1], side * out, long * .3 + 1.5, thick * .6, -side * .4), tip = fork[8]!
      wood += path(outline(fork))
      if (!cut) wood += bud(tip[0], tip[1], side * out * .7, 3.5)
    }
  }
  for (const [side, letters, bare] of [[-1, TALL, 3.5], [1, LOW, 5]] as const) {
    let last = -CH * random() * 2, long = random() < .5
    for (let i = 0; i < text.length; i++) {
      const x = (i + 1) * CH, gap = (x - last) / CH
      // Far from any such letter, one grows anyway.
      if (gap < (long ? 2 : 3) || x > width - CH || !(letters.test(text[i]!) || gap > bare)) continue
      sprout(x + random() * 4 - 2, side, long ? 15 + random() * 5 : 5 + random() * 5)
      last = x
      long = !long
    }
  }
  if (!cut) {
    const [x, y] = spine.at(-1)!
    for (const [angle, long, bend] of [[-.7, 9, .4], [.35, 10, -.6]] as const) {
      const tip = twig(x - 2, y, angle, long, 2, bend), end = tip[8]!
      wood += path(outline(tip)) + bud(end[0], end[1], angle + bend, 4.5)
    }
  }
  for (const half of [-1, 1]) {
    for (let x = 6 + random() * 12; x < width - 14; x += 18 + random() * 22) {
      const [, y, r] = near(x), long = 7 + random() * 13, [, y2, r2] = near(x + long)
      furrows += `M${at(x, y + half * (r - 1.6))}L${at(x + long, y2 + half * (r2 - 1.6))}`
    }
  }
  const ends = sawn(spine[0]!) + (cut ? sawn(spine.at(-1)!) : "")
  return {wood, drawing: svg("limb", width, LINE, wood + (furrows && path(furrows, "bark")) + ends)}
}

/** Letters are dark where they are carved into the wood, and pale where they stand over its edge. */
function carve(text: string, cut: boolean) {
  const {wood, drawing} = limb(text, cut)
  const ink = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${(text.length + 1) * CH} ${LINE}' preserveAspectRatio='none' fill='#090909'>${wood.replace(/ class="\w+"/g, "").replace(/"/g, "'")}</svg>`
  return `<span style="background-image:url(&quot;data:image/svg+xml,${ink.replace(/[<>#]/g, encodeURIComponent)}&quot;)">${escape(text)}</span>${drawing}`
}

/** Highlighted words. Cut ones are refused, missing or undone. */
export const stamp = (text: string, cut = false) => `<b class="stamp${cut ? " cut" : ""}">${carve(text, cut)}</b>`

/** One branch under a row of tabs, in a piece for each tab. Pieces overlap a little halfway between tabs, and each can come alive. */
export function bough(name: string, labels: string[]) {
  const random = seeded(name), drift = wander(random, 2.4), swell = wander(random, .5)
  const height = 12, half = GAP * CH / 2
  const total = labels.reduce((n, label) => n + label.length * CH + 2 * half, -2 * half)
  let start = 0
  return labels.map((label, i) => {
    const width = label.length * CH, last = i === labels.length - 1, from = start
    // `x` runs along the whole row, so that neighbours agree where they meet.
    const point = (x: number): Point => [x - from, 4 + drift(x), 3 - 2 * Math.max(0, x / total) + swell(x * 1.7)]
    const piece = sample(from - (i ? half : 8), from + width + (last ? 8 : half + 1), point)
    const under = (part: number, down: number) => { const [x, y, r] = point(from + width * part); return [x, y + down * r] as const }
    const own = seeded(label), [tx, ty] = under(.35 + own() * .3, 0)
    let wood = path(outline(piece)) + path(outline(twig(tx, ty, .6, 6 + own() * 3, 1.1, -.4)))
    if (last) { const [x, y] = piece.at(-1)!; wood += bud(x, y, -.4, 6) }
    const red = sample(from - 3, from + width + 3, x => {
      const [px, py, r] = point(x), along = (x - from + 3) / (width + 6)
      return [px, py, r * .7 + 1.6 * Math.sin(Math.PI * Math.min(1, along * 1.1 + .14)) + .3]
    })
    const [sx, sy] = under(.4 + own() * .15, .3), shoot = twig(sx, sy, .85, 15, 1.7, -.45), end = shoot[8]!
    const side = twig(shoot[4]![0], shoot[4]![1], 1.6, 7, 1.2, -.3), low = side[8]!
    const live = path(outline(red)) + path(outline(shoot)) + path(outline(side)) + bud(end[0], end[1], .4, 6) + bud(low[0], low[1], 1.3, 5)
    start += width + 2 * half
    return svg("bough", width, height, `<g class="wood">${wood}</g><g class="live">${live}</g>`)
  })
}

/** Adds the branches to a page that only names them. */
export const grow = (html: string) => html
  .replace(/(<(a|b) class="stamp( cut)?"[^>]*>)([^<]+)(?=<\/\2>)/g, (_, open, _tag, cut, text) => open + carve(text, !!cut))
  .replace(/<div class="tabs"[^>]* id="(\w+)"[^]*?<\/div>/g, (row, name) => {
    const pieces = bough(name, [...row.matchAll(/>([^<>]+)<\/button>/g)].map(m => m[1]!))
    return row.replace(/<\/button>/g, () => pieces.shift() + "</button>")
  })
