import type {Engine, Point} from "./engine"

// The forest and the fog come from engine/forest.blood. This shader puts the
// moon behind them and prints everything through one coarse halftone.
const vertex = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

const fragment = `#version 300 es
precision highp float;
uniform vec2 size, look;
uniform float time, dusk, lift;
uniform sampler2D near, mid, far, air, grain;
out vec4 ink;

float cloud(vec2 p) {
  return texture(grain, p / 64.).r * .5 + texture(grain, p / 31. + .37).r * .3 + texture(grain, p / 13. + .71).r * .2;
}
float tone(sampler2D layer, vec2 uv, float depth) {
  vec2 at = (uv - .5) * (1. - .035 * depth) + .5 + look * .012 * depth;
  at.y += lift * .05 * depth;
  return texture(layer, at).r * 1.25;
}
// Each step back adds a tree line, then the fog in front of it.
void stand(inout vec3 light, float t, float shine, float air) {
  if (t > .004) light = vec3(.86, .74, .7) * t * shine * (1. + 1.5 * air);
}
void roll(inout vec3 light, vec3 glow, float amount) {
  light = mix(light, glow, clamp(amount, 0., 1.));
}

vec3 scene(vec2 p) {
  vec2 uv = p / size;
  float h = size.y, wide = size.x / h;
  vec2 q = p / h;
  // Ragged edges: the cleared patch is read through the same clouds.
  vec2 fray = vec2(cloud(q * 26. + time * .25), cloud(q * 26. + 9. - time * .2)) - .5;
  float open = smoothstep(.08, .8, texture(air, uv + fray * vec2(.1 / wide, .1)).r);

  float r = min(.235, wide * .3);
  vec2 rise = vec2(wide * mix(.7, .56, dusk), mix(.33, .6, dusk));
  float d = length(q - rise) / r;
  float halo = exp(-max(d - 1., 0.) * 1.5);
  vec3 blood = vec3(.96, .13, .22);
  vec3 light = vec3(.055, .05, .055) + blood * .3 * halo * halo;
  if (d < 1.) {
    vec2 face = (q - rise) / r;
    float seas = smoothstep(.42, .7, cloud(face * 6. + 3.)) * .34 + smoothstep(.46, .6, cloud(face * 17. + 21.)) * .1;
    light = blood * (1.04 - seas) * mix(.78, 1., sqrt(1. - d * d));
  }

  float bank = smoothstep(.12, .95, uv.y);
  float a = cloud(vec2(q.x * 9. - time * .22, q.y * 22.));
  float b = cloud(vec2(q.x * 6. - time * .4, q.y * 15. + 7.));
  float c = cloud(vec2(q.x * 4. - time * .62, q.y * 9. + 19.));
  vec3 mist = mix(vec3(.25, .23, .24), vec3(.56, .13, .17), halo * .8);
  float shut = 1. - open * .94;

  roll(light, mist * .8, smoothstep(.45, .8, a) * .4 * shut);
  stand(light, tone(far, uv, 1.), .16, open);
  roll(light, mist, (bank * .62 + smoothstep(.36, .7, a) * .55 - .12) * shut);
  stand(light, tone(mid, uv, 2.), .3, open);
  roll(light, mist * 1.08, (bank * .6 + smoothstep(.36, .7, b) * .75 - .22) * shut);
  stand(light, tone(near, uv, 3.2), .34, open);
  roll(light, mist * .9, (bank * .42 + smoothstep(.42, .72, c) * .5 - .26) * shut);
  return light;
}

// Something watches from the mid trees, but only where the fog has gone.
float eyes(vec2 p) {
  float seen = 0., unit = max(size.y / 900., .75);
  for (int i = 0; i < 7; i++) {
    float n = float(i);
    vec2 at = vec2(fract(n * .381 + .17) * .9 + .05, .6 + .2 * fract(n * .618 + .3));
    float open = smoothstep(.55, .9, texture(air, at).r);
    float beat = fract(time * .11 + n * .37);
    float lid = open * smoothstep(0., .02, abs(beat - .5));
    vec2 q = p - floor(at * size);
    q.x = abs(q.x) - (6. + mod(n, 3.) * 1.5) * unit;
    q.y /= max(lid, .05);
    seen = max(seen, step(length(q), 2.7 * unit) * step(.15, lid));
  }
  return seen;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  if (eyes(p) > 0.) { ink = vec4(.98, .82, .5, 1); return; }
  // Square dots on a screen turned by about fifteen degrees.
  const mat2 turn = mat2(.966, -.259, .259, .966);
  const float pitch = 3.4;
  vec2 s = turn * p / pitch;
  float row = floor(s.y);
  s.x += mod(row, 2.) * .5;
  vec2 cell = vec2(floor(s.x), row) + .5;
  vec2 off = abs(s - cell);
  vec2 center = (cell - vec2(mod(row, 2.) * .5, 0)) * pitch * turn;
  vec3 light = scene(center);
  float t = max(light.r, max(light.g, light.b));
  float speck = fract(sin(dot(cell, vec2(12.99, 78.23))) * 43758.5);
  float radius = .52 * sqrt(clamp(t * (.88 + .24 * speck), 0., 1.));
  float dot_ = clamp((radius - max(off.x, off.y)) * pitch + .5, 0., 1.);
  // Dark tones get dimmer dots as well as smaller ones, so the night stays quiet.
  ink = vec4(mix(vec3(.035), light / t * mix(.3, .98, smoothstep(0., .75, t)), dot_), 1);
}`

const ROWS = 60, WOOD = 760
type Layer = "near" | "mid" | "far" | "air" | "grain"

export function night(engine: Engine, canvas: HTMLCanvasElement, button: HTMLButtonElement) {
  const gl = canvas.getContext("webgl2", {alpha: false, antialias: false, powerPreference: "low-power"})
  if (!gl) return
  const program = gl.createProgram()
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  // Drawing nothing leaves an opaque canvas, so give the painted moon back.
  const quit = (why: string | null) => { console.error("The forest could not be drawn.", why); canvas.hidden = true }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return quit(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  const at = (name: string) => gl.getUniformLocation(program, name)
  const spot = {size: at("size"), look: at("look"), time: at("time"), dusk: at("dusk"), lift: at("lift")}
  const layers = Object.fromEntries((["near", "mid", "far", "air", "grain"] as const).map((name, i) => {
    gl.uniform1i(at(name), i)
    return [name, {unit: i, texture: gl.createTexture()}]
  })) as Record<Layer, {unit: number; texture: WebGLTexture}>
  const upload = (name: Layer, w: number, h: number, bytes: Uint8Array) => {
    gl.activeTexture(gl.TEXTURE0 + layers[name].unit)
    gl.bindTexture(gl.TEXTURE_2D, layers[name].texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
    const wrap = name === "grain" ? gl.REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  }
  let seed = 1
  upload("grain", 64, 64, Uint8Array.from({length: 4096}, () => (seed = seed * 48271 % 2147483647) >> 8 & 255))

  let w = 0, h = 0, cols = 0, planted = 0
  let fog = new Float32Array(), air = new Uint8Array()
  let cursor: Point | undefined, last: Point | undefined, touched = -Infinity
  let look = [0, 0], time = 40, before = 0, frame = 0
  const quiet = matchMedia("(prefers-reduced-motion: reduce)")
  let still = quiet.matches

  const fit = () => {
    if (canvas.clientWidth === w && canvas.clientHeight === h) return
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    canvas.width = w
    canvas.height = h
    gl.viewport(0, 0, w, h)
    const shape = Math.min(w / h, 3)
    // A phone's address bar changes the height a little. Keep those trees.
    if (Math.abs(shape / planted - 1) > .12 || !planted) {
      planted = shape
      const wide = Math.round(WOOD * shape)
      for (const [i, name] of (["near", "mid", "far"] as const).entries()) upload(name, wide, WOOD, engine.wood(i, wide, WOOD))
    }
    cols = Math.max(2, Math.round(ROWS * w / h))
    fog = new Float32Array(cols * ROWS * 3)
    air = new Uint8Array(cols * ROWS)
    last = undefined
  }

  const draw = (now: number) => {
    frame = 0
    fit()
    if (!w || !h) return
    const dt = Math.min(.05, Math.max(.001, (now - before) / 1000))
    // Without a cursor to follow, a slow clearing wanders near the moon.
    const idle = now - touched > 9000
    const active = now - touched < 1500
    if (!still && !active && now - before < 45) return void (frame = requestAnimationFrame(draw))
    before = now
    if (!still) time += dt
    const goal: Point = cursor && !idle ? cursor
      : [w * (.64 + .13 * Math.sin(time * .19)), h * (.56 + .12 * Math.sin(time * .13 + 1))]
    const cell = ROWS / h, to: Point = [goal[0] * cell, goal[1] * cell]
    // The wanderer fades in where it is, rather than cutting a path from the cursor.
    const from = last && Math.hypot(to[0] - last[0], to[1] - last[1]) < ROWS * .7 ? last : to
    const radius = ROWS * Math.min(.19, w / h * .24)
    if (still) {
      fog.fill(0)
      engine.waft(fog, cols, to, to, radius * 1.15, .001)
    } else engine.waft(fog, cols, from, to, radius, dt)
    last = to
    for (let i = 0; i < air.length; i++) air[i] = fog[i]! * 255
    upload("air", cols, ROWS, air)
    const ease = still ? 0 : 1 - Math.exp(-dt * 3)
    look = [look[0]! + (goal[0] / w - .5 - look[0]!) * ease, look[1]! + (goal[1] / h - .5 - look[1]!) * ease]
    const end = Math.max(1, document.documentElement.scrollHeight - innerHeight)
    gl.uniform2f(spot.size, w, h)
    gl.uniform2f(spot.look, look[0]!, look[1]!)
    gl.uniform1f(spot.time, time)
    gl.uniform1f(spot.dusk, Math.min(1, Math.max(0, scrollY / end)))
    gl.uniform1f(spot.lift, Math.max(0, Math.min(scrollY, end - scrollY, h)) / h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!still) frame = requestAnimationFrame(draw)
  }
  const wake = () => { frame ||= requestAnimationFrame(draw) }

  const follow = (e: PointerEvent) => { cursor = [e.clientX, e.clientY]; touched = performance.now(); wake() }
  addEventListener("pointermove", follow, {passive: true})
  addEventListener("pointerdown", follow, {passive: true})
  addEventListener("scroll", wake, {passive: true})
  new ResizeObserver(wake).observe(canvas)
  canvas.addEventListener("webglcontextlost", () => { canvas.hidden = true })

  const settle = () => { button.setAttribute("aria-pressed", String(still)); wake() }
  button.hidden = false
  button.addEventListener("click", () => { still = !still; settle() })
  quiet.addEventListener("change", () => { still = quiet.matches; settle() })
  settle()
}
