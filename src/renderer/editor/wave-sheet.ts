/** Draws a timing diagram in real time (`wave-time.ts` says what is where), as in a data sheet: every edge at its moment, spans with their limits, and a table of them. */
import tspan from 'tspan'
import { tr } from '../../shared/i18n'
import { clean } from '../../shared/time'
import { drawArrows, type Mark, marksOf, pairFor } from './wave-arrows'
import { countOf, type Plan } from './wave-read'
import { aside, type Attrs, type Brick, type Drawing, dress, fitted, isCount, isCut, plain, railOf, round, scaleOf, type Tag, tiesOf, isTag, tone, widthOf, write } from './wave-parts'
import { boxAt, holdLanes, Room, WEIGHTS, wordsIn } from './wave-room'
import { lanesOf, type Wave } from './wave-source'
import { type Band, type Change, isShown, type Point, realOf, type Span, type TimedLane, type Timeline, timeline, wordsOf } from './wave-time'

/** A row, and where high, the middle and low are in it. Spans have rows of their own below the signal. */
const [ROW, HIGH, MIDDLE, LOW, SPAN] = [30, 5, 15, 25, 21]
/** Half of a slanted edge. */
const SLOPE = 3
const SMALL = 12
const levels: Record<string, number> = { 0: LOW, 1: HIGH, z: MIDDLE, u: HIGH, d: LOW }
/** A bus has two lines, a level one. */
const isLevel = (state: string) => Object.hasOwn(levels, state)
type Spot = [x: number, y: number]
const line = (...p: Spot[]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${round(x)} ${round(y)}`).join('')

/** Slanted lines inside a shape without dents. */
function hatch(shape: Spot[]): string {
  const sums = shape.map(([x, y]) => x + y)
  let d = ''
  for (let c = Math.ceil(Math.min(...sums) / 5) * 5; c < Math.max(...sums); c += 5) {
    const cuts: Spot[] = []
    shape.forEach((p, i) => {
      const q = shape[(i + 1) % shape.length]
      const [a, b] = [p[0] + p[1] - c, q[0] + q[1] - c]
      if (a * b < 0 || (a === 0 && b !== 0)) cuts.push([p[0] + (q[0] - p[0]) * a / (a - b), p[1] + (q[1] - p[1]) * a / (a - b)])
    })
    if (cuts.length > 1) d += line(cuts[0], cuts.at(-1)!)
  }
  return d
}

/** The waves of one signal, from its changes. */
function laneOf({ changes, gaps }: TimedLane, end: number, X: (t: number) => number, y: number, gap: Brick[], torn: number[]): Tag[] {
  const paths: Record<string, string> = { doubt: '', hatch: '', dash: '', line: '', ink: '' }
  const fills = new Map<string, string>()
  const words: Tag[] = []
  // From here to there it is in one state; between two of them there is an edge, or some time in which it may come.
  const parts: { state: string; from: number; to: number; text?: unknown; begin?: Change }[] = [{ state: changes[0].state, from: X(changes[0].at), to: X(end), text: changes[0].text }]
  changes.slice(1).forEach((c, i) => {
    const before = parts.at(-1)!
    const [earliest, latest] = [Math.max(c.min, changes[i].at), Math.min(c.max, changes[i + 2]?.at ?? end)].map(X)
    const doubt = latest - earliest > 1
    before.to = doubt ? earliest : X(c.at)
    const next = { state: c.state, from: doubt ? latest : X(c.at), to: X(end), text: c.text, begin: c }
    if (!doubt || (isLevel(c.state) && isLevel(before.state) && c.state !== 'z' && before.state !== 'z')) parts.push(next)
    else if (before.state === 'x') { before.to = latest; parts.push(next) } else if (c.state === 'x') parts.push({ ...next, from: earliest })
    else parts.push({ state: 'x', from: earliest, to: latest, begin: { ...c, sharp: false, arrow: false } }, { ...next, begin: { ...c, sharp: false, arrow: false } })
  })
  const slope = (i: number) => (i < 1 || i >= parts.length || parts[i].begin?.sharp && isLevel(parts[i].state) && isLevel(parts[i - 1].state) ? 0 : Math.max(0, Math.min(SLOPE, (parts[i].to - parts[i].from) * 0.45, (parts[i - 1].to - parts[i - 1].from) * 0.45)))
  parts.forEach((p, i) => {
    const [a, b, s, e] = [p.from, p.to, slope(i), slope(i + 1)]
    const [before, after] = [parts[i - 1], parts[i + 1]]
    const [high, low, middle] = [y + HIGH, y + LOW, y + MIDDLE]
    if (before) {
      const [from, to] = [before.state, p.state].map((x) => (isLevel(x) ? [y + levels[x]] : [high, low]))
      if (before.to < a - 0.5) {
        // Somewhere in here it changes.
        const [t, [y1], [y2]] = [before.to, from, to]
        paths.doubt += line([t - s, y1], [t + s, y2], [a + s, y2], [a - s, y1]) + 'Z'
        paths.line += line([t - s, y1], [t + s, y2], [a + s, y2]) + line([t - s, y1], [a - s, y1], [a + s, y2])
        if (p.begin?.typical) { const at = X(p.begin.at); paths.dash += line([at - s, y1], [at + s, y2]) }
      } else if (from.length === 2 && to.length === 2) paths.line += line([a - s, high], [a + s, low]) + line([a - s, low], [a + s, high])
      else for (const y1 of from) for (const y2 of to) paths.line += line([a - s, y1], [a + s, y2])
      if (p.begin?.arrow) { const down = p.state === '0' ? 1 : -1; paths.ink += line([a, middle + 3.5 * down], [a - 3, middle - 3.5 * down], [a + 3, middle - 3.5 * down]) + 'Z' }
    }
    if (!p.state) return
    if (isLevel(p.state)) { paths[/[ud]/.test(p.state) ? 'dash' : 'line'] += line([a + s, y + levels[p.state]], [Math.max(a + s, b - e), y + levels[p.state]]); return }
    paths.line += line([a + s, high], [b - e, high]) + line([a + s, low], [b - e, low])
    // At an edge from or to a level the shape reaches over to it, at one between two boxes it ends in the crossing.
    const tip = (other: typeof before, x: number, out: number): Spot[] => (!other ? [] : [isLevel(other.state) ? [x + out, y + levels[other.state]] : [x, middle]])
    const shape: Spot[] = [...tip(before, a, -s), [a + s, high], [b - e, high], ...tip(after, b, e), [b - e, low], [a + s, low]]
    if (p.state === 'x') paths.hatch += hatch(shape)
    else { const fill = tone(p.state === '=' ? 'paper' : 'box' + p.state); fills.set(fill, (fills.get(fill) ?? '') + line(...shape) + 'Z') }
    if (p.text === undefined) return
    const at = wordsIn(a, b, widthOf(wordsOf(p.text)), [...torn, ...gaps].map(X))
    if (p.begin && isCut(p.text, at.room - 6)) (p.begin as Change).cut = true
    if (at.room > 6) words.push(fitted(['text', { x: round(at.middle), y: middle + 5, 'text-anchor': 'middle', 'xml:space': 'preserve' }, ...said(p.text)], at.room - 6))
  })
  return [
    ...[...fills].map(([fill, d]): Tag => ['path', { style: `fill:${fill}`, d }]),
    ...Object.entries(paths).filter(([, d]) => d).map(([kind, d]): Tag => ['path', { class: 'w-' + kind, d }]),
    ...words,
    ...gaps.filter((t) => t < end && t > changes[0].at).flatMap((t) => gap.map(({ kind, fill, path }): Tag => ['path', { ...(kind === 'fill' ? { style: `fill:${fill}` } : { class: 'w-line' }), d: write(path, X(t), y) }]))
  ]
}

let kept: Drawing
/** Words as an author can write them, with `<sub>` and the like, and nothing in them that leads anywhere. */
const said = (x: unknown): unknown[] => tspan.parse(x ?? '').flatMap((t) => { const made = isTag(t) ? dress(t, kept) : null; return made ? [made] : [] })
/** tSU as it stands in every data sheet. */
const symbol = (name: string) => { const m = /^t_?([A-Z0-9][\w()/,-]*)$/.exec(name); return m ? `t<sub>${m[1]}</sub>` : name }
/** The same, with subscripts that do not hang down into the next line. */
const escaped = (x: string) => tspan.parse(x).map((t) => (isTag(t) && (t[1] as Attrs)['baseline-shift'] === 'sub' ? ['tspan', { style: 'baseline-shift:-16%;font-size:.78em' }, ...t.slice(2)] : t))
const text = (x: number, y: number, words: unknown[], more: Attrs = {}): Tag => ['text', { x: round(x), y: round(y), 'xml:space': 'preserve', ...more }, ...words]
/** Of words with subscripts, which are smaller. */
const long = (words: string, size: number, weight?: number) => words.split(/(<sub>.*?<\/sub>)/).reduce((sum, x) => sum + widthOf(x, x.startsWith('<sub>') ? size * 0.78 : size, weight), 0)

/** What a row holds: from where to where, and how much room it wants beside it. */
type Held = [from: number, to: number, room: number]
const fits = (row: Held[] | undefined, own: Held[]) => !row?.some(([c, d, r]) => own.some(([a, b, q]) => a < d + Math.min(r, q) && c < b + Math.min(r, q)))
/** The first row in which there is still room. */
const rowFor = (rows: Held[][], own: Held[]) => { const i = rows.findIndex((r) => fits(r, own)); return i < 0 ? rows.length : i }
const hold = (rows: Held[][], own: Held[], i = rowFor(rows, own)) => { (rows[i] ??= []).push(...own); return i }

const decimals = (v: number): number => String(clean(v, 12)).split('.')[1]?.length ?? 0
/** The time at some places: as it is if a cell is a round length of time, otherwise to a thousandth of a cell. `step`: how far they are from each other if that is less than a cell. */
function momentsOf({ cycle, breaks }: Timeline, places: number[], step = 1): string[] {
  const real = places.map((t) => realOf(breaks, t) * cycle)
  const digits = Math.max(0, ...[cycle, ...real.slice(0, 1), ...breaks.map((b) => b.skip * cycle)].map(decimals))
  const kept = Math.max(step < 1 ? decimals(step * cycle) : 0, digits <= 4 ? digits : Math.min(digits, Math.max(0, 3 - Math.floor(Math.log10(cycle)))))
  return real.map((v) => String(Number(v.toFixed(kept))))
}

/** Half of the room between the two lines where time has been left out. */
const TORN = 4.5
/** Of the lines that lead from the whole to its enlarged part. */
const LEAD = 26

/** One view of the signals: all of them, or a part once more, enlarged. */
interface View { t: Timeline; cell: number; /** Where it begins. */ x: number; spans: Span[]; marks: Mark[]; bands: Band[]; /** Which signals are in it. */ shown: number[]; /** What of it is enlarged below. */ frame: [number, number] | null }
interface Placed { plan: Plan; top: number; bottom: number; frame: [number, number] | null }

export function drawSheet(w: Wave, parts: Map<string, Brick[]>): { svg: Tag; plan: Plan } {
  const t = timeline(w)
  const near = t.zoom && timeline(w, t.zoom)
  const config = w.config ?? {}
  kept = { parts, step: 0, label: 0 }
  const letters = [...t.nodes].filter(([c]) => c === c.toLowerCase())
  const marks = marksOf(w.edge, t.nodes)
  const narrow = { narrow: 0.5, narrower: 0.25, narrowerer: 0.125 }[String(config.skin)] ?? 1
  // What is measured inside the enlarged part is measured there.
  const isNear = (x: { from: Point; to: Point }) => !!near && [x.from.x, x.to.x].every((at) => at >= near.from - 1e-9 && at <= near.to + 1e-9)
  const [spans, arrows, bands] = [t.spans.filter((s) => isShown(s, t)), marks.filter((m) => isShown(m, t)), t.bands].map((list) => [list.filter((x) => !isNear({ from: x.from, to: x.to ?? x.from })), list.filter((x) => isNear({ from: x.from, to: x.to ?? x.from }))]) as [[Span[], Span[]], [Mark[], Mark[]], [Band[], Band[]]]
  const listed = [...spans[0], ...spans[1]]
  // An arrow and a span from and to the same edges speak of the same, and have the same colour.
  const tie = tiesOf([...listed, ...arrows[0], ...arrows[1]].map(pairFor))

  /** Unless somebody says how wide, a few cells take the room there is, many of them share it, and what is short gets enough to be seen. */
  const cellFor = (t: Timeline, own: Span[]) => {
    const cells = t.to - t.from
    const least = Math.max(16, Math.min(40, 760 / cells))
    const needed = Math.max(least, Math.min(110, 400 / cells), ...t.lanes.map(({ changes }) => {
      const lengths = changes.slice(1, -1).map((c, i) => [changes[i + 2].at - c.at, c.text === undefined ? 9 : 30])
      return Math.max(0, ...lengths.map(([long, room]) => (long > 0 ? room / long : 0)))
    }), Math.min(620 / cells, 44 / Math.min(...own.map((s) => Math.abs(s.to.x - s.from.x)).filter((x) => x > 0.02))))
    return Math.max(least, Math.min(needed, 1400 / cells))
  }
  const cell = narrow * (Number(config.hscale) > 0 ? 40 * Math.min(100, Number(config.hscale)) : cellFor(t, spans[0]))
  const width = (t.to - t.from) * cell
  let [left, right] = [-4, width + 4]
  const see = (a: number, b: number) => { left = Math.min(left, a); right = Math.max(right, b) }

  let y = 0
  const back: Tag[] = []
  const out: Tag[] = []
  const front: Tag[] = []
  const caption = (words: unknown, up: boolean) => {
    if (!words) return
    const half = widthOf(plain(['tspan', ...said(words)]), up ? 14 : 13, up ? 600 : 400) / 2 + 4
    see(width / 2 - half, width / 2 + half)
    out.push(text(width / 2, y + 17, said(words), { 'text-anchor': 'middle', class: up ? 'w-title' : 'w-foot' }))
    y += up ? 28 : 24
  }

  const panel = ({ t, cell, x: start, spans: own, marks, bands, shown, frame }: View, sides: { side: Wave['head']; up: boolean }[]): Placed => {
    const X = (at: number) => start + (at - t.from) * cell
    const end = X(t.to)
    const torn = t.breaks.filter((b) => b.at > t.from && b.at < t.to)
    const isTorn = (a: number, b: number) => torn.some((x) => X(x.at) + TORN + 2 > a && X(x.at) - TORN - 2 < b)
    // The first line between two cells, which the part that is shown need not begin with.
    const first = Math.ceil(t.from - 1e-9)
    const lines = Array.from({ length: Math.max(0, Math.floor(t.to - first + 1e-9) + 1) }, (_v, i) => first + i)
    let grid = lines
    const scale = (side: Wave['head'], up: boolean) => {
      if (!side) return
      const all: Tag[] = []
      const put = (at: number, words: string) => {
        const half = widthOf(words) / 2
        if (!words || at < t.from - 1e-9 || at > t.to + 1e-9 || isTorn(X(at) - half, X(at) + half)) return
        all.push(text(X(at), y + 12, escaped(words), { 'text-anchor': 'middle' }))
        see(X(at) - half, X(at) + half)
      }
      const every = Math.max(1, Math.round(Number(side.every) || 1))
      if (side.time && t.cycle) {
        // Of less than two cells the time in between is what one wants to know.
        const wide = (list: string[]) => widthOf('0'.repeat(Math.max(1, ...list.map((l) => l.length)))) + 14
        let fine = 1
        if (lines.length < 3 && frame === null && t.to - t.from < 3) {
          const least = wide(momentsOf(t, [t.from, t.to]).map((l) => l.slice(0, 7))) * 1.4 / cell * t.cycle
          const ten = 10 ** Math.floor(Math.log10(least))
          const step = [1, 2, 5, 10].map((n) => n * ten).find((s) => s >= least)! / t.cycle
          fine = step
          grid = Array.from({ length: Math.floor(t.to / step + 1e-9) - Math.ceil(t.from / step - 1e-9) + 1 }, (_v, i) => (Math.ceil(t.from / step - 1e-9) + i) * step)
        }
        const labels = momentsOf(t, grid, fine)
        const step = grid === lines ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((n) => n * cell >= wide(labels)) ?? 1000 : 1
        labels.forEach((l, i) => { if (i % step === 0) put(grid[i], l + (i + step > labels.length - 1 ? ' ' + t.unit : '')) })
      } else {
        // Numbers go on after what has been left out, words do not.
        const label = (value: unknown, at: number) => scaleOf(value, 1, isCount(value) ? Math.round(realOf(t.breaks, at) * 1e6) / 1e6 : at, every)[0] ?? ''
        for (const at of lines) put(at, label(side.tick, at))
        for (let at = Math.floor(t.from); at < t.to; at++) put(at + 0.5, label(side.tock, at))
      }
      if (!all.length) return
      out.push(['g', { class: 'muted' }, ...all])
      y += up ? 18 : 20
    }
    const begin = y
    for (const { side, up } of sides) if (up) scale(side, true)

    // What is marked has its words above the signals, and so has the time that is left out if no scale tells it.
    const above: Held[][] = []
    const over = (words: string, a: number, z: number) => {
      const half = widthOf(words, SMALL) / 2
      if (words) see((a + z) / 2 - half, (a + z) / 2 + half)
      return words ? hold(above, [[(a + z) / 2 - half, (a + z) / 2 + half, 8]]) : 0
    }
    const told = sides.some(({ side }) => side && (side.time && t.cycle || isCount(side.tick) && torn.every((b) => Number.isInteger(b.skip))))
    const gone = torn.map((b) => ({ ...b, row: told ? 0 : over(b.text, X(b.at), X(b.at)) }))
    const marked = bands.map((b) => {
      const [a, z] = [X(Math.min(b.from.x, b.to?.x ?? b.from.x)), X(Math.max(b.from.x, b.to?.x ?? b.from.x))]
      return { ...b, a, z, row: over(b.text, a, z) }
    })
    const labels = y
    y += above.length * 17
    const top = y

    // Where each signal stands, with the rows for spans that end at it.
    const place = new Map(shown.map((lane, i) => [lane, i]))
    const below = shown.map((): Held[][] => [])
    const measured = own.map((s) => {
      const last = Math.max(place.get(s.from.lane ?? -1) ?? -1, place.get(s.to.lane ?? -1) ?? -1)
      const lane = last < 0 ? shown.length - 1 : last
      const ends = [X(s.from.x), X(s.to.x)].sort((p, q) => p - q)
      const [a, b] = [Math.max(start, ends[0]), Math.min(end, ends[1])]
      // Where it goes on out of the part that is shown it has no tip.
      const open = [a - ends[0] > 0.01, ends[1] - b > 0.01]
      const words = label(s, config.table !== false)
      const wide = long(words, SMALL)
      const inside = b - a >= wide + 30
      const tight = b - a < 17
      const past = tight ? 17 : 5
      // In the middle, unless time has been left out there.
      const middles = [0.5, ...[0.1, 0.2, 0.3, 0.4].flatMap((d) => [0.5 - d, 0.5 + d])].map((share) => a + (b - a) * share).filter((m) => m - wide / 2 > a + 12 && m + wide / 2 < b - 12)
      const middle = middles.find((m) => !isTorn(m - wide / 2, m + wide / 2)) ?? (a + b) / 2
      // Two that meet at an edge may share a row. The words go to the side on which they need no row more.
      const ways = (inside ? [middle] : [b + past + wide / 2, a - past - wide / 2]).map((middle) => {
        const held: Held[] = [[a, b, -0.5], [middle - wide / 2, middle + wide / 2, inside ? -0.5 : 5], ...(tight ? [[a - 14, a, 3], [b, b + 14, 3]] as Held[] : [])]
        // Setup and hold meet at the clock, and each is named on its own side.
        const other = middle > b && own.some((o) => o !== s && Math.abs(X(Math.min(o.from.x, o.to.x)) - b) < 1)
        return { middle, held, other, row: rowFor(below[lane], held), out: middle + wide / 2 > end + 4 || middle - wide / 2 < start || !inside && isTorn(middle - wide / 2, middle + wide / 2) }
      })
      const way = ways.toSorted((p, q) => p.row - q.row || Number(p.out) - Number(q.out) || Number(p.other) - Number(q.other))[0]
      hold(below[lane], way.held, way.row)
      for (const [p, q] of way.held) see(p, q)
      return { s, a, b, open, words, middle: way.middle, tight, lane, row: way.row }
    })
    const rows = shown.map((_l, i) => { const at = y; y += ROW + (below[i].length ? below[i].length * SPAN + 4 : 0); return at })
    const bottom = y
    const rowOf = (lane: number) => rows[place.get(lane)!]
    if (config.marks !== false) back.push(['path', { class: 'w-grid', d: grid.map((at) => line([X(at), top], [X(at), bottom])).join('') }])
    for (const m of marked) {
      if (m.to) back.unshift(['rect', { class: 'w-band', x: round(m.a), y: top, width: round(Math.max(1, m.z - m.a)), height: bottom - top, ...(m.colour && { style: `fill:${tone('box' + m.colour)}` }) }])
      else back.push(['path', { class: 'w-moment', d: line([m.a, top - 2], [m.a, bottom]) }])
      if (m.text) front.push(text((m.a + m.z) / 2, labels + m.row * 17 + 12, escaped(m.text), { 'text-anchor': 'middle', class: 'w-note' }))
    }
    if (frame) back.unshift(['rect', { class: 'w-frame', x: round(X(frame[0])), y: top - 3, width: round(Math.max(2, X(frame[1]) - X(frame[0]))), height: bottom - top + 6 }])

    const gap = torn.length ? [] : parts.get('gap') ?? []
    shown.forEach((lane, i) => {
      const l = t.lanes[lane]
      if (l.changes[0].state) out.push(['g', {}, ...laneOf(l, t.to, X, rows[i], gap, torn.map((b) => b.at))])
      for (const r of l.rails) out.push(railOf(r.colour, r.above, X(r.from), X(r.to), rows[i] + MIDDLE))
    })

    // From an edge down to the span that is measured from it.
    const room = new Room()
    const lanes = shown.map((lane) => t.lanes[lane])
    holdLanes(room, lanes, rows.map((r) => r + MIDDLE), X, t.to, torn.map((b) => b.at))
    const foot = ({ x, lane }: Point, to: number) => {
      if (x < t.from - 1e-9 || x > t.to + 1e-9) return ''
      const upright = lane !== null && t.lanes[lane].changes.some((c) => Math.abs(c.at - x) < 1e-9 && c.sharp)
      const from = lane === null || !place.has(lane) ? to - 12 : rowOf(lane) + (upright ? LOW : MIDDLE)
      room.hold([X(x) - 1, from, X(x) + 1, to + 5], WEIGHTS.line)
      return line([X(x), from], [X(x), to + 5])
    }
    const tip = (x: number, at: number, way: 1 | -1) => line([x, at], [x - 7 * way, at - 3], [x - 7 * way, at + 3]) + 'Z'
    const levelOf = ({ lane, row }: { lane: number; row: number }) => rows[lane] + ROW + row * SPAN + SPAN / 2 + 1
    // Behind the signals, so that they cross no words. Where two spans have one in common, the shorter part is on top, in its own colour.
    for (const x of measured.toSorted((p, q) => levelOf(q) - levelOf(p))) {
      const { s } = x
      const at = levelOf(x)
      back.push(['g', { class: ((s.wrong ? 'w-wrong' : '') + tie(pairFor(s))).trim() }, ['path', { class: 'w-foot-line', d: foot(s.from, at) + foot(s.to, at) }]])
    }
    for (const { s, a, b, open: [before, after], words, middle, tight, lane, row } of measured) {
      const at = levelOf({ lane, row })
      const [l, r] = [before ? 0 : 5, after ? 0 : 5]
      out.push(['g', { class: (s.wrong ? 'w-arrow w-wrong' : 'w-arrow') + tie(pairFor(s)) }, ...(s.wrong ? [['title', {}, ...escaped(s.wrong).map(plain)]] : []),
        ['path', { class: 'w-line', d: tight ? (before ? line([a, at], [b, at]) : line([a - 14, at], [a - 5, at])) + (after ? line([a, at], [b, at]) : line([b + 5, at], [b + 14, at])) : line([a + l, at], [b - r, at]) }],
        ['path', { class: 'w-head', d: (before ? '' : tip(a, at, tight ? 1 : -1)) + (after ? '' : tip(b, at, tight ? -1 : 1)) }]])
      // No halo of its own for each letter here: that of the subscript would cover the letter before.
      const wide = long(words, SMALL)
      front.push(['g', { class: s.wrong ? 'w-bad' : 'w-said' + tie(pairFor(s)) }, ['rect', { class: 'w-blank', x: round(middle - wide / 2 - 3), y: round(at - 7), width: round(wide + 6), height: 14 }], text(middle, at + 4, escaped(words), { 'text-anchor': 'middle', 'font-size': `${SMALL}px` })])
      room.hold(boxAt(middle, at, wide + 6, 14), WEIGHTS.words)
      room.hold([a - (tight ? 14 : 0), at - 3, b + (tight ? 14 : 0), at + 3], WEIGHTS.line)
    }

    const isIn = (p: Point) => place.has(p.lane!)
    const moved = (p: Point): Point => ({ x: p.x, lane: place.get(p.lane!)! })
    const drawn = marks.filter((m) => isIn(m.from) && isIn(m.to))
    // Its letter is where the arrows are that name it. One that is in none stands in the first view.
    const used = new Set(drawn.flatMap((m) => [m.mark.at(0)!, m.mark.at(-1)!]))
    const elsewhere = new Set((near ? arrows.flat() : []).flatMap((m) => [m.mark.at(0)!, m.mark.at(-1)!]))
    const named = w.edge?.length ? letters.filter(([name, p]) => p.x >= t.from && p.x <= t.to && isIn(p) && (used.has(name) || frame === null && near === null || !elsewhere.has(name) && frame !== null)) : []
    const places = new Map(drawn.map((m) => [m, { ...m, from: moved(m.from), to: moved(m.to) }]))
    const own_ = drawArrows([...places.values()], named.map(([name, p]) => [name, moved(p)]), { lanes, rows: rows.map((r) => r + MIDDLE), X, left: start, right: end, top: begin ? top - 12 : top, bottom: bottom + 8, room },
      (words) => { const content = said(words); return { content, width: widthOf(plain(['tspan', ...content]), SMALL) } }, (() => { const colour = new Map([...places].map(([m, p]) => [pairFor(p), tie(pairFor(m))])); return (key: string) => colour.get(key) ?? '' })())
    back.push(...own_.back)

    // Names, and what holds a group of them together.
    lanes.forEach((l, i) => { if (l.lane.name !== undefined) out.push(text(start - 10, rows[i] + MIDDLE + 5, said(l.lane.name), { 'text-anchor': 'end' })) })
    const wide = Math.max(0, ...lanes.map((l) => widthOf(l.name === '' ? '' : plain(['tspan', ...said(l.lane.name)]))))
    see(start - wide - 12, start)
    const groups = groupsOf(w.signal!).map((g) => ({ ...g, own: shown.flatMap((lane, i) => (lane >= g.first && lane <= g.last ? [i] : [])) })).filter((g) => g.own.length)
    const deepest = Math.max(0, ...groups.map((g) => g.level))
    for (const g of groups) {
      const x = start - wide - 18 - (deepest - g.level) * 25
      const [a, b] = [rows[g.own[0]] + 4, (rows[g.own.at(-1)! + 1] ?? bottom) - 4]
      out.push(['path', { class: 'w-group', d: `M${round(x)} ${a}c-3 0-5 2-5 5V${b - 5}c0 3 2 5 5 5` }])
      if (g.name !== undefined) out.push(aside(text(0, 0, said(g.name), { 'text-anchor': 'middle' }), x - 11, (a + b) / 2, b - a))
      see(x - 24, 0)
    }
    for (const { side, up } of sides) if (!up) scale(side, false)
    // Through everything that goes on in time, but not through what is said about it.
    const until = sides.some(({ up, side }) => !up && side) ? y - 4 : bottom + 3
    for (const g of gone) {
      const n = Math.max(2, Math.round((until - begin) / 24) * 2)
      const step = (until - begin) / n
      const side = (dx: number, down: boolean) => Array.from({ length: n }, (_v, k) => { const i = down ? k : n - k; const bend = (i % 2 === (down ? 0 : 1) ? 3 : -3); return `c${bend} ${round(step * (down ? 0.35 : -0.35))} ${bend} ${round(step * (down ? 0.65 : -0.65))} 0 ${round(down ? step : -step)}` }).join('')
      const x = X(g.at)
      out.push(['g', { class: 'w-torn' }, ['title', tr(`省略 ${g.text}`, `${g.text} left out`)], ['path', { class: 'w-blank', d: `M${round(x - TORN)} ${round(begin)}${side(0, true)}h${2 * TORN}${side(0, false)}Z` }], ['path', { class: 'w-tear', d: `M${round(x - TORN)} ${round(begin)}${side(0, true)}M${round(x + TORN)} ${round(begin)}${side(0, true)}` }]])
      if (!told) front.push(text(x, labels + g.row * 17 + 12, escaped(g.text), { 'text-anchor': 'middle', class: 'w-note', style: `fill:${tone('soft')}` }))
    }
    front.push(...own_.front)
    return { top, bottom, frame: frame && [X(frame[0]), X(frame[1])], plan: { lanes, from: t.from, to: t.to, x: start, cell, rows: rows.map((r) => r + MIDDLE), count: countOf(w.head?.tick ?? w.foot?.tick, t.from, t.cycle, t.unit), breaks: t.breaks } }
  }

  caption(w.head?.text, true)
  const everyone = t.lanes.map((_l, i) => i)
  const whole = panel({ t, cell, x: 0, spans: spans[0], marks: arrows[0], bands: bands[0], shown: everyone, frame: near && [near.from, near.to] }, [{ side: w.head, up: true }, { side: w.foot, up: false }])
  if (near) {
    // Signals that stand still there and of which nothing is said only take room.
    const about = new Set([...spans[1], ...arrows[1]].flatMap((x) => [x.from.lane, x.to.lane]))
    const moving = everyone.filter((i) => about.has(i) || near.lanes[i].changes.length > 1)
    const cells = near.to - near.from
    const most = Math.max(480, width)
    const large = Math.max(most, width / (t.to - t.from) * cells * 1.5) / cells
    const start = Math.max(0, (width - large * cells) / 2)
    const [a, b] = whole.frame!
    const [from, to] = [whole.bottom + 3, whole.bottom + 3 + LEAD]
    const factor = large / cell
    const times = `× ${factor < 9.95 ? clean(factor, 2) : Math.round(factor)}`
    y = Math.max(y, to) + 4
    // The scale below the signals stands between the frame and what it leads to.
    const lead = y - 4
    back.push(['path', { class: 'w-lead', d: line([a, from], [start, lead], [start + large * cells, lead], [b, from]) }])
    front.push(text(start + large * cells + 6, lead + 4, [times], { class: 'w-note' }))
    see(0, start + large * cells + 8 + widthOf(times, SMALL))
    whole.plan.zoom = panel({ t: near, cell: large, x: start, spans: spans[1], marks: arrows[1], bands: [...bands[1], ...near.bands.filter((b) => b.to && !isNear({ from: b.from, to: b.to }) ).map((b) => ({ ...b, text: '' }))], shown: moving.length ? moving : everyone, frame: null }, [{ side: w.head ?? w.foot, up: true }]).plan
  }
  caption(w.foot?.text, false)
  y += 6
  if (config.table !== false) table(listed.filter((s) => s.values.some(Boolean) || s.text))

  function table(listed: Span[]): void {
    if (!listed.length) return
    const columns = [
      { title: tr('符号', 'Symbol'), of: (s: Span) => symbol(s.name) }, { title: tr('说明', 'Parameter'), of: (s: Span) => s.text, plain: true },
      ...[tr('最小', 'Min'), tr('典型', 'Typ'), tr('最大', 'Max')].map((title, k) => ({ title, of: (s: Span) => s.values[k], number: true, bad: (s: Span) => !!s.wrong && [/最小|smallest/, /(?!)/, /最大|largest/][k].test(s.wrong) })),
      { title: tr('单位', 'Unit'), of: (s: Span) => s.unit }
    ].filter((c) => listed.some((s) => c.of(s))) as { title: string; of(s: Span): string; number?: boolean; bad?(s: Span): boolean }[]
    const widths = columns.map((c) => Math.max(long(c.title, SMALL, 600), ...listed.map((s) => long(c.of(s), SMALL))) + 26)
    const all_ = widths.reduce((a, b) => a + b, 0)
    let x = (left + right) / 2 - all_ / 2
    see(x - 2, x + all_ + 2)
    const cells_: Tag[] = [['path', { class: 'w-rule', d: line([x, y], [x + all_, y]) + line([x, y + 23], [x + all_, y + 23]) + line([x, y + 23 + listed.length * 22], [x + all_, y + 23 + listed.length * 22]) }]]
    columns.forEach((c, i) => {
      const at = c.number ? x + widths[i] / 2 : x + 13
      const more: Attrs = { 'font-size': `${SMALL}px`, ...(c.number && { 'text-anchor': 'middle' }) }
      cells_.push(text(at, y + 16, escaped(c.title), { ...more, 'font-weight': '600' }))
      listed.forEach((s, k) => cells_.push(text(at, y + 23 + k * 22 + 15, escaped(c.of(s) || (c.number ? '—' : '')), { ...more, ...(c.bad?.(s) ? { class: 'w-bad' } : !i && !s.wrong && { class: 'w-said' + tie(pairFor(s)) }) })))
      x += widths[i]
    })
    out.push(['g', { class: 'w-table' }, ...cells_])
    y += 23 + listed.length * 22 + 6
  }

  left = Math.floor(left - 2)
  const full = Math.ceil(right + 2 - left)
  return {
    svg: ['svg', { xmlns: 'http://www.w3.org/2000/svg', class: 'md-wave w-timed', width: full, height: round(y), viewBox: `${left} 0 ${full} ${round(y)}` }, ...back, ...out, ...front],
    plan: whole.plan
  }
}

interface Group { name: unknown; level: number; first: number; last: number }
/** The groups of signals, with the numbers of their first and last one. */
function groupsOf(signal: unknown[]): Group[] {
  const groups: Group[] = []
  let count = 0
  const walk = (list: unknown[], level: number) => {
    const own: Group = { name: /^(?:string|number)$/.test(typeof list[0]) ? list[0] : undefined, level, first: count, last: 0 }
    if (level) groups.push(own)
    for (const x of list) if (Array.isArray(x)) walk(x, level + 1); else if (lanesOf([x]).length) count++
    own.last = count - 1
  }
  walk(signal, 0)
  return groups.filter((x) => x.last >= x.first)
}

/** What stands at a span: its name, and what is not in the table below. */
function label(s: Span, table: boolean): string {
  const [least, typical, most] = s.values
  const unit = s.unit && ' ' + s.unit
  const name = symbol(s.name)
  const and = (sign: string, value: string) => (name ? `${name} ${sign} ${value}` : sign === '=' ? value : `${sign} ${value}`)
  if (s.wrong) return and('=', (s.to.x < s.from.x ? '−' : '') + s.drawn)
  if (least || typical || most) {
    if (table && name) return name
    return least && most ? and('=', `${least}–${most}${unit}`) : least ? and('≥', least + unit) : most ? and('≤', most + unit) : and('≈', typical + unit)
  }
  return s.drawn && !(table && s.text && name) ? and('=', s.drawn) : name || s.text
}
