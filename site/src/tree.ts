import type {Branch, Engine, Json} from "./engine"

type Shape = [x0: number, y0: number, r0: number, cx: number, cy: number, x1: number, y1: number, r1: number]
type Limb = {now: Shape; goal: Shape; from: Shape; delay: number; branch: Branch; red: boolean; dying: boolean}
const shape = (b: Branch): Shape => [b.x0, b.y0, b.r0, b.cx, b.cy, b.x1, b.y1, b.r1]
const bud = (b: Branch): Shape => [b.x0, b.y0, 0, b.x0, b.y0, b.x0, b.y0, 0]
const ends = {limb: 0, fruit: 1, cut: 2, trunk: 3, root: 4} as const
const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined
const TURN = 620

/** A response drawn as a tree. Branches keep their identity by response path. */
export class Tree {
  private limbs = new Map<string, Limb>()
  private order: string[] = []
  private started = 0
  private frame = 0
  private data: Json = null
  private image: ImageData | undefined
  private readonly tips: HTMLElement
  private readonly canvas: HTMLCanvasElement

  constructor(
    private readonly engine: Engine,
    private readonly host: HTMLElement,
    private readonly options: {labels: number; reach: number; onPick?: (path: string) => void},
  ) {
    this.canvas = host.querySelector("canvas")!
    this.tips = host.querySelector(".tips") ?? document.createElement("div")
    new ResizeObserver(() => { if (this.order.length) this.show(this.data, {instant: true}) }).observe(host)
  }

  /** Red marks what this change added, or the paths that `red` names. */
  show(data: Json, {instant = false, red}: {instant?: boolean; red?: (path: string) => boolean} = {}) {
    this.data = data
    const w = Math.round(this.host.clientWidth), h = Math.round(this.host.clientHeight)
    if (!w || !h) return
    if (this.image?.width !== w || this.image.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
      this.image = new ImageData(w, h)
    }
    const reach = Math.max(40, Math.min(w * this.options.reach, w / 2 - this.options.labels))
    const plan = this.engine.grow(data, w, h, reach)
    const first = !this.limbs.size
    const next = new Map<string, Limb>()
    for (const b of plan.branches) {
      const old = this.limbs.get(b.path)
      const goal = shape(b)
      const isNew = !first && !instant && !old
      next.set(b.path, {
        now: old ? old.now : bud(b), from: old ? [...old.now] : bud(b), goal, branch: b, dying: false,
        delay: first ? b.depth * 190 : isNew ? 160 : 0,
        red: red ? red(b.path) : isNew && b.kind !== "root" || (instant && !!old?.red),
      })
    }
    for (const [path, old] of this.limbs) {
      if (next.has(path) || instant) continue
      next.set(path, {...old, from: [...old.now], goal: bud(old.branch), dying: true, delay: 0})
    }
    this.limbs = next
    this.order = [...next.keys()]
    this.label(plan.branches, plan.hidden)
    cancelAnimationFrame(this.frame)
    this.started = performance.now()
    if (instant || still?.matches) this.draw(Infinity)
    else this.frame = requestAnimationFrame(this.step)
  }

  private step = (now: number) => {
    if (this.draw(now - this.started)) this.frame = requestAnimationFrame(this.step)
  }

  private draw(age: number) {
    const out = new Float32Array(this.order.length * 10)
    let moving = false, at = 0
    for (const path of this.order) {
      const limb = this.limbs.get(path)!
      const t = Math.min(1, Math.max(0, (age - limb.delay) / TURN))
      const ease = 1 - (1 - t) ** 3
      if (t < 1) moving = true
      limb.now = limb.goal.map((g, i) => t === 1 ? g : limb.from[i]! + (g - limb.from[i]!) * ease) as Shape
      if (limb.dying && t === 1) continue
      out.set(limb.now, at)
      out[at + 8] = limb.red ? 1 : 0
      out[at + 9] = ends[limb.branch.kind]
      at += 10
    }
    this.engine.print(out.subarray(0, at), this.image!)
    this.canvas.getContext("2d")!.putImageData(this.image!, 0, 0)
    if (!moving) {
      for (const [path, limb] of this.limbs) if (limb.dying) this.limbs.delete(path)
      this.order = [...this.limbs.keys()]
    }
    return moving
  }

  private label(branches: Branch[], hidden: number) {
    if (!this.options.labels) return
    const w = this.canvas.width, mid = w / 2
    this.tips.replaceChildren(...branches.filter(b => b.path !== "data" && (b.kind === "fruit" || b.kind === "cut")).map(b => {
      const west = b.x1 < mid, pick = this.options.onPick
      const tip = document.createElement(pick ? "button" : "span")
      tip.className = `tip ${west ? "west" : "east"} ${b.kind}`
      tip.style.top = `${b.y1}px`
      const gap = 12
      if (west) { tip.style.right = `${w - b.x1 + gap}px`; tip.style.maxWidth = `${b.x1 - gap}px` }
      else { tip.style.left = `${b.x1 + gap}px`; tip.style.maxWidth = `${w - b.x1 - gap}px` }
      const key = document.createElement("span"), value = document.createElement("b")
      key.textContent = b.label
      value.textContent = b.value
      tip.append(key, " ", value)
      if (this.limbs.get(b.path)?.red) tip.classList.add("new")
      if (pick) {
        const path = b.path.split(".").slice(1).filter(p => !/^\d+$/.test(p)).join(".")
        tip.title = tip.ariaLabel = `Remove ${path.split(".").at(-1)} from the query (${b.value})`
        tip.addEventListener("click", () => pick(path))
      }
      return tip
    }))
    if (hidden) {
      const more = document.createElement("span")
      more.className = "tip more"
      more.textContent = `${hidden} more not drawn`
      this.tips.append(more)
    }
  }
}
