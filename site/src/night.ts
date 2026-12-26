import type {Engine, Point} from "./engine"
import {stalk, stalker, STRIDE, TALL} from "./stalker"

// The forest and the fog come from engine/forest.blood. This shader puts the
// moon behind them and prints everything through one coarse halftone.
const vertex = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

/** Half the distance between two eyes, on a screen 900 pixels high. */
const GAP = 4.5, PAIRS = 9
/** The walker stands between the pines and the brush. Its poses are drawn in frames this wide for their height. */
const WALK = 1.2, FRAME = .75, POSES = 6
const fragment = `#version 300 es
#define GAP ${GAP.toFixed(1)}
#define PAIRS ${PAIRS}
#define BRUSH 1.4
#define WALK ${WALK.toFixed(1)}
#define FRAME ${FRAME}
#define POSES ${POSES.toFixed(1)}
#define TALL ${TALL}
#define NIGHT .45
#define GLOOM .24
#define HAZE .72
precision highp float;
uniform vec2 size, look;
uniform float time, dusk, lift;
uniform vec3 lamp;
// Where the walker's feet are on its layer, its pose, and which way it faces.
uniform vec4 walk;
uniform float wary;
uniform sampler2D near, mid, far, brush, heart, walker, air, grain;
uniform vec2 spots[PAIRS];
out vec4 ink;

// Smooth value noise with one unit per grain. A single fetch does the blending.
float noise(vec2 p) {
  vec2 i = floor(p - .5), f = p - .5 - i;
  return texture(grain, (i + f * f * (3. - 2. * f) + .5) / 64.).r;
}
float cloud(vec2 p) {
  return noise(p) * .5 + noise(p * 2.06 + 23.7) * .3 + noise(p * 4.9 + 45.4) * .2;
}
// Rounded lumps with dark folds between them.
float puff(vec2 p) {
  return noise(p) * .56 + abs(noise(p * 2.1 + 11.3) * 2. - 1.) * .3 + abs(noise(p * 4.7 + 31.9) * 2. - 1.) * .14;
}
// How dense a bank is here, and how much moonlight reaches this side of it.
vec2 bank(vec2 p, vec2 moonward) {
  float here = puff(p), lit = here - puff(p + moonward * .55);
  return vec2(smoothstep(.34, .58, here), clamp(.5 + lit * 5., .12, 2.3));
}
float tone(sampler2D layer, vec2 uv, float depth) {
  vec2 at = (uv - .5) * (1. - .035 * depth) + .5 + look * .012 * depth;
  at.y += lift * .05 * depth;
  return texture(layer, at).r * 1.25;
}
// Each step back adds a tree line, then the fog in front of it.
const vec3 BARK = vec3(.86, .74, .7), HEART = vec3(.56, .012, .045);
void stand(inout vec3 light, float t, vec3 bark, float shine, float beam) {
  if (t > .004) light = bark * min(1., t * shine * (NIGHT + 3.4 * beam));
}
void roll(inout vec3 light, vec3 glow, float amount) {
  light = mix(light, glow, clamp(amount, 0., 1.));
}

// Something watches from hollows in the brush, and shuts its eyes when the light comes near.
// The spots come from the page, which knows where the leaves are thick.
// They move with the brush, which is farther away than the bare trees.
vec2 spot(int i) {
  vec2 at = (spots[i] - vec2(0, lift * .05 * BRUSH) - look * .012 * BRUSH - .5) / (1. - .035 * BRUSH) + .5;
  return floor(at * size);
}
float reach() { return min(size.y, size.x * 1.6) * .2; }
float unit() { return clamp(size.y / 900., .8, 1.5); }
float hollow(vec2 p) {
  float dark = 0., fray = 2. * cloud(p * .9) - 1.;
  for (int i = 0; i < PAIRS; i++) {
    if (spots[i].x < 0.) continue;
    vec2 q = (p - spot(i)) / (GAP * unit());
    dark = max(dark, 1. - smoothstep(1.6, 3.4, length(q * vec2(1, 1.5)) + fray));
  }
  return dark;
}
// The foreground repeats the brush, larger and mirrored, in front of the reader.
float hedge(vec2 uv) { return tone(brush, vec2(.8 - uv.x * .6, uv.y * .6 + .225), 3.); }
// The walker's own pixel, from the sheet of poses. The sheet is printed mirrored.
vec2 beside(vec2 uv) {
  vec2 at = (uv - .5) * (1. - .035 * WALK) + .5 + look * .012 * WALK;
  at.y += lift * .05 * WALK;
  return (at - walk.xy) * vec2(size.x / size.y, 1) / TALL;
}
float husk(vec2 uv) {
  vec2 q = beside(uv);
  q = vec2(.5 + q.x * walk.w / FRAME, q.y + .985);
  if (q.x < 0. || q.x > 1. || q.y < 0. || q.y > 1.) return 0.;
  // One pose melts into the next.
  float pose = floor(walk.z), next = mod(pose + 1., POSES);
  return mix(texture(walker, vec2(1. - (pose + q.x) / POSES, q.y)).r, texture(walker, vec2(1. - (next + q.x) / POSES, q.y)).r, walk.z - pose) * 1.25;
}
float pair(vec2 p, vec2 at, float lid) {
  vec2 q = p - at;
  q.x = abs(q.x) - GAP * unit();
  q.y /= max(lid * .75, .05);
  return step(length(q), 1.9 * unit()) * lid;
}
float eyes(vec2 p) {
  float seen = 0.;
  for (int i = 0; i < PAIRS; i++) {
    if (spots[i].x < 0.) continue;
    float n = float(i);
    float dark = mix(1., smoothstep(1.15, 1.6, length(spot(i) - lamp.xy) / reach()), min(1., lamp.z * 2.));
    // Each pair comes and goes on its own, and blinks while it is there.
    float awake = smoothstep(-.15, .1, sin(time * (.13 + .02 * n) + n * 2.4));
    float lid = dark * awake * smoothstep(0., .02, abs(fract(time * .07 + n * .37) - .5));
    seen = max(seen, pair(p, spot(i), lid) * (.6 + .13 * mod(n, 4.)));
  }
  vec2 uv = p / size;
  // The walker's eyes sit in its face, wherever it goes.
  vec2 face = walk.xy + vec2(walk.w * .077 * size.y / size.x, -.775) * TALL;
  face = (face - vec2(0, lift * .05 * WALK) - look * .012 * WALK - .5) / (1. - .035 * WALK) + .5;
  if (tone(brush, uv, BRUSH) < .004) seen = max(seen, pair(p, floor(face * size), wary) * .9);
  return seen > 0. && max(max(tone(mid, uv, 2.2), tone(heart, uv, 2.2)), max(hedge(uv), tone(near, uv, 3.2))) < .004 ? seen : 0.;
}

vec3 scene(vec2 p) {
  vec2 uv = p / size;
  float h = size.y, wide = size.x / h;
  vec2 q = p / h;
  // The reader's flashlight: an uneven bright disc with an edge, inside a wide
  // faint spill. Things farther away catch less of it.
  float ring = length(p - lamp.xy) / reach();
  float disc = smoothstep(1.08, .84, ring + (noise(q * 9.) - .5) * .1) * mix(1., .5, smoothstep(.1, 1., ring));
  // Where the light burns fog off: evenly to just past the rim, or a bank glows there.
  float burn = smoothstep(1.35, .95, ring) * lamp.z;
  float spill = smoothstep(2.1, .9, ring);
  float beam = lamp.z * (.86 * disc + .15 * spill * spill);

  vec2 curl = vec2(noise(q * 7. + time * .11), noise(q * 7. + 23. - time * .09)) - .5;
  // The light stirs the fog: barely at its rim, then more and more. The pushes
  // stay smaller than the shapes they move, or the smoke folds into knots.
  float pull = lamp.z * exp(-ring * ring * 1.1);
  vec2 eddy = vec2(noise(q * 24. + time * .3), noise(q * 24. + 31. - time * .26)) - .5;
  vec2 bent = q + (curl * .07 + eddy * .025) * pull;
  // Fine smoke, warped once by itself so that it curls at the edges.
  vec2 smoke = vec2(bent.x * 12. - time * .45, bent.y * 19. + time * .3);
  smoke += (vec2(noise(smoke * .7 + 5.), noise(smoke * .7 + 37.)) - .5) * 2.2;
  float thick = smoothstep(.3, .74, cloud(smoke));
  float raw = texture(air, uv + curl * vec2(.07 / wide, .07)).r;
  float open = smoothstep(thick * .62, thick * .62 + .38, raw) * (1. - .55 * thick * thick);

  float r = min(.235, wide * .3);
  vec2 rise = vec2(wide * mix(.7, .56, dusk), mix(.33, .6, dusk));
  float d = length(q - rise) / r;
  float halo = exp(-max(d - 1., 0.) * 1.5);
  vec3 blood = vec3(.96, .13, .22);
  vec3 light = vec3(.03, .027, .03) + blood * .17 * halo * halo;
  if (d < 1.) {
    vec2 face = (q - rise) / r;
    float seas = smoothstep(.42, .7, cloud(face * 6. + 3.)) * .34 + smoothstep(.46, .6, cloud(face * 17. + 21.)) * .1;
    light = blood * (.72 - .8 * seas) * mix(.78, 1., sqrt(1. - d * d));
  }

  float low = smoothstep(.12, .95, uv.y);
  vec2 moonward = normalize(rise - q + vec2(0, -.12));
  vec2 a = bank(vec2(bent.x * 5.2 - time * .13, bent.y * 9.5), moonward);
  vec2 b = bank(vec2(bent.x * 3.7 - time * .2, bent.y * 6.8 + 7.), moonward);
  vec2 c = bank(vec2(bent.x * 2.6 - time * .3, bent.y * 4.7 + 19.), moonward);
  // The moon tints the fog red, but the flashlight is white.
  vec3 mist = mix(vec3(.33, .305, .3), vec3(.68, .13, .17), halo * .8) * GLOOM + vec3(.2, .19, .18) * (.5 + .7 * thick) * beam;
  a.y = mix(a.y, .9, burn * .6);
  b.y = mix(b.y, .9, burn * .6);
  c.y = mix(c.y, .9, burn * .6);
  // In the light, the haze between the strands turns clear.
  // Outside the beam the fog is thin. The light first thickens it, then burns it off.
  float shut = (1. - open * .96) * mix(1., .04 + .1 * thick, burn);
  shut *= mix(HAZE, 1., min(1., spill * lamp.z)) * (1. - .6 * pull * pull);
  // The moon burns through whatever drifts across it.
  float veil = shut * mix(1., .5, smoothstep(1.5, .7, d));

  roll(light, mist * a.y * .9, a.x * .62 * veil);
  stand(light, tone(far, uv, 1.), BARK, .16, beam * .4);
  roll(light, mist * a.y, (low * .5 + a.x * .55 - .1) * veil);
  // Something stands behind the brush. In the light it is a black shape with mist
  // at its back. In the dark it is barely there.
  vec2 back = (beside(uv) + vec2(0, .56)) * vec2(2.3, 1.5);
  light = mix(light, vec3(.4, .37, .35) * (.6 + .5 * thick) * beam, .85 * exp(-dot(back, back) * 1.6) * min(1., beam * 2.5));
  float leaf = tone(brush, uv, BRUSH);
  float bark = husk(uv), body = min(1., bark * 4.) * mix(.3, 1., min(1., beam * 2.5));
  light = mix(light, BARK * (.012 + .1 * smoothstep(.6, 1., bark) * beam), body);
  if (leaf > .004) body = 0.;
  stand(light, leaf, BARK, .2, beam * .7);
  light *= 1. - .97 * hollow(p);
  roll(light, mist * b.y, low * .3 * veil);
  stand(light, tone(mid, uv, 2.2), BARK, .3, beam);
  // One tree bleeds.
  stand(light, tone(heart, uv, 2.2), HEART, .8, beam);
  roll(light, mist * b.y * 1.15, (low * .45 + b.x * .75 - .2) * veil);
  stand(light, hedge(uv), BARK, .07, beam);
  stand(light, tone(near, uv, 3.2), BARK, .34, beam * 1.3);
  roll(light, mist * c.y * 1.2, (low * .5 + c.x * .7 - .3) * veil);
  // Lit air, so that the disc shows even where there is nothing to hit.
  light += vec3(.1, .094, .086) * (.55 + .9 * thick) * disc * lamp.z * (1. - .85 * body);
  return light;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  float gaze = eyes(p);
  if (gaze > 0.) { ink = vec4(vec3(.8, .42, .18) * gaze, 1); return; }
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

const ROWS = 80, WOOD = 760
const depths = ["near", "mid", "far", "brush", "heart"] as const
type Layer = typeof depths[number] | "walker" | "air" | "grain"

/** Places inside the brush for pairs of eyes, clear of anything nearer. A negative x means none. */
function hides(brush: Uint8Array, trees: Uint8Array[], wide: number) {
  const spots = new Float32Array(PAIRS * 2).fill(-1), gap = Math.round(GAP * WOOD / 900)
  const leaf = (x: number, y: number) => brush[y * wide + x]! > 0
  // Undoes the shader's `hedge`, near enough while nothing moves.
  const free = (x: number, y: number) => trees.every(t => !t[y * wide + x])
    && !leaf(Math.round((.8 - x / wide * .6) * wide), Math.round((y / WOOD * .6 + .225) * WOOD))
  for (let n = 0; n < PAIRS; n++) {
    const start = Math.round((n + .2 + .6 * (n * .618 % 1)) / PAIRS * wide)
    seek: for (let step = 0; step < wide / PAIRS / 2; step++) {
      const x = start + (step % 2 ? step : -step), reach = gap + 5
      if (x < reach || x >= wide - reach) continue
      for (let y = Math.round(WOOD * .7); y < WOOD * .86; y += 2) {
        if (![-reach, 0, reach].every(d => leaf(x + d, y - 5) && leaf(x + d, y + 5))) continue
        if (![-gap, gap].every(d => [-3, 0, 3].every(e => free(x + d + e, y)))) continue
        spots.set([x / wide, y / WOOD], n * 2)
        break seek
      }
    }
  }
  return spots
}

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
  // Drawing nothing leaves an opaque canvas, so uncover the painted moon behind it.
  const quit = (why: string) => { console.error("The forest could not be drawn.", why); canvas.hidden = true }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return quit([gl.getProgramInfoLog(program), ...gl.getAttachedShaders(program)!.map(s => gl.getShaderInfoLog(s))].join("\n"))
  gl.useProgram(program)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  const at = (name: string) => gl.getUniformLocation(program, name)
  const spot = {size: at("size"), look: at("look"), time: at("time"), dusk: at("dusk"), lift: at("lift"), lamp: at("lamp"), walk: at("walk"), wary: at("wary")}
  const layers = Object.fromEntries(([...depths, "walker", "air", "grain"] as const).map((name, i) => {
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

  const TALLEST = 320
  upload("walker", TALLEST * FRAME * POSES, TALLEST, engine.wood(5, TALLEST * FRAME * POSES, TALLEST))

  let w = 0, h = 0, cols = 0, planted = 0
  let fog = new Float32Array(), air = new Uint8Array()
  let cursor: Point | undefined, last: Point | undefined, touched = -Infinity
  let look = [0, 0], glow = 0, beam: Point | undefined, time = 40, before = 0, frame = 0
  let walker: ReturnType<typeof stalker> | undefined, wary = 0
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
      const woods = depths.map((name, i) => {
        const tones = engine.wood(i, wide, WOOD)
        upload(name, wide, WOOD, tones)
        return tones
      })
      gl.uniform2fv(at("spots[0]"), hides(woods[3]!, [woods[1]!, woods[4]!], wide))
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
    const radius = ROWS * Math.min(.1, w / h * .15)
    if (still) {
      fog.fill(0)
      engine.waft(fog, cols, to, to, radius * 1.15, .001)
    } else engine.waft(fog, cols, from, to, radius, dt)
    last = to
    for (let i = 0; i < air.length; i++) air[i] = fog[i]! * 255
    upload("air", cols, ROWS, air)
    const ease = still ? 0 : 1 - Math.exp(-dt * 3)
    look = [look[0]! + (goal[0] / w - .5 - look[0]!) * ease, look[1]! + (goal[1] / h - .5 - look[1]!) * ease]
    // The light swings a little behind the hand. Alone, it is weaker.
    const swing = still || !beam ? 1 : 1 - Math.exp(-dt * 14)
    beam = beam ? [beam[0] + (goal[0] - beam[0]) * swing, beam[1] + (goal[1] - beam[1]) * swing] : goal
    const power = cursor && !idle ? 1 : .6
    glow += (power - glow) * (still ? 1 : 1 - Math.exp(-dt * 4))
    const end = Math.max(1, document.documentElement.scrollHeight - innerHeight)
    const lift = Math.max(0, Math.min(scrollY, end - scrollY, h)) / h
    // The walker keeps to the pale trees beside the title, where it has the most cover.
    const wide = w / h, range: Point = wide > 1.2 ? [wide * .44, wide * .7] : [wide * .12, wide * .88]
    walker ??= stalker(wide * .6)
    walker.x = Math.min(range[1], Math.max(range[0], walker.x))
    // The same rise as `hill` in forest.blood, which prints mirrored.
    const u = wide - walker.x, ground = .885 + .018 * Math.sin(u * 3.1 + 2) + .009 * Math.sin(u * 8.3 + 1)
    const shrink = 1 - .035 * WALK
    const feet: Point = [
      ((walker.x / wide - .5 - look[0]! * .012 * WALK) / shrink + .5) * wide,
      (ground - .5 - look[1]! * .012 * WALK - lift * .05 * WALK) / shrink + .5,
    ]
    if (!still) stalk(walker, feet, [beam[0] / h, beam[1] / h], Math.min(1, wide * 1.6) * .2, range, dt)
    // Its eyes shut in the light and while it walks, and open again slowly.
    wary = walker.dark && !walker.walking ? Math.min(1, wary + dt * .8) : Math.max(0, wary - dt * 8)
    gl.uniform4f(spot.walk, walker.x / wide, ground, walker.walked / STRIDE * POSES % POSES, walker.facing)
    gl.uniform1f(spot.wary, wary)
    gl.uniform2f(spot.size, w, h)
    gl.uniform2f(spot.look, look[0]!, look[1]!)
    gl.uniform3f(spot.lamp, beam[0], beam[1], glow)
    gl.uniform1f(spot.time, time)
    gl.uniform1f(spot.dusk, Math.min(1, Math.max(0, scrollY / end)))
    gl.uniform1f(spot.lift, lift)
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
