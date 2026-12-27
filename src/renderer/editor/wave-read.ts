/** What a timing diagram shows at one moment, and how far it is from there to another: for the cursor over it (`ui/wave-cursor.ts`). Pure. */
import { tr } from '../../shared/i18n'
import { clean } from '../../shared/time'
import { heightOf } from './wave-room'
import { type Break, type Change, realOf, wordsOf } from './wave-time'

/** What there is to be read in a drawing, and where. */
export interface Plan {
  lanes: { name?: string; changes: Change[]; gaps: number[] }[]
  /** In cells, as the changes. */
  from: number; to: number
  /** Where `from` is in the drawing, how wide a cell is, and the middle of each signal. */
  x: number; cell: number; rows: number[]
  count: Count
  /** Where time has been left out, and how much. */
  breaks: Break[]
  /** How far behind its moment an edge that is not sharp is drawn, in cells. */
  lag?: number
  /** The part that is shown once more, enlarged. */
  zoom?: Plan
}
/** How the cells are counted: in time, or by the numbers above them. */
export interface Count { cycle: number; unit: string; start: number; step: number | null; /** There are numbers in the drawing. */ shown: boolean }

/** `tick` of WaveJSON: a number to count from, or `"0 5"` to count in steps of 5. */
export function countOf(tick: unknown, first: number, cycle = 0, unit = ''): Count {
  const list = typeof tick === 'string' ? tick.trim().split(/\s+/).filter(Boolean) : Array.isArray(tick) ? tick.map(String) : typeof tick === 'number' || tick === true ? [String(Number(tick))] : []
  const [start, step] = list.map(Number)
  if (cycle || !list.length || list.length > 2 || Number.isNaN(start) || Number.isNaN(step ?? 0)) return { cycle, unit, start: cycle ? 0 : -first, step: null, shown: false }
  return { cycle, unit, start, step: step ?? null, shown: true }
}

const NAMES: Record<string, () => string> = { x: () => 'X', z: () => 'Z', u: () => tr('弱 1', 'weak 1'), d: () => tr('弱 0', 'weak 0') }
const nameOf = (c: Change): string => (c.state in NAMES ? NAMES[c.state]() : /^[01]$/.test(c.state) ? c.state : wordsOf(c.text).trim())

/** What there is at a moment, and what was before if it changes just then, or if nobody knows whether it has changed yet. */
function around({ changes }: Plan['lanes'][number], t: number): { now?: Change; before?: Change; next?: Change; doubt: boolean } {
  let [low, high] = [0, changes.length - 1]
  while (low < high) { const middle = (low + high + 1) >> 1; if (changes[middle].min <= t + 1e-9) low = middle; else high = middle - 1 }
  const now = changes[low]
  const doubt = !!now && now.max - now.min > 1e-9
  const turns = low > 0 && !!now.state && (doubt ? t < now.max - 1e-9 : Math.abs(now.at - t) < 1e-9)
  return { now, before: turns ? changes[low - 1] : undefined, next: changes[low + 1], doubt }
}
/** The value of a signal. Where it changes at this very moment both are said, and both where nobody knows whether it has changed yet. */
export function valueAt(lane: Plan['lanes'][number], t: number): string {
  const { now, before, doubt } = around(lane, t)
  if (!now) return ''
  const [name, other] = [nameOf(now), before && nameOf(before)]
  return other === undefined || other === name ? name : `${other || '?'} ${doubt ? '/' : '→'} ${name || '?'}`
}
/** Where the value of a signal is seen in the drawing itself: at a height of its line, or in a box. `says` is what one could not read there. */
export function seenAt({ from: start, to: end, lag = 0 }: Plan, lane: Plan['lanes'][number], t: number): { height: number } | { from: number; to: number; words: string; cut: boolean } | null {
  const { now, before, next } = around(lane, t)
  if (!now?.state) return null
  if (before) return before.cut || now.cut ? { from: now.min, to: now.max, words: valueAt(lane, t), cut: true } : { height: 0 }
  const height = heightOf(now.state)
  if (height !== null || now.state === 'x') return { height: height ?? 0 }
  const drawn = (c: Change) => (c.sharp || c.at <= start || c.at >= end ? 0 : lag)
  return { from: Math.max(now.max, now.at) + drawn(now), to: next ? next.min + drawn(next) : end, words: nameOf(now), cut: !!now.cut }
}

/** The edge near a moment: of the signal at which somebody points, or of any other one if it is very near. */
export function nearest({ lanes, from, to }: Plan, t: number, lane: number, reach: number): number | null {
  let best: number | null = null
  const look = (i: number, within: number) => {
    for (const c of lanes[i]?.changes.slice(1) ?? []) for (const at of new Set([c.at, c.min, c.max])) if (at >= from && at <= to && Math.abs(at - t) <= within && (best === null || Math.abs(at - t) < Math.abs(best - t))) best = at
  }
  look(lane, reach)
  if (best === null) lanes.forEach((_l, i) => look(i, reach / 2))
  return best
}

/** Places after the point that can be told apart, more or less, if `grain` cells are as wide as a point on the screen. */
const placesFor = ({ cycle, step }: Count, grain: number) => (cycle || step ? Math.min(9, Math.max(0, Math.round(-Math.log10(grain * (cycle || Math.abs(step!)))))) : 1)
/** A moment that nobody has to write with more places than can be seen. */
export function rounded(count: Count, t: number, grain: number): number {
  const one = count.cycle || Math.abs(count.step ?? 0) || 1
  return Number((t * one).toFixed(placesFor(count, grain))) / one
}
const written = (v: number, places: number) => String(Number(v.toFixed(Math.min(12, places + 2)))).replace('-', '−')

export function momentAt(count: Count, t: number, grain: number): string {
  const { cycle, unit, start, step, shown } = count
  const places = placesFor(count, grain)
  if (cycle) return `${written(t * cycle, places)} ${unit}`
  const at = start + t
  return shown ? written(at * (step ?? 1), places) : tr(`${written(at, places)} 格`, `${written(at, places)} cells`)
}
/** From one moment to another. Where some of the time has been left out nobody can tell. */
export function between({ lanes, count, breaks }: Plan, a: number, b: number, grain: number): string {
  if (!breaks.length && lanes.some((l) => l.gaps.some((g) => g > Math.min(a, b) && g < Math.max(a, b)))) return tr('Δ 中间有省略', 'Δ time left out')
  const [low, high] = [Math.min(a, b), Math.max(a, b)].map((t) => realOf(breaks, t))
  const places = placesFor(count, grain)
  const { cycle, unit, step } = count
  return 'Δ ' + (cycle ? `${written((high - low) * cycle, places)} ${unit}` : step ? written((high - low) * Math.abs(step), places) : tr(`${written(high - low, places)} 格`, `${written(high - low, places)} cells`))
}

/** A moment that somebody has pointed at, with the edge that is there. */
export interface Spot { t: number; /** In the enlarged part. */ near: boolean; edge: { name: string; state: string; value: string; nth?: [any: number, same: number]; side: '' | ' min' | ' max' } | null }
/** `row`: the signal at which the mouse is, whose edge it is rather than that of another one at the same moment. */
export function spotAt(plan: Plan, t: number, row: number, near = false): Spot {
  const order = [...plan.lanes.keys()].sort((a, b) => Number(b === row) - Number(a === row))
  for (const i of order) for (const c of plan.lanes[i].changes.slice(1)) {
    const is = (v: number) => Math.abs(v - t) < 1e-9
    if (!c.state || !is(c.at) && !is(c.min) && !is(c.max)) continue
    return { t, near, edge: { name: plan.lanes[i].name ?? '', state: c.state, value: nameOf(c), nth: c.nth, side: is(c.at) ? '' : is(c.min) ? ' min' : ' max' } }
  }
  return { t, near, edge: null }
}
const sayOf = ({ count, breaks }: Plan, { t, edge }: Spot, grain: number) => (edge ? `${edge.name} ${edge.state === '1' ? '↑' : edge.state === '0' ? '↓' : edge.value || '↕'}${edge.side}`.trim() : momentAt(count, realOf(breaks, t), grain))
/** What has been measured, in words to take along: `DIN ↓ → CLK ↑：3.2 ns`. */
export function measured(plan: Plan, a: Spot, b: Spot | null, grain: number): string {
  if (!b || b.t === a.t) return a.edge ? tr(`${sayOf(plan, a, grain)}：`, `${sayOf(plan, a, grain)}: `) + momentAt(plan.count, realOf(plan.breaks, a.t), grain) : sayOf(plan, a, grain)
  const [first, second] = a.t <= b.t ? [a, b] : [b, a]
  return `${sayOf(plan, first, grain)} → ${sayOf(plan, second, grain)}${tr('：', ': ')}${between(plan, a.t, b.t, grain).replace(/^Δ /, '')}`
}

/** A moment as `timing` has it: by its edge, so that it stays there when the waves change, or else by the time. */
function refOf(plan: Plan, { t, edge }: Spot, grain: number): string {
  // Of two signals with the same name the first is meant.
  if (edge?.name && edge.nth && !/["\\\n]/.test(edge.name) && plan.lanes.filter((l) => l.name?.toLowerCase() === edge.name.toLowerCase()).length === 1) return JSON.stringify(`${edge.name} ${edge.state === '1' ? `rise ${edge.nth[1]}` : edge.state === '0' ? `fall ${edge.nth[1]}` : `edge ${edge.nth[0]}`}${edge.side}`)
  return timeOf(plan, t, grain)
}
/** As it is written in the source: a time with its unit, or the number of a cell. */
function timeOf({ count: { cycle, unit }, breaks }: Plan, t: number, grain: number): string {
  const places = Math.min(9, Math.max(0, Math.ceil(-Math.log10(grain * (cycle || 1)))))
  const v = Number((cycle ? realOf(breaks, t) * cycle : t).toFixed(places))
  return cycle ? `"${v}${unit}"` : String(v)
}
/** One entry of `timing` for what has been measured. Without a scale of time only a name can stand there. */
export function spanFor(plan: Plan, a: Spot, b: Spot, grain: number, names: ReadonlySet<string>): string {
  const [first, second] = a.t <= b.t ? [a, b] : [b, a]
  let n = 1
  while (names.has(`t${n}`)) n++
  return `{ ${plan.count.cycle ? '' : `name: "t${n}", `}from: ${refOf(plan, first, grain)}, to: ${refOf(plan, second, grain)} }`
}
/** `zoom` for a part, with a little beside it, so that one sees the edges at its ends. */
export function zoomFor(plan: Plan, a: number, b: number): string {
  const [low, high] = [Math.min(a, b), Math.max(a, b)]
  const more = (high - low) * 0.06
  // No more places than somebody would write.
  const [from, to] = [Math.max(plan.from, low - more), Math.min(plan.to, high + more)]
  const { cycle } = plan.count
  if (!cycle) { const v = (t: number) => clean(t, Math.max(2, 2 + Math.ceil(Math.log10(Math.max(1, t) / (to - from))))); return `[${v(from)}, ${v(to)}]` }
  return `[${timeOf(plan, from, (high - low) / 20)}, ${timeOf(plan, to, (high - low) / 20)}]`
}
