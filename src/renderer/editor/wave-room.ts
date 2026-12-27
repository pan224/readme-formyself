/**
 * Where there is room in a timing diagram: words stand beside what is drawn and not on it. Every signal, name and line that is
 * there is held with a weight, which says how much is lost if something covers it. Pure but for the widths of letters.
 */
import { widthOf } from './wave-parts'
import { type Change, wordsOf } from './wave-time'

export type Box = [left: number, top: number, right: number, bottom: number]
/** A box by its middle. */
export const boxAt = (x: number, y: number, width: number, height: number): Box => [x - width / 2, y - height / 2, x + width / 2, y + height / 2]

/** What is lost where words are covered, a value nobody can be sure of, an edge, a line, and the inside of a box. */
export const WEIGHTS = { words: 10, doubt: 4, edge: 4, line: 3, box: 1 } as const
/** Half of the height of a signal. */
export const HALF = 10
/** Rows are looked at one by one, of which this is the height. */
const BAND = 40

export class Room {
  private rows = new Map<number, { box: Box; weight: number }[]>()

  hold(box: Box, weight: number): void {
    for (let row = Math.floor(box[1] / BAND); row <= Math.floor(box[3] / BAND); row++) {
      const list = this.rows.get(row)
      if (list) list.push({ box, weight })
      else this.rows.set(row, [{ box, weight }])
    }
  }
  /** How much is lost if something stands there: nothing at all is 0. */
  cost(box: Box): number {
    const seen = new Set<Box>()
    const [left, top, right, bottom] = box
    let sum = 0
    for (let row = Math.floor(top / BAND); row <= Math.floor(bottom / BAND); row++) for (const { box: b, weight } of this.rows.get(row) ?? []) {
      const [w, h] = [Math.min(right, b[2]) - Math.max(left, b[0]), Math.min(bottom, b[3]) - Math.max(top, b[1])]
      if (w <= 0 || h <= 0 || seen.has(b)) continue
      seen.add(b)
      // A line that is crossed counts even though it is thin, and words even if only a letter of them is gone.
      sum += weight * Math.max(w * h / ((right - left) * (bottom - top)), weight === WEIGHTS.words ? 0.3 : 0.05)
    }
    return sum
  }
  /** The best of some places, each with what speaks against it anyway. */
  best<T extends { box: Box; against: number }>(places: T[]): T & { cost: number } {
    let best: (T & { cost: number }) | null = null
    for (const p of places) {
      if (best && p.against >= best.against + best.cost) continue
      const cost = this.cost(p.box)
      if (!best || cost + p.against < best.cost + best.against) best = { ...p, cost }
    }
    return best!
  }
}

const LEVEL: Record<string, number> = { 0: HALF, 1: -HALF, z: 0, u: -HALF, d: HALF }
/** At which height a signal is, seen from its middle, or null if it is a box. */
export const heightOf = (state: string): number | null => (Object.hasOwn(LEVEL, state) ? LEVEL[state] : null)
export const stateAt = (changes: Change[], t: number): string => changes.findLast((c) => c.at <= t)?.state ?? changes[0]?.state ?? ''

/** Where the words of a box go, and how much room they have: in its middle, or beside a place at which the drawing is torn, where nobody could read them. */
export function wordsIn(a: number, b: number, wide: number, torn: number[]): { middle: number; room: number } {
  const middle = (a + b) / 2
  const cuts = torn.filter((x) => x > a && x < b)
  if (!cuts.some((x) => Math.abs(x - middle) < Math.min(wide, b - a) / 2 + TEAR)) return { middle, room: b - a }
  const sides = [a - TEAR, ...cuts, b + TEAR].map((x, i, all) => [x + TEAR, (all[i + 1] ?? x) - TEAR]).slice(0, -1)
  const [from, to] = sides.reduce((best, x) => (x[1] - x[0] > best[1] - best[0] ? x : best))
  return to - from > 12 ? { middle: (from + to) / 2, room: to - from } : { middle, room: b - a }
}
const TEAR = 9

/** Holds what the signals take, `rows` being the middle of each. `torn`: where some time has been left out. */
export function holdLanes(room: Room, lanes: { changes: Change[]; gaps?: number[] }[], rows: number[], X: (t: number) => number, end: number, torn: number[] = []): void {
  lanes.forEach(({ changes, gaps = [] }, i) => changes.forEach((c, k) => {
    const y = rows[i]
    const [a, b] = [X(c.at), X(changes[k + 1]?.at ?? end)]
    if (k) room.hold([X(c.min) - 3, y - HALF, X(c.max) + 3, y + HALF], c.max > c.min ? WEIGHTS.doubt : WEIGHTS.edge)
    if (!c.state || !(b > a)) return
    const height = heightOf(c.state)
    if (height !== null) { room.hold([a, y + height - 1, b, y + height + 1], WEIGHTS.line); return }
    room.hold([a, y - HALF, b, y + HALF], c.state === 'x' ? 2 * WEIGHTS.box : WEIGHTS.box)
    room.hold([a, y - HALF - 1, b, y - HALF + 1], WEIGHTS.line)
    room.hold([a, y + HALF - 1, b, y + HALF + 1], WEIGHTS.line)
    const words = wordsOf(c.text)
    if (!words) return
    const wide = widthOf(words)
    const at = wordsIn(a, b, wide, [...torn, ...gaps].map(X))
    room.hold(boxAt(at.middle, y, Math.min(at.room, wide), 12), WEIGHTS.words)
  }))
}
