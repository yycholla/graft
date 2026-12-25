// The thing among the trees. It walks only after the light has left it alone
// for a while, and stops in the middle of a step when the light finds it. It
// walks slowly, a little at a time and with its eyes shut, so that nobody sees
// it move: they only find it somewhere else.
import type {Point} from "./engine"

/** Seconds in the dark before it dares to move. */
export const WAIT = 4
/** Its height, walking speed and stride, all as parts of the window's height. */
export const TALL = .28, PACE = .028, STRIDE = .13
/** How far it goes before it stops to look, and for how long it looks. */
const LEG = .11, REST = 5

export type Stalker = {
  /** Across, in heights of the window. */
  x: number
  facing: 1 | -1
  /** How far it has walked. The pose follows from this, so that its feet hold the ground. */
  walked: number
  dark: number
  rest: number
  /** What is left of this stretch of its walk. */
  leg: number
  walking: boolean
  /** It creeps up to the light's edge, then draws back, and so on. */
  bold: boolean
}
export const stalker = (x: number): Stalker => ({x, facing: -1, walked: 0, dark: 0, rest: 0, leg: LEG, walking: false, bold: true})

/** Moves it by one frame. `feet` is where it stands on the screen. Everything is in heights of the window. */
export function stalk(s: Stalker, feet: Point, lamp: Point, reach: number, [low, high]: Point, dt: number) {
  const nearest = Math.min(feet[1], Math.max(feet[1] - TALL, lamp[1]))
  const lit = Math.hypot(feet[0] - lamp[0], nearest - lamp[1]) < reach * 1.1 + .07
  s.walking = false
  s.dark = lit ? 0 : s.dark + dt
  if (s.dark < WAIT) return
  if ((s.rest -= dt) > 0) return
  const side = feet[0] < lamp[0] ? -1 : 1
  const goal = Math.min(high, Math.max(low, s.x + lamp[0] - feet[0] + side * (reach * 1.1 + (s.bold ? .12 : .5))))
  const step = Math.min(PACE * dt, Math.abs(goal - s.x))
  if (step < 1e-5 || s.leg <= 0) {
    if (step < 1e-5) s.bold = !s.bold
    s.leg = LEG
    s.rest = REST
    return
  }
  s.facing = goal < s.x ? -1 : 1
  s.x += s.facing * step
  s.walked += step
  s.leg -= step
  s.walking = true
}
