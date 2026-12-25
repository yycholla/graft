// Typed access to engine/run.blood. Works in the browser and in Bun, so the
// build can print the same answers into the page that the reader gets live.
export type Json = null | boolean | number | string | Json[] | {[key: string]: Json}
export type GraphError = {message: string; path?: (string | number)[]; locations?: {line: number; column: number}[]}
export type Body = {data?: Json; errors?: GraphError[]}
export type Report = {
  body: Body
  calls: {field: string; parents: number}[]
  unions: {tree: number; variety: string}[]
}
export type Found = {id: number; variety: string}[]
export type Search = {body: Body; sql: {text: string; values: string[]}[]}
export type Branch = {
  path: string; label: string; value: string
  kind: "limb" | "fruit" | "cut" | "trunk" | "root"
  from: number; depth: number; leaves: number
  x0: number; y0: number; r0: number; cx: number; cy: number; x1: number; y1: number; r1: number
}
export type Plan = {branches: Branch[]; hidden: number}
export type Point = readonly [x: number, y: number]
export type Viewer = "" | "visitor" | "Ada" | "head gardener"

type Exports = {
  memory: WebAssembly.Memory
  __wasm_call_ctors?: () => void
  blood_alloc(size: number, align: number): number
  blood_free(at: number, size: number): void
  orchard_run(q: number, ql: number, v: number, vl: number, w: number, wl: number, atomic: number, out: number, cap: number): number
  orchard_search(q: number, ql: number, w: number, wl: number, r: number, rl: number, out: number, cap: number): number
  orchard_sdl(out: number, cap: number): number
  orchard_grow(data: number, len: number, w: number, h: number, reach: number, out: number, cap: number): number
  orchard_print(b: number, bl: number, w: number, px: number, pl: number, d: number, dl: number, l: number, ll: number): void
  orchard_wood(depth: number, w: number, t: number, tl: number, z: number, zl: number, l: number, ll: number): void
  orchard_waft(a: number, al: number, b: number, bl: number, w: number, ax: number, ay: number, bx: number, by: number, radius: number, dt: number): void
}

const REPLY = 1 << 20
const utf8 = new TextEncoder(), text = new TextDecoder()

export class Engine {
  private constructor(private readonly x: Exports) {}

  static async load(bytes: ArrayBuffer) {
    const {instance} = await WebAssembly.instantiate(bytes, {}) as WebAssembly.WebAssemblyInstantiatedSource
    const x = instance.exports as unknown as Exports
    x.__wasm_call_ctors?.()
    return new Engine(x)
  }

  /** Allocate for one call. The callback must not keep the addresses. */
  private scratch<T>(sizes: number[], use: (at: number[]) => T): T {
    const at: number[] = []
    try {
      for (const size of sizes) {
        const p = this.x.blood_alloc(Math.max(size, 1), 16) >>> 0
        if (!p) throw new Error("The engine is out of memory")
        at.push(p)
      }
      return use(at)
    } finally {
      at.forEach((p, i) => this.x.blood_free(p, Math.max(sizes[i]!, 1)))
    }
  }

  private ask(inputs: string[], call: (args: number[], out: number) => number): string {
    const bytes = inputs.map(s => utf8.encode(s))
    return this.scratch([...bytes.map(b => b.length), REPLY], at => {
      const args: number[] = []
      bytes.forEach((b, i) => {
        new Uint8Array(this.x.memory.buffer).set(b, at[i]!)
        args.push(at[i]!, b.length)
      })
      const out = at.at(-1)!, n = call(args, out) >>> 0
      if (!n) throw new Error("The engine gave no reply")
      return text.decode(new Uint8Array(this.x.memory.buffer, out, n))
    })
  }

  run(query: string, {variables = "{}", viewer = "" as Viewer, atomic = false} = {}): Report {
    return JSON.parse(this.ask([query, variables, viewer], (a, out) =>
      this.x.orchard_run(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, atomic ? 1 : 0, out, REPLY)))
  }

  /** Asks the PostgreSQL graph. `rows` is what the database answers. */
  search(query: string, viewer: Viewer, rows: Found = []): Search {
    return JSON.parse(this.ask([query, viewer, JSON.stringify(rows)], (a, out) =>
      this.x.orchard_search(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, out, REPLY)))
  }

  sdl() { return this.ask([], (_, out) => this.x.orchard_sdl(out, REPLY)) }

  grow(data: Json, width: number, height: number, reach: number): Plan {
    return JSON.parse(this.ask([JSON.stringify(data)], (a, out) =>
      this.x.orchard_grow(a[0]!, a[1]!, width, height, reach, out, REPLY)))
  }

  print(branches: Float32Array, image: ImageData) {
    const n = image.width * image.height
    this.scratch([branches.byteLength, n * 4, n * 4, n * 4], ([b, px, d, l]) => {
      new Float32Array(this.x.memory.buffer, b!, branches.length).set(branches)
      this.x.orchard_print(b!, branches.length, image.width, px!, n * 4, d!, n, l!, n)
      image.data.set(new Uint8Array(this.x.memory.buffer, px!, n * 4))
    })
  }

  /** One depth of the forest, as a tone per pixel. Depth 0 is nearest. */
  wood(depth: number, width: number, height: number) {
    const n = width * height
    return this.scratch([n, n * 4, n * 4], ([t, z, l]) => {
      this.x.orchard_wood(depth, width, t!, n, z!, n, l!, n)
      return new Uint8Array(this.x.memory.buffer, t!, n).slice()
    })
  }

  /** Moves the fog in place. It holds clearness, then speed in x and y. */
  waft(fog: Float32Array, width: number, [ax, ay]: Point, [bx, by]: Point, radius: number, dt: number) {
    this.scratch([fog.byteLength, fog.byteLength], ([a, b]) => {
      new Float32Array(this.x.memory.buffer, a!, fog.length).set(fog)
      this.x.orchard_waft(a!, fog.length, b!, fog.length, width, ax, ay, bx, by, radius, dt)
      fog.set(new Float32Array(this.x.memory.buffer, b!, fog.length))
    })
  }
}
