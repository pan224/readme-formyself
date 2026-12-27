/** Draws a timing diagram in real time (`wave-time.ts` says what is where), as in a data sheet: every edge at its moment, spans with their limits, and a table of them. */
import tspan from 'tspan'
import { tr } from '../../shared/i18n'
import { clean } from '../../shared/time'
import { countOf, type Plan } from './wave-read'
import { arrow, aside, type Attrs, type Brick, clipped, type Drawing, dress, fitted, halfway, pairOf, plain, railOf, round, scaleOf, type Tag, tiesOf, isTag, tone, widthOf, write } from './wave-parts'
import { lanesOf, type Wave } from './wave-source'
import { type Change, isShown, type Point, type Span, type TimedLane, type Timeline, timeline } from './wave-time'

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
function laneOf({ changes, gaps }: TimedLane, end: number, X: (t: number) => number, y: number, gap: Brick[]): Tag[] {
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
    if (p.text !== undefined && b - a > 6) words.push(fitted(['text', { x: round((a + b) / 2), y: middle + 5, 'text-anchor': 'middle', 'xml:space': 'preserve' }, ...said(p.text)], b - a - 6))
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

/** The time at each line of the cells: as it is if a cell is a round length of time, otherwise to a thousandth of a cell. */
function momentsOf({ cycle }: Timeline, from: number, count: number): string[] {
  const places = Math.max(...[cycle, from * cycle].map((v) => String(clean(v, 12)).split('.')[1]?.length ?? 0))
  const kept = places <= 4 ? places : Math.min(places, Math.max(0, 3 - Math.floor(Math.log10(cycle))))
  return Array.from({ length: count }, (_v, i) => String(Number(((from + i) * cycle).toFixed(kept))))
}

const SHAPES: Record<string, (dx: number, dy: number) => string> = {
  '~': (x, y) => `c${0.7 * x} 0 ${0.3 * x} ${y} ${x} ${y}`, '-~': (x, y) => `c${0.7 * x} 0 ${x} ${y} ${x} ${y}`, '~-': (x, y) => `c0 0 ${0.3 * x} ${y} ${x} ${y}`,
  '-|': (x, y) => `l${x} 0 0 ${y}`, '|-': (x, y) => `l0 ${y} ${x} 0`, '-|-': (x, y) => `l${x / 2} 0 0 ${y} ${x / 2} 0`
}

export function drawSheet(w: Wave, parts: Map<string, Brick[]>): { svg: Tag; plan: Plan } {
  const t = timeline(w)
  const config = w.config ?? {}
  kept = { parts, step: 0, label: 0, named: new Set([...t.nodes.keys()].filter((c) => c === c.toLowerCase())) }
  const cells = t.to - t.from
  const shown = t.spans.filter((s) => isShown(s, t))
  // The first line between two cells, which the part that is shown need not begin with.
  const first = Math.ceil(t.from - 1e-9)
  const lines = Math.floor(t.to - first + 1e-9) + 1
  const narrow = { narrow: 0.5, narrower: 0.25, narrowerer: 0.125 }[String(config.skin)] ?? 1
  // Unless somebody says how wide, a few cells take the room there is, many of them share it, and what is short gets enough to be seen.
  const least = Math.max(16, Math.min(40, 760 / cells))
  const needed = Math.max(least, Math.min(110, 400 / cells), ...t.lanes.map(({ changes }) => {
    const lengths = changes.slice(1, -1).map((c, i) => [changes[i + 2].at - c.at, c.text === undefined ? 9 : 30])
    return Math.max(0, ...lengths.map(([long, room]) => (long > 0 ? room / long : 0)))
  }), Math.min(620 / cells, 44 / Math.min(...shown.map((s) => Math.abs(s.to.x - s.from.x)).filter((x) => x > 0.02))))
  const cell = Number(config.hscale) > 0 ? 40 * narrow * Math.min(100, Number(config.hscale)) : narrow * Math.max(least, Math.min(needed, 1400 / cells))
  const X = (at: number) => (at - t.from) * cell
  const width = X(t.to)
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
  const scale = (side: Wave['head'], up: boolean) => {
    if (!side) return
    const all: Tag[] = []
    const put = (labels: string[], shift: number, every = 1) => labels.forEach((l, i) => { const at = i + shift; if (l && at >= t.from - 1e-9 && at <= t.to + 1e-9 && i % every === 0) { all.push(text(X(at), y + 12, escaped(l), { 'text-anchor': 'middle' })); see(X(at) - widthOf(l) / 2, X(at) + widthOf(l) / 2) } })
    const every = Math.max(1, Math.round(Number(side.every) || 1))
    if (side.time && t.cycle) {
      const count = lines - 1
      const labels = momentsOf(t, first, lines)
      const widest = Math.max(...labels.map((l) => l.length))
      const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((n) => n * cell >= widthOf('0'.repeat(widest)) + 14) ?? 1000
      put(labels.map((l, i) => l + (i + step > count ? ' ' + t.unit : '')), first, step)
    } else put(scaleOf(side.tick, lines, first, every), first)
    const between = Math.floor(t.from)
    put(scaleOf(side.tock, Math.ceil(t.to) - between, between, every), between + 0.5)
    if (!all.length) return
    out.push(['g', { class: 'muted' }, ...all])
    y += up ? 18 : 20
  }
  caption(w.head?.text, true)
  scale(w.head, true)

  // What is marked has its words above the signals.
  const above: Held[][] = []
  const marked = t.bands.map((b) => {
    const [a, z] = [X(Math.min(b.from.x, b.to?.x ?? b.from.x)), X(Math.max(b.from.x, b.to?.x ?? b.from.x))]
    const half = widthOf(b.text, SMALL) / 2
    const row = b.text ? hold(above, [[(a + z) / 2 - half, (a + z) / 2 + half, 8]]) : 0
    if (b.text) see((a + z) / 2 - half, (a + z) / 2 + half)
    return { ...b, a, z, row }
  })
  const labels = y
  y += above.length * 17
  const top = y

  // Where each signal stands, with the rows for spans that end at it.
  const below = t.lanes.map((): Held[][] => [])
  const spans = shown.map((s, _i, all) => {
    const own = Math.max(s.from.lane ?? -1, s.to.lane ?? -1)
    const lane = own < 0 ? t.lanes.length - 1 : own
    const ends = [X(s.from.x), X(s.to.x)].sort((p, q) => p - q)
    const [a, b] = [Math.max(0, ends[0]), Math.min(width, ends[1])]
    // Where it goes on out of the part that is shown it has no tip.
    const open = [a - ends[0] > 0.01, ends[1] - b > 0.01]
    const words = label(s, config.table !== false)
    const wide = long(words, SMALL)
    const inside = b - a >= wide + 30
    const tight = b - a < 17
    const past = tight ? 17 : 5
    // Two that meet at an edge may share a row. The words go to the side on which they need no row more.
    const ways = (inside ? [(a + b) / 2] : [b + past + wide / 2, a - past - wide / 2]).map((middle) => {
      const own: Held[] = [[a, b, -0.5], [middle - wide / 2, middle + wide / 2, inside ? -0.5 : 5], ...(tight ? [[a - 14, a, 3], [b, b + 14, 3]] as Held[] : [])]
      // Setup and hold meet at the clock, and each is named on its own side.
      const other = middle > b && all.some((o) => o !== s && Math.abs(X(Math.min(o.from.x, o.to.x)) - b) < 1)
      return { middle, own, other, row: rowFor(below[lane], own), out: middle + wide / 2 > width + 4 || middle - wide / 2 < 0 }
    })
    const way = ways.toSorted((p, q) => p.row - q.row || Number(p.out) - Number(q.out) || Number(p.other) - Number(q.other))[0]
    hold(below[lane], way.own, way.row)
    for (const [p, q] of way.own) see(p, q)
    return { s, a, b, open, words, middle: way.middle, tight, lane, row: way.row }
  })
  const rows = t.lanes.map((_l, i) => { const at = y; y += ROW + (below[i].length ? below[i].length * SPAN + 4 : 0); return at })
  const bottom = y
  if (config.marks !== false) back.push(['path', { class: 'w-grid', d: Array.from({ length: lines }, (_v, i) => line([X(first + i), top], [X(first + i), bottom])).join('') }])
  for (const m of marked) {
    if (m.to) back.unshift(['rect', { class: 'w-band', x: round(m.a), y: top, width: round(Math.max(1, m.z - m.a)), height: bottom - top, ...(m.colour && { style: `fill:${tone('box' + m.colour)}` }) }])
    else back.push(['path', { class: 'w-moment', d: line([m.a, top - 2], [m.a, bottom]) }])
    if (m.text) front.push(text((m.a + m.z) / 2, labels + m.row * 17 + 12, escaped(m.text), { 'text-anchor': 'middle', class: 'w-note' }))
  }

  const gap = parts.get('gap') ?? []
  t.lanes.forEach((l, i) => {
    if (l.changes[0].state) out.push(['g', {}, ...laneOf(l, t.to, X, rows[i], gap)])
    for (const r of l.rails) out.push(railOf(r.colour, r.above, X(r.from), X(r.to), rows[i] + MIDDLE))
  })

  const arrows = (w.edge ?? []).flatMap((e) => {
    const [, mark, words] = /^\s*(\S+)\s*(.*)$/s.exec(typeof e === 'string' ? e : '') ?? []
    const [from, to] = [t.nodes.get(mark?.at(0) ?? ''), t.nodes.get(mark?.at(-1) ?? '')]
    return from && to && isShown({ from, to }, t) ? [{ mark, words, from, to }] : []
  })
  // An arrow and a span from and to the same edges speak of the same, and have the same colour.
  const pair = ({ from, to }: { from: Point; to: Point }) => { const name = ({ x, lane }: Point) => `${Math.round(x * 1e4)}/${lane}`; return pairOf(name(from), name(to)) }
  const tie = tiesOf([...shown, ...arrows].map(pair))
  // From an edge down to the span that is measured from it.
  const foot = ({ x, lane }: Point, to: number) => {
    if (x < t.from - 1e-9 || x > t.to + 1e-9) return ''
    if (lane === null) return line([X(x), to - 12], [X(x), to + 5])
    const upright = t.lanes[lane].changes.some((c) => Math.abs(c.at - x) < 1e-9 && c.sharp)
    return line([X(x), rows[lane] + (upright ? LOW : MIDDLE)], [X(x), to + 5])
  }
  const tip = (x: number, at: number, way: 1 | -1) => line([x, at], [x - 7 * way, at - 3], [x - 7 * way, at + 3]) + 'Z'
  const levelOf = ({ lane, row }: { lane: number; row: number }) => rows[lane] + ROW + row * SPAN + SPAN / 2 + 1
  // Behind the signals, so that they cross no words. Where two spans have one in common, the shorter part is on top, in its own colour.
  for (const x of spans.toSorted((p, q) => levelOf(q) - levelOf(p))) {
    const { s } = x
    const at = levelOf(x)
    back.push(['g', { class: ((s.wrong ? 'w-wrong' : '') + tie(pair(s))).trim() }, ['path', { class: 'w-foot-line', d: foot(s.from, at) + foot(s.to, at) }]])
  }
  for (const { s, a, b, open: [before, after], words, middle, tight, lane, row } of spans) {
    const at = levelOf({ lane, row })
    const [l, r] = [before ? 0 : 5, after ? 0 : 5]
    out.push(['g', { class: (s.wrong ? 'w-arrow w-wrong' : 'w-arrow') + tie(pair(s)) }, ...(s.wrong ? [['title', {}, ...escaped(s.wrong).map(plain)]] : []),
      ['path', { class: 'w-line', d: tight ? (before ? line([a, at], [b, at]) : line([a - 14, at], [a - 5, at])) + (after ? line([a, at], [b, at]) : line([b + 5, at], [b + 14, at])) : line([a + l, at], [b - r, at]) }],
      ['path', { class: 'w-head', d: (before ? '' : tip(a, at, tight ? 1 : -1)) + (after ? '' : tip(b, at, tight ? -1 : 1)) }]])
    // No halo of its own for each letter here: that of the subscript would cover the letter before.
    const wide = long(words, SMALL)
    front.push(['g', { class: s.wrong ? 'w-bad' : 'w-said' + tie(pair(s)) }, ['rect', { class: 'w-blank', x: round(middle - wide / 2 - 3), y: round(at - 7), width: round(wide + 6), height: 14 }], text(middle, at + 4, escaped(words), { 'text-anchor': 'middle', 'font-size': `${SMALL}px` })])
  }

  // Arrows, as WaveDrom has them.
  const spot = (p: Point): Spot => [X(p.x), rows[p.lane!] + MIDDLE]
  for (const { mark, words, from, to } of arrows) {
    const kind = mark.slice(1, -1)
    const shape = kind.replace(/^<|>$/g, '')
    const [[x1, y1], [x2, y2]] = [spot(from), spot(to)]
    const style = (kind === '+' ? 'marker-end:url(#tee)' : '') + (kind.endsWith('>') ? 'marker-end:url(#arrowhead)' : '') + (kind.startsWith('<') ? ';marker-start:url(#arrowtail)' : '')
    const made = arrow(['path', { id: `gmark_${mark.at(0)}_${mark.at(-1)}`, d: `M${x1} ${y1}` + (Object.hasOwn(SHAPES, shape) ? SHAPES[shape](x2 - x1, y2 - y1) : `L${x2} ${y2}`), style }], kept, tie(pair({ from, to })))
    const cut = [from, to].some((p) => p.x < t.from - 1e-9 || p.x > t.to + 1e-9)
    const held = (list: Tag[]) => (cut ? [clipped(0, top, width, bottom - top, list)] : list)
    back.push(...held(made.slice(0, -1)))
    front.push(...held(made.slice(-1)))
    const middle = cut ? halfway([x1, y1], [x2, y2], 0, width)! : null
    const x = middle ? middle[0] : shape === '-|' ? x2 : shape === '|-' ? x1 : shape === '-~' ? x1 + (x2 - x1) * 0.75 : shape === '~-' ? x1 + (x2 - x1) * 0.25 : (x1 + x2) / 2
    if (words) front.push(['g', { class: 'w-label' + tie(pair({ from, to })) }, text(x, (middle ? middle[1] : (y1 + y2) / 2) + 4, said(words), { 'text-anchor': 'middle', 'font-size': `${SMALL}px` })])
  }
  for (const [name, p] of t.nodes) if (name === name.toLowerCase() && p.x >= t.from && p.x <= t.to && (w.edge?.length ?? 0) > 0) front.push(['g', { class: 'w-label' }, text(...((([x, at]) => [x, at + 4]) as (p: Spot) => Spot)(spot(p)), escaped(name), { 'text-anchor': 'middle', 'font-size': `${SMALL}px` })])

  // Names, and what holds a group of them together.
  const wide = Math.max(0, ...t.lanes.map((l) => widthOf(l.name === '' ? '' : plain(['tspan', ...said(l.lane.name)]))))
  t.lanes.forEach((l, i) => { if (l.lane.name !== undefined) out.push(text(-10, rows[i] + MIDDLE + 5, said(l.lane.name), { 'text-anchor': 'end' })) })
  see(-wide - 12, 0)
  const groups: { name: unknown; level: number; first: number; last: number }[] = []
  let count = 0
  const walk = (list: unknown[], level: number) => {
    const first = count
    const named = /^(?:string|number)$/.test(typeof list[0])
    const own = { name: named ? list[0] : undefined, level, first, last: 0 }
    if (level) groups.push(own)
    for (const x of list) if (Array.isArray(x)) walk(x, level + 1); else if (lanesOf([x]).length) count++
    own.last = count - 1
  }
  walk(w.signal!, 0)
  const deepest = Math.max(0, ...groups.map((g) => g.level))
  for (const g of groups.filter((x) => x.last >= x.first)) {
    const x = -wide - 18 - (deepest - g.level) * 25
    const [a, b] = [rows[g.first] + 4, (rows[g.last + 1] ?? bottom) - 4]
    out.push(['path', { class: 'w-group', d: `M${round(x)} ${a}c-3 0-5 2-5 5V${b - 5}c0 3 2 5 5 5` }])
    if (g.name !== undefined) out.push(aside(text(0, 0, said(g.name), { 'text-anchor': 'middle' }), x - 11, (a + b) / 2, b - a))
    see(x - 24, 0)
  }

  scale(w.foot, false)
  caption(w.foot?.text, false)
  y += 6
  if (config.table !== false) table(shown)

  function table(all: Span[]): void {
    const listed = all.filter((s) => s.values.some(Boolean) || s.text)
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
      listed.forEach((s, k) => cells_.push(text(at, y + 23 + k * 22 + 15, escaped(c.of(s) || (c.number ? '—' : '')), { ...more, ...(c.bad?.(s) ? { class: 'w-bad' } : !i && !s.wrong && { class: 'w-said' + tie(pair(s)) }) })))
      x += widths[i]
    })
    out.push(['g', { class: 'w-table' }, ...cells_])
    y += 23 + listed.length * 22 + 6
  }

  left = Math.floor(left - 2)
  const full = Math.ceil(right + 2 - left)
  return {
    svg: ['svg', { xmlns: 'http://www.w3.org/2000/svg', class: 'md-wave w-timed', width: full, height: round(y), viewBox: `${left} 0 ${full} ${round(y)}` }, ...back, ...out, ...front],
    plan: { lanes: t.lanes, from: t.from, to: t.to, x: 0, cell, rows: rows.map((r) => r + MIDDLE), count: countOf(w.head?.tick ?? w.foot?.tick, t.from, t.cycle, t.unit) }
  }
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
