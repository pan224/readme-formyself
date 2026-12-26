/** What a timing diagram shows at one moment, and how far it is from there to another: for the cursor over it (`ui/wave-cursor.ts`). Pure. */
import { tr } from '../../shared/i18n'
import { type Change, wordsOf } from './wave-time'

/** What there is to be read in a drawing, and where. */
export interface Plan {
  lanes: { changes: Change[]; gaps: number[] }[]
  /** In cells, as the changes. */
  from: number; to: number
  /** Where `from` is in the drawing, how wide a cell is, and the middle of each signal. */
  x: number; cell: number; rows: number[]
  count: Count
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

/** The value of a signal. Where it changes at this very moment both are said, and both where nobody knows whether it has changed yet. */
export function valueAt({ changes }: Plan['lanes'][number], t: number): string {
  let [low, high] = [0, changes.length - 1]
  while (low < high) { const middle = (low + high + 1) >> 1; if (changes[middle].min <= t + 1e-9) low = middle; else high = middle - 1 }
  const [now, before] = [changes[low], changes[low - 1]]
  if (!now) return ''
  const name = nameOf(now)
  if (!before || !now.state) return name
  const other = nameOf(before)
  if (now.max - now.min > 1e-9) return t < now.max - 1e-9 && other !== name ? `${other || '?'} / ${name || '?'}` : name
  return Math.abs(now.at - t) < 1e-9 && other !== name ? `${other || '?'} → ${name || '?'}` : name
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

export function momentAt(count: Count, t: number, first: number, grain: number): string {
  const { cycle, unit, start, step, shown } = count
  const places = placesFor(count, grain)
  if (cycle) return `${written(t * cycle, places)} ${unit}`
  const at = start + Math.floor(first) + (t - first)
  return shown ? written(at * (step ?? 1), places) : tr(`${written(at, places)} 格`, `${written(at, places)} cells`)
}
/** From one moment to another. Where some of the time has been left out nobody can tell. */
export function between({ lanes, count }: Plan, a: number, b: number, grain: number): string {
  const [low, high] = [Math.min(a, b), Math.max(a, b)]
  if (lanes.some((l) => l.gaps.some((g) => g > low && g < high))) return tr('Δ 中间有省略', 'Δ time left out')
  const places = placesFor(count, grain)
  const { cycle, unit, step } = count
  return 'Δ ' + (cycle ? `${written((high - low) * cycle, places)} ${unit}` : step ? written((high - low) * Math.abs(step), places) : tr(`${written(high - low, places)} 格`, `${written(high - low, places)} cells`))
}
