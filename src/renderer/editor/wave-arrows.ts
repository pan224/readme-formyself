/**
 * The arrows of a timing diagram, their words and the letters of the moments between which they are, for both ways to draw one.
 * The way across is time, so a line that leads through other signals at a slant says something wrong about each of them:
 * where rows lie between two moments an arrow goes straight down at the first, behind the signals, and only then over.
 */
import { clipped, pairOf, round, type Step, type Tag, tiesOf, write } from './wave-parts'
import { boxAt, HALF, heightOf, Room, stateAt, WEIGHTS } from './wave-room'
import type { Change, Point } from './wave-time'

type Dot = [x: number, y: number]
type Curve = [Dot, Dot, Dot, Dot]
const SIZE = 12
/** So close to each other two moments are one, and up to here there is no room for a line across with a head. */
const [SAME, CLOSE] = [2.5, 14]

const between = (a: Dot, b: Dot, t: number): Dot => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const apart = (a: Dot, b: Dot) => Math.hypot(a[0] - b[0], a[1] - b[1])
const straight = (a: Dot, b: Dot): Curve => [a, between(a, b, 1 / 3), between(a, b, 2 / 3), b]
const reversed = ([a, b, c, d]: Curve): Curve => [d, c, b, a]
/** A curve as far as `t`. */
function until([a, b, c, d]: Curve, t: number): Curve {
  const [ab, bc, cd] = [between(a, b, t), between(b, c, t), between(c, d, t)]
  const [abc, bcd] = [between(ab, bc, t), between(bc, cd, t)]
  return [a, ab, abc, between(abc, bcd, t)]
}
/** Where a curve is so far away from a point near its end for the last time. */
function away(c: Curve, from: Dot, distance: number): number {
  const at = (t: number) => apart(until(c, t)[3], from)
  let t = 1
  while (t > 0 && at(t) < distance) t -= 0.02
  if (t <= 0) return 0
  let [near, far] = [Math.min(1, t + 0.02), t]
  for (let i = 0; i < 12; i++) { const middle = (near + far) / 2; if (at(middle) < distance) near = middle; else far = middle }
  return far
}
/**
 * The head at the end of a line, and the line cut off where the head takes over. It points where the last stretch leads, as
 * long as the head itself: a curve that turns only within it would come in from the side.
 */
function headOn(c: Curve): { head: string; line: Curve } {
  const size = Math.max(0.5, Math.min(1, apart(c[0], c[3]) / 12))
  const tip = c[3]
  const back = until(c, away(c, tip, 7 * size))[3]
  const long = apart(tip, back) || 1
  const [ux, uy] = [(tip[0] - back[0]) / long, (tip[1] - back[1]) / long]
  const at = (behind: number, side: number) => `${round(tip[0] - (ux * behind + uy * side) * size)} ${round(tip[1] - (uy * behind - ux * side) * size)}`
  // The line goes on for a little under the head, so that nothing shows between them.
  return { head: `M${at(0, 0)}L${at(8.5, 3.2)}L${at(7, 0)}L${at(8.5, -3.2)}Z`, line: until(c, away(c, tip, 6.2 * size)) }
}

/** What an arrow is made of, as it is written between the two letters. */
const SHAPES: Record<string, (a: Dot, b: Dot) => Curve[]> = {
  '-': (a, b) => [straight(a, b)],
  '+': (a, b) => [straight(a, b)],
  '~': ([x, y], [u, v]) => [[[x, y], [x + 0.7 * (u - x), y], [x + 0.3 * (u - x), v], [u, v]]],
  '-~': ([x, y], [u, v]) => [[[x, y], [x + 0.7 * (u - x), y], [u, v], [u, v]]],
  '~-': ([x, y], [u, v]) => [[[x, y], [x, y], [x + 0.3 * (u - x), v], [u, v]]],
  '-|': (a, b) => [straight(a, [b[0], a[1]]), straight([b[0], a[1]], b)],
  '|-': (a, b) => [straight(a, [a[0], b[1]]), straight([a[0], b[1]], b)],
  '-|-': (a, b) => { const x = (a[0] + b[0]) / 2; return [straight(a, [x, a[1]]), straight([x, a[1]], [x, b[1]]), straight([x, b[1]], b)] }
}
interface Kind { shape: string; onStart: boolean; onEnd: boolean; tee: boolean; curved: boolean; known: boolean }
function kindOf(mark: string): Kind {
  const sign = mark.slice(1, -1)
  const shape = sign.replace(/^<|>$/g, '')
  return { shape, onStart: sign.startsWith('<'), onEnd: sign.endsWith('>'), tee: sign === '+', curved: shape.includes('~'), known: Object.hasOwn(SHAPES, shape) }
}
/** `behind`: a line straight down at a moment, which lies behind the signals. */
interface Way { behind: Curve | null; parts: Curve[] }

/** Down at the first moment, where the line of a span is as well, and then over to the second. */
function upright(start: Dot, end: Dot): Way {
  const [right, down] = [Math.sign(end[0] - start[0]), Math.sign(end[1] - start[1])]
  const turn = Math.max(0, Math.min(8, Math.abs(end[0] - start[0]) - 10))
  const [before, corner, after]: Dot[] = [[start[0], end[1] - down * turn], [start[0], end[1]], [start[0] + right * turn, end[1]]]
  return { behind: straight(start, before), parts: [...(turn ? [[before, between(before, corner, 0.55), between(after, corner, 0.55), after] as Curve] : []), straight(after, end)] }
}
/** Straight down, of which only the end lies in front. */
function plumb(start: Dot, end: Dot, headless: boolean): Way {
  if (headless || apart(start, end) < 24) return { behind: null, parts: [straight(start, end)] }
  const near = between(end, start, 12 / apart(start, end))
  return { behind: straight(start, near), parts: [straight(near, end)] }
}
const pointsOf = (curves: Curve[], every = 4): Dot[] => curves.flatMap((c) => { const n = Math.max(2, Math.ceil(apart(c[0], c[3]) / every)); return Array.from({ length: n }, (_v, i) => until(c, (i + 0.5) / n)[3]) })

/** `land`: at which height the signal is at the first moment, where a line that comes straight down ends. */
function wayOf(kind: Kind, start: Dot, end: Dot, land: number, rowsBetween: number, room: Room): Way {
  const [dx, dy] = [Math.abs(end[0] - start[0]), Math.abs(end[1] - start[1])]
  const asked = (SHAPES[kind.shape] ?? SHAPES['-'])(start, end).filter((c) => apart(c[0], c[3]) > 0.5)
  if (!asked.length) return { behind: null, parts: [] }
  if (kind.tee) return { behind: null, parts: asked }
  if (dx < SAME && dy > 1) return plumb(start, [start[0], end[1]], !kind.onEnd)
  const leaning = kind.curved || kind.shape === '-' || !kind.known
  // The head of a line across would have no room, and at a slant it would point at no moment at all.
  if (leaning && kind.onEnd && !kind.onStart && dx < CLOSE && dy > 2 * dx) return plumb(start, [start[0], land], false)
  if (kind.curved) {
    if (dx >= 5 && dx < 60 && dy > 2 * dx) return upright(start, end)
    const [a, b, c, e] = asked[0]
    // Closer still there is no room to turn at all.
    const steep = Math.max(0, Math.min(0.85, (dy / Math.max(1, dx) - 1.2) / 3))
    const direct = straight(a, e)
    const curve: Way = { behind: null, parts: [[a, between(b, direct[1], steep), between(c, direct[2], steep), e]] }
    if (!rowsBetween || dx > 1.5 * dy) return curve
    const other = upright(start, end)
    const lost = (w: Way) => pointsOf(w.parts).reduce((sum, [x, y]) => sum + room.cost(boxAt(x, y, 2, 2)), 0)
    return lost(other) < lost(curve) ? other : curve
  }
  const parts = asked
  if (parts.length === 3 && kind.onEnd && !kind.onStart && apart(parts[2][0], end) < 14) {
    // Down between the two, and then across: the last part has to be longer than the head.
    const x = end[0] - 14 * Math.sign(end[0] - parts[2][0][0])
    const [a, down, up]: Dot[] = [start, [x, start[1]], [x, end[1]]]
    parts.splice(0, 3, straight(a, down), straight(down, up), straight(up, end))
  }
  // A last stretch that has no room for a head is left out, and the one before leads to the end.
  const short = (c: Curve) => parts.length > 1 && apart(c[0], c[3]) < 4
  if (kind.onEnd && short(parts.at(-1)!)) parts.splice(-2, 2, straight(parts.at(-2)![0], end))
  if (kind.onStart && short(parts[0])) parts.splice(0, 2, straight(parts[0][0], parts[1][3]))
  return { behind: null, parts }
}

/** With heads that are drawn, because those of SVG are found by an id, and there may be several diagrams in a document. */
function paint({ behind, parts: all }: Way, { onStart, onEnd, tee, curved, known }: Kind, tie: string): { back: Tag[]; front: Tag[] } {
  const parts = [...all]
  const heads: string[] = []
  if (tee) {
    for (const c of [parts.at(-1)!, reversed(parts[0])]) {
      const [[px, py], [ex, ey]] = [c[0], c[3]]
      const long = apart(c[0], c[3])
      const [ux, uy] = [4 * (ex - px) / long, 4 * (ey - py) / long]
      heads.push(`M${round(ex - uy)} ${round(ey + ux)}L${round(ex + uy)} ${round(ey - ux)}`)
    }
  }
  if (onEnd) { const { head, line } = headOn(parts.at(-1)!); heads.push(head); parts.splice(-1, 1, line) }
  if (onStart) {
    const { head, line } = headOn(reversed(behind ?? parts[0]))
    heads.push(head)
    if (behind) behind = reversed(line)
    else parts.splice(0, 1, reversed(line))
  }
  const drawn: Step[] = [['M', ...parts[0][0]], ...parts.map((c): Step => (curved ? ['C', ...c[1], ...c[2], ...c[3]] : ['L', ...c[3]]))]
  const own = { class: (known ? 'w-arrow' : 'w-arrow w-wrong') + tie }
  return {
    back: behind ? [['g', { ...own }, ['path', { class: 'w-line', d: write([['M', ...behind[0]], ['L', ...behind[3]]]) }]]] : [],
    front: [['g', own, ['path', { class: 'w-line', d: write(drawn) }], ...(heads.length ? [['path', { class: tee ? 'w-line' : 'w-head', d: heads.join('') }]] : [])]]
  }
}

export interface Mark { mark: string; words: string; from: Point; to: Point }
/** The part of a drawing with the signals in it. `rows`: the middle of each. */
export interface Ground { lanes: { changes: Change[] }[]; rows: number[]; X(t: number, lane: number | null): number; left: number; right: number; /** Words above or below it would be cut off. */ top: number; bottom: number; room: Room }

/** `edge` of WaveJSON: from one letter to another, and what is said about it. */
export function marksOf(edge: unknown[] | undefined, nodes: Map<string, Point>): Mark[] {
  return (edge ?? []).flatMap((e) => {
    const [, mark, words] = /^\s*(\S+)\s*(.*)$/s.exec(typeof e === 'string' ? e : '') ?? []
    const [from, to] = [nodes.get(mark?.at(0) ?? ''), nodes.get(mark?.at(-1) ?? '')]
    return mark?.length > 2 && from && to ? [{ mark, words, from, to }] : []
  })
}
const nameOf = ({ x, lane }: Point) => `${Math.round(x * 1e4)}/${lane}`
/** By it an arrow and a span between the same moments know that they speak of the same, and have the same colour. */
export const pairFor = ({ from, to }: { from: Point; to: Point }) => pairOf(nameOf(from), nameOf(to))

/**
 * `said`: words as elements, with their width. What lies behind the signals comes first, then what is on them. `letters`: the
 * moments whose letter is shown.
 */
export function drawArrows(marks: Mark[], letters: [string, Point][], ground: Ground, said: (words: string) => { content: unknown[]; width: number }, tie = tiesOf(marks.map(pairFor))): { back: Tag[]; front: Tag[] } {
  const { lanes, rows, X, left, right, room } = ground
  const spot = (p: Point): Dot => [X(p.x, p.lane), rows[p.lane!]]
  const [back, front]: Tag[][] = [[], []]
  const [top, bottom] = [Math.min(...rows) - 15, Math.max(...rows) + 15]
  const cut = (y: number) => (y - 7 < ground.top || y + 7 > ground.bottom ? 5 : 0)
  const put = (x: number, y: number, words: { content: unknown[] }, more: string, cost: number) => front.push(['g', { class: 'w-label' + (cost < 0.5 ? ' w-free' : '') + more }, ['text', { x: round(x), y: round(y + 4), 'xml:space': 'preserve', 'text-anchor': 'middle', 'font-size': `${SIZE}px` }, ...words.content]])

  const ways = marks.map(({ mark, from, to }) => {
    const [start, end] = [spot(from), spot(to)]
    const kind = kindOf(mark)
    // From above it ends at the upper line of what is there, from below at the lower one.
    const down = Math.sign(end[1] - start[1])
    const land = rows[to.lane!] + (heightOf(stateAt(lanes[to.lane!].changes, from.x)) ?? -down * HALF)
    const way = wayOf(kind, start, end, land, Math.abs(from.lane! - to.lane!) - 1, room)
    return { way, kind, ends: [start, end] }
  })
  ways.forEach(({ way, kind, ends }, i) => {
    if (!way.parts.length) return
    const made = paint(way, kind, tie(pairFor(marks[i])))
    // What leads out ends at the edge, where a tip needs some room.
    const out = ends.some(([x]) => x < left - 0.01 || x > right + 0.01)
    const held = (list: Tag[]) => (out && list.length ? [clipped(left, top, right - left + (ends.some(([x]) => Math.abs(x - right) < 1) ? 8 : 0), bottom - top, list)] : list)
    back.push(...held(made.back))
    front.push(...held(made.front))
    for (const [x, y] of pointsOf([...(way.behind ? [way.behind] : []), ...way.parts])) room.hold(boxAt(x, y, 3, 4), WEIGHTS.line)
  })
  for (const [name, p] of letters) {
    const [x, y] = spot(p)
    const words = said(name)
    const by = words.width / 2 + 4
    // Beside the edge where the signal leaves room, or else in the gap above or below it.
    const best = room.best([[by, 0, 0], [-by, 0, 0.05], [by, -HALF - 5.5, 0.1], [-by, -HALF - 5.5, 0.15], [by, HALF + 5.5, 0.2], [-by, HALF + 5.5, 0.25], [by + 5, 0, 0.3], [-by - 5, 0, 0.35], [0, 0, 1]].map(([dx, dy, against]) => ({ x: x + dx, y: y + dy, box: boxAt(x + dx, y + dy, words.width, 9), against: against + (x + dx - by < left - 6 ? 3 : 0) + cut(y + dy) })))
    room.hold(best.box, WEIGHTS.words)
    put(best.x, best.y, words, '', best.cost)
  }
  ways.forEach(({ way }, i) => {
    if (!marks[i].words || !way.parts.length) return
    const seen = pointsOf([...(way.behind ? [way.behind] : []), ...way.parts], 6).filter(([x]) => x >= left - 0.01 && x <= right + 0.01)
    if (!seen.length) return
    const words = said(marks[i].words)
    const by = words.width / 2 + 6
    const best = room.best(seen.flatMap(([x, y], k) => {
      const off = 0.8 * Math.abs((k + 0.5) / seen.length - 0.5)
      return ([[by, 0, 0], [-by, 0, 0.05], [0, -10, 0.1], [0, 11, 0.15], [0, 0, 0.3]] as const).map(([dx, dy, against]) => ({ x: x + dx, y: y + dy, box: boxAt(x + dx, y + dy, words.width + 2, 13), against: off + against + (x + dx + words.width / 2 > right + 4 || x + dx - words.width / 2 < left - 4 ? 1.5 : 0) + cut(y + dy) }))
    }))
    room.hold(best.box, WEIGHTS.words)
    put(best.x, best.y, words, tie(pairFor(marks[i])), best.cost)
  })
  return { back, front }
}
