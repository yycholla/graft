// Grows the branches under highlights and tabs, and prints them as inline SVG in
// the same halftone as the trees. The page font is monospaced, so a label's length
// gives its width and nothing is measured.
import {escape} from "./highlight"

/** Pixels per character, and between two tabs, at the body's 15px. style.css sets the same gap. */
const CH = 9, EM = 15, GAP = 24
type Random = () => number
type Spot = readonly [x: number, y: number]
type Node = {x: number; y: number; r: number; from: Node | undefined; shoots: number; bud?: number}

/** The same seed always grows the same branch. */
function seeded(seed: string): Random {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ h >>> 15, 2246822507)
    h = Math.imul(h ^ h >>> 13, 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

/** A bare stem from left to right that wanders as it goes. */
function stem(random: Random, x0: number, x1: number, y: number, r0: number, r1: number, drift = 1.2) {
  const a = random() * 9, b = random() * 9, nodes: Node[] = []
  for (let x = x0; x <= x1; x += 2) {
    const t = (x - x0) / Math.max(1, x1 - x0)
    nodes.push({x, y: y + drift * (Math.sin(x / 27 + a) + .5 * Math.sin(x / 11 + b)), r: r0 + (r1 - r0) * t, from: nodes.at(-1), shoots: 1})
  }
  return nodes
}

/**
 * Space colonization, after Runions et al. Every spot of light pulls on the wood
 * nearest to it, and is used up when a shoot arrives. Shoots fork where the pulls
 * part, and thicken toward the stem by how much they carry. They go at least
 * `sweep` pixels forward for each pixel up or down, so they do not drip.
 */
function colonize(random: Random, stem: Node[], light: Spot[], buds: boolean, sweep = 1.4) {
  const wood = [...stem]
  let left = light
  for (let age = 0; age < 60 && left.length; age++) {
    const pulls = new Map<Node, [number, number]>()
    for (const [x, y] of left) {
      let best: Node | undefined, near = 48
      for (const n of wood) {
        // The stem is slow to sprout again, so most new shoots fork from old ones.
        const d = Math.hypot(x - n.x, y - n.y) * (n.r ? 2 : 1)
        if (d < near && x - n.x > sweep * Math.abs(y - n.y)) { near = d; best = n }
      }
      if (!best) continue
      const pull = pulls.get(best) ?? [0, 0]
      const d = Math.hypot(x - best.x, y - best.y)
      pull[0] += (x - best.x) / d
      pull[1] += (y - best.y) / d
      pulls.set(best, pull)
    }
    if (!pulls.size) break
    for (const [from, [px, py]] of pulls) {
      const long = Math.hypot(px, py) || 1, dx = px / long + (random() - .5) * .3, dy = py / long + (random() - .5) * .5
      const step = 1.6 / (Math.hypot(dx, dy) || 1)
      wood.push({x: from.x + dx * step, y: from.y + dy * step, r: 0, from, shoots: 0})
      from.shoots++
    }
    left = left.filter(([x, y]) => !wood.some(n => Math.hypot(x - n.x, y - n.y) < 2.6))
  }
  // Children come after their parents, so one pass from the end carries the load down.
  const load = new Map<Node, number>()
  for (const n of wood.slice(stem.length).reverse()) {
    const carried = load.get(n) ?? 0
    n.r = Math.min(1.5, Math.max(.5, .2 * Math.sqrt(carried)))
    if (buds && !n.shoots) n.bud = 1.5
    load.set(n.from!, (load.get(n.from!) ?? 0) + carried + 1)
  }
  return wood
}

/** Spots of light in a box, in drifts that sink as they go. Each drift grows one bough, with bare wood between them. */
function scatter(random: Random, x0: number, x1: number, y0: number, y1: number, apart: number) {
  const spots: Spot[] = []
  for (let x = x0 + random() * apart * .4; x < x1 - 6; x += apart * (.7 + random() * .7)) {
    const long = Math.min(x1 - x, 16 + random() * 18), deep = (y1 - y0) * (.55 + random() * .45)
    for (let n = 3 + Math.floor(random() * 3); n > 0; n--) {
      const along = random()
      spots.push([x + long * (.3 + .7 * along), y0 + deep * Math.min(1, along * .6 + random() * .5)])
    }
  }
  return spots
}

/** The light and the dots of engine/ink.blood, from anomalyco/blood, MIT. See licenses/Blood-LICENSE. */
const sun = (x: number, y: number, z: number) => -.8 * x - .42 * y + .24 * z
function halftone(x: number, y: number, light: number) {
  const sy = y * 11 + x * 3, sx = (x + 512) * 11 - y * 3
  const row = Math.floor((sy + 9) / 18), odd = row % 2, col = Math.floor((sx + 9 + odd * 9) / 18)
  const dy = Math.abs(sy - row * 18) / 11.4, dx = Math.abs(sx - col * 18 + odd * 9) / 11.4
  const grain = (col * 7919 + row * 3137 + row * col * 149) % 127 / 400
  const radius = .74 * Math.sqrt(Math.max(0, Math.min(1.3, light * (.85 + grain))))
  return Math.max(0, Math.min(1, (radius - Math.max(dx, dy)) * 2 + .5))
}

/** Room around the words, in pixels. */
const SIDE = 16, HEIGHT = 40
type Print = {width: number; dots: Float32Array}

function print(woods: Node[][], width: number): Print {
  const depth = new Float32Array(width * HEIGHT).fill(-1), light = new Float32Array(width * HEIGHT)
  const dab = (x0: number, y0: number, x1: number, y1: number, r: number, lift: number) => {
    const dx = x1 - x0, dy = y1 - y0, long = dx * dx + dy * dy || 1
    for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - r)); y <= Math.min(HEIGHT - 1, Math.max(y0, y1) + r); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - r)); x <= Math.min(width - 1, Math.max(x0, x1) + r); x++) {
        const k = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / long))
        const ex = (x - x0 - k * dx) / r, ey = (y - y0 - k * dy) / r, d = ex * ex + ey * ey, at = y * width + x
        if (d > 1) continue
        const z = Math.sqrt(1 - d)
        if (z * r + lift <= depth[at]!) continue
        depth[at] = z * r + lift
        light[at] = r < 1.6 ? 1.3 : .2 + 1.15 * Math.max(0, sun(ex, ey, z) + .16)
      }
    }
  }
  for (const wood of woods) for (const n of wood) {
    if (n.from) dab(n.from.x + SIDE, n.from.y, n.x + SIDE, n.y, Math.max(.6, n.r) + .1, 0)
    if (n.bud) dab(n.x + SIDE, n.y, n.x + SIDE, n.y, n.bud, 9)
  }
  return {width, dots: light.map((l, i) => l && halftone(i % width, Math.floor(i / width), l))}
}

/** The dots between two columns, as one path for each of three strengths of ink. */
function ink({width, dots}: Print, from = 0, to = width) {
  const paths = ["", "", ""]
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = from; x < to;) {
      const tone = (n: number) => Math.min(3, Math.floor(dots[y * width + n]! * 3.6)), t = tone(x), start = x
      while (++x < to && tone(x) === t);
      if (t) paths[t - 1] += `M${start - from} ${y}h${x - start}v1h${start - x}z`
    }
  }
  return paths.map((d, i) => d && `<path${i < 2 ? ` opacity="${[.35, .7][i]}"` : ""} d="${d}"/>`).join("")
}

/** Branches beside text scale with it. The others keep to whole pixels. */
const svg = (name: string, width: number, body: string, size = `${+(width / EM).toFixed(3)}em`) =>
  `<svg class="${name}" aria-hidden="true" viewBox="0 0 ${width} ${HEIGHT}" style="width:${size}">${body}</svg>`

/** Where stems run, just under the letters. */
const UNDER = 22.5

/**
 * The branch under `text`. A living one climbs past the last letter. A cut one has
 * snapped, and its end hangs with nothing growing on it. `seed` tells twins apart.
 */
export function limb(text: string, cut = false, seed = "") {
  const random = seeded(text + seed), width = text.length * CH, woods: Node[][] = []
  if (cut) {
    const snap = width * (.42 + random() * .22)
    const held = stem(random, -4, snap - 2, UNDER, 3, 2.4, .8), end = held.at(-1)!
    const hung = stem(random, snap + 3, width + 4, UNDER + 1.5, 2.3, .9, .6)
    const fall = .1 + 1.5 / width + random() * .04
    for (const n of hung) n.y += Math.min(9, (n.x - snap) * fall)
    // Splinters reach across the break from both sides.
    const splinter = (n: Node, dx: number, dy: number): Node[] => [n, {x: n.x + dx, y: n.y + dy, r: .4, from: n, shoots: 0}]
    woods.push(colonize(random, held, scatter(random, 4, snap - 8, UNDER + 4, UNDER + 11, 34), false), hung,
      splinter({...end, y: end.y - 1.4, from: undefined}, 5 + random() * 2, -1.6), splinter({...end, y: end.y + 1.2, from: undefined}, 3, 1.4))
    if (hung[0]) woods.push(splinter({...hung[0], from: undefined}, -4, 1.8))
  } else {
    const wood = stem(random, -4, width, UNDER, 3.1, 1.7)
    const crown = Array.from({length: 6}, (): Spot => [width + 7 + random() * 9, 5 + random() * 22])
    woods.push(colonize(random, wood, scatter(random, 2, width, UNDER + 5, UNDER + 14, 40), true), colonize(random, wood.slice(-2), crown, true, .3))
  }
  return svg("limb", width + 2 * SIDE, ink(print(woods, width + 2 * SIDE)))
}

/** Highlighted words. Cut ones are refused, missing or undone. */
export const stamp = (text: string, cut = false, seed = "") =>
  `<b class="stamp${cut ? " cut" : ""}">${escape(text)}${limb(text, cut, seed)}</b>`

/** One branch under a row of tabs, in a piece for each tab. Under the chosen tab it is alive. */
export function bough(name: string, labels: string[]) {
  const total = labels.reduce((n, label) => n + label.length * CH + GAP, -GAP), width = total + 2 * SIDE
  // The dead branch and the living one share a stem, so that their pieces meet.
  const grown = (alive: boolean) => {
    const random = seeded(name), wood = stem(random, -8, total + 6, 8, 3, 1.1, 1.3)
    let x = 0
    return print([wood, ...labels.map(label => {
      // Each tab grows only from its own wood, so nothing crosses into the next piece.
      const start = x, end = x + label.length * CH, own = seeded(name + label)
      x = end + GAP
      return colonize(own, wood.filter(n => n.x > start - 6 && n.x < end), scatter(own, start, end + 6, 13, alive ? 24 : 17, alive ? 36 : 60), alive)
    })], width)
  }
  const dead = grown(false), live = grown(true)
  let x = SIDE
  return labels.map((label, i) => {
    const from = i ? x - GAP / 2 : 0, wide = label.length * CH, to = i === labels.length - 1 ? width : x + wide + GAP / 2
    const left = +((from - x) / EM).toFixed(3)
    x += wide + GAP
    return svg("bough", to - from, `<g class="wood">${ink(dead, from, to)}</g><g class="live">${ink(live, from, to)}</g>`).replace("style=\"", `style="left:${left}em;`)
  })
}

/** A shoot that leaves the stem forward and then bends up or down to its end. */
function stalk(from: Node, dx: number, dy: number, bud?: number) {
  const nodes: Node[] = [{...from, from: undefined}]
  for (let i = 1; i <= 6; i++) {
    const t = i / 6
    nodes.push({x: from.x + dx * t ** .8, y: from.y + dy * t ** 1.3, r: 1.1 - .5 * t, from: nodes.at(-1), shoots: 0})
  }
  nodes[6]!.bud = bud
  return nodes
}

/** Pixels between two steps of the slider, and from its edge to the first one. style.css sizes the thumb to match. */
const STEP = 23, EDGE = 11

/** The track of a slider with `steps` values: dead wood, a living branch to lay over it, and the fruit to drag along it. */
export function vine(steps: number) {
  const long = (steps - 1) * STEP + 2 * EDGE, width = long + 2 * SIDE
  const grown = (alive: boolean) => {
    const random = seeded("vine"), wood = stem(random, -2, long + 4, 20, 3.2, 1.2, 1.6), woods = [wood]
    // One shoot between every two steps, so each step brings one more to life.
    for (let i = 0; i < steps - 1; i++) {
      const from = wood.find(n => n.x >= EDGE + i * STEP + 4 + random() * 3)!, side = i % 2 ? 1 : -1
      const tall = 7 + random() * 5, shoot = stalk(from, 10 + random() * 4, side * tall, alive ? 1.5 : undefined)
      woods.push(shoot, stalk(shoot[3]!, 5 + random() * 3, side * (random() * 2 - .5), alive ? 1.5 : undefined))
    }
    return ink(print(woods, width))
  }
  const fruit = print([[{x: EDGE, y: 20, r: 0, from: undefined, shoots: 0, bud: 8.5}]], 2 * (SIDE + EDGE))
  return svg("vine wood", width, grown(false), `${width}px`) + svg("vine alive", width, grown(true), `${width}px`) + svg("vine fruit", fruit.width, ink(fruit), `${fruit.width}px`)
}

/** One branch that carries `count` fruits, on alternate sides. A longer one starts out like a shorter one. */
export function cluster(count: number, seed: string) {
  const pitch = 21, random = seeded(seed), long = count * pitch, width = long + 2 * SIDE
  const wood = stem(random, -10, long - 8, 20, 3, 1.3, 1.1)
  const stalks = Array.from({length: count}, (_, i) => {
    const own = seeded(seed + i), from = wood.find(n => n.x >= i * pitch - 6 + own() * 4) ?? wood.at(-1)!
    return stalk(from, 9 + own() * 3, (i % 2 ? 1 : -1) * (9 + own() * 2.5), 6)
  })
  const fruits = stalks.map(s => [{...s.at(-1)!, from: undefined}])
  return svg("cluster", width, `<g class="live">${ink(print([wood, ...stalks.map(s => s.slice(0, -2))], width))}</g><g class="fruit">${ink(print(fruits, width))}</g>`, `${width}px`)
}

/** Adds the branches to a page that only names them. */
export const grow = (html: string) => html
  .replace(/(<(a|b) class="stamp( cut)?"[^>]*>)([^<]+)(?=<\/\2>)/g, (_, open, _tag, cut, text) => open + text + limb(text, !!cut))
  .replace(/<div class="tabs"[^>]* id="(\w+)"[^]*?<\/div>/g, (row, name) => {
    const pieces = bough(name, [...row.matchAll(/>([^<>]+)<\/button>/g)].map(m => m[1]!))
    return row.replace(/<\/button>/g, () => pieces.shift() + "</button>")
  })
