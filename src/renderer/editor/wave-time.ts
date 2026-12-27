/**
 * Timing diagrams in real time, for what WaveDrom has no signs for: clocks of any frequency, delays between a smallest and a
 * largest value, setup and hold times. They are fields of our own beside those of WaveJSON, and WaveDrom passes over fields
 * it does not know. Everything here is counted in cells, one of which is as long as a letter of `wave`. Pure, for the checker.
 */
import { tr } from '../../shared/i18n'
import { clean } from '../../shared/time'
import { lanesOf, type PlacedLane, type Wave, type WaveIssue } from './wave-source'

/** `0 1 z u d`, `x`, or a box: `=` and `3` to `9`. */
export type State = string
export interface Change {
  at: number
  /** The earliest and the latest, if that is not one and the same. */
  min: number; max: number
  state: State
  /** Upright, and with the head of an arrow. */
  sharp?: boolean; arrow?: boolean
  /** A typical value was given beside the smallest and the largest. */
  typical?: boolean
  text?: unknown
  /** Which change of this signal it is, and which one to this state, counted from the beginning whatever part is shown. */
  nth?: [any: number, same: number]
  /** The words do not fit into the box. */
  cut?: boolean
}
/** Time that is left out at `|`, in cells: the drawing goes on as if nothing were missing, and what is written counts it. */
export interface Break { at: number; skip: number; text: string }
/** A line above or below a signal, in one of the colours 1 to 8. */
export interface Rail { above: boolean; from: number; to: number; colour: string }
export interface TimedLane extends PlacedLane { name: string; /** The first is what there is at the left edge. */ changes: Change[]; gaps: number[]; rails: Rail[] }
/** A place in the diagram. Without a lane it is a time. */
export interface Point { x: number; lane: number | null }
export interface Span {
  from: Point; to: Point; name: string; text: string
  /** Smallest, typical and largest, as they are written, and what they are measured in. */
  values: [string, string, string]; unit: string
  /** What the drawing shows, and in what way that is not what is allowed. */
  drawn: string; wrong: string
}
export interface Band { from: Point; to: Point | null; text: string; colour: string }
export interface Timeline { lanes: TimedLane[]; from: number; to: number; /** Where the last signal ends that does not go on by itself. */ end: number; unit: string; /** Of one cell, in `unit`. */ cycle: number; spans: Span[]; bands: Band[]; nodes: Map<string, Point>; breaks: Break[]; /** What is shown once more, enlarged. */ zoom: [number, number] | null }

const OWN = ['freq', 'duty', 'shift', 'ddr', 'times']
/** Uses at least one of the fields that WaveDrom does not know. */
export const isTimed = (w: Wave): boolean => !!w.signal && (w.config?.cycle !== undefined || w.timing !== undefined || w.highlight !== undefined || fieldOf(w, 'zoom') !== undefined || fieldOf(w, 'skip') !== undefined || !!w.head?.time || lanesOf(w.signal).some(({ lane }) => OWN.some((k) => lane[k] !== undefined) ||
  // WaveDrom makes a cell of whole bricks: a clock with half the period would come out as fast as any other.
  typeof lane.wave === 'string' && !Number.isInteger(Number(lane.period ?? 1) * Math.max(1, Math.round(Number(w.config?.hscale) || 1)))))

const SECONDS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, 'µs': 1e-6, 'μs': 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 }
const HERTZ: Record<string, number> = { hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9 }
/** Nobody can look at more. */
const MOST_CELLS = 4000
const MOST_CHANGES = 40_000

/** Fields of our own stand beside `signal`, but nobody should have to look for them there. */
const fieldOf = (w: Wave, key: string) => w[key] ?? w.config?.[key]
const fail = (zh: string, en: string): never => { throw new Error(tr(zh, en)) }
function amount(v: unknown): { value: number; unit: string } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { value: v, unit: '' } : null
  const m = typeof v === 'string' ? /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(°|[a-zµμ]*)\s*$/i.exec(v) : null
  return m && { value: Number(m[1]), unit: m[2] }
}
/** What is measured in the drawing: no more places than anybody can read off. */
const tidy = (v: number) => String(clean(v, Math.max(4, String(Math.trunc(Math.abs(v))).length + 1)))
/** A number of the author, without the noise of the last places. */
const exact = (v: number) => String(clean(v, 12))
export const wordsOf = (x: unknown): string => (Array.isArray(x) ? x.slice(1).map(wordsOf).join('') : typeof x === 'string' || typeof x === 'number' ? String(x).replace(/<\/?\w+>/g, '') : '')

interface Scale { cycle: number; unit: string }
function scaleOf(w: Wave): Scale {
  const c = w.config?.cycle
  if (c === undefined) return { cycle: 0, unit: '' }
  const a = amount(c)
  const unit = a?.unit.toLowerCase() ?? ''
  if (!a || a.value <= 0 || !Object.hasOwn(SECONDS, unit)) return fail('cycle 是一格有多长，要写成这样：cycle: "5ns"', 'cycle is the length of one cell, written like this: cycle: "5ns"')
  return { cycle: a.value, unit: a.unit }
}
/** In cells. A number alone is in the unit of `cycle`, or in cells if there is none. `whole`: what 360° are. */
function cellsIn(v: unknown, { cycle, unit }: Scale, what: string, whole = 1): number {
  const a = amount(v)
  if (!a) return fail(`${what} 的 ${JSON.stringify(v)} 读不懂，要写成 "1.5ns" 这样`, `${what}: ${JSON.stringify(v)} is not a time such as "1.5ns"`)
  const u = a.unit.toLowerCase()
  if (!u) return cycle ? a.value / cycle : a.value
  if (u === '°' || u === 'deg') return a.value / 360 * whole
  if (u === 'tck') return a.value
  if (!Object.hasOwn(SECONDS, u)) return fail(`${what} 的单位 ${a.unit} 读不懂，可以用 ns、ps、us 或 °`, `${what}: the unit ${a.unit} is not known; use ns, ps, us or °`)
  if (!cycle) return fail(`${what} 写了时间，还要在 config 里写一格有多长：config: { cycle: "5ns" }`, `${what} is a time, so config has to say how long a cell is: config: { cycle: "5ns" }`)
  return a.value * SECONDS[u] / (cycle * SECONDS[unit.toLowerCase()])
}
function periodOf(v: unknown, scale: Scale, what: string): number {
  const a = amount(v)
  const per = a && HERTZ[a.unit.toLowerCase()]
  if (a && per) {
    if (!scale.cycle) return fail(`${what} 写了 freq，还要在 config 里写一格有多长：config: { cycle: "5ns" }`, `${what} has a freq, so config has to say how long a cell is: config: { cycle: "5ns" }`)
    if (a.value > 0) return 1 / (a.value * per * scale.cycle * SECONDS[scale.unit.toLowerCase()])
  }
  const cells = a?.unit && !per ? cellsIn(v, scale, what) : 0
  return cells > 0 ? cells : fail(`${what} 的 freq 要写成 "125MHz" 或 "8ns" 这样`, `${what}: freq is written like "125MHz" or "8ns"`)
}

const CLOCK = /[pn]/i
const isBox = (s: State) => /[=3-9]/.test(s)
interface Letters { changes: Change[]; gaps: number[]; length: number; starts: number[] }

/** What the letters say, `cell` for each. A clock goes on in both directions as far as `reach` asks for. */
function lettersOf(wave: string, cell: number, duty: number, reach: [number, number]): Letters {
  const out: Letters = { changes: [], gaps: [], length: 0, starts: [] }
  const put = (at: number, state: State, more: Partial<Change> = {}) => { out.changes.push({ at, min: at, max: at, state, ...more }) }
  const tick = (kind: string, at: number) => {
    const up = kind.toLowerCase() === 'p'
    put(at, up ? '1' : '0', { sharp: true, arrow: kind !== kind.toLowerCase() })
    put(at + cell * (up ? duty : 1 - duty), up ? '0' : '1', { sharp: true })
  }
  let [t, last, half] = [0, '', false]
  if (CLOCK.test(wave[0] ?? '')) for (let k = Math.ceil(-reach[0] / cell); k > 0; k--) tick(wave[0], -k * cell)
  for (const c of wave) {
    if (c === '<' || c === '>') { half = c === '<'; continue }
    const long = half ? 0.5 : cell
    out.starts.push(t)
    if (c === '|') out.gaps.push(t + long / 2)
    if (c === '.' || c === '|') { if (CLOCK.test(last)) tick(last, t) } else {
      if (CLOCK.test(c)) tick(c, t)
      else put(t, /[lL]/.test(c) ? '0' : /[hH]/.test(c) ? '1' : c === '2' ? '=' : /[01zud=3-9]/.test(c) ? c : 'x', { sharp: /[lh]/i.test(c), arrow: /[LH]/.test(c) })
      last = c
    }
    t += long
  }
  out.length = t
  if (CLOCK.test(last)) for (; t < reach[1]; t += cell) tick(last, t)
  return out
}

/** The coloured lines above and below a signal, as far as they are shown. */
export const railsOf = (lane: PlacedLane['lane'], cell: number, shift: number, from: number, to: number): Rail[] => (['over', 'under'] as const).flatMap((key) => (typeof lane[key] !== 'string' ? [] : [...lane[key].matchAll(/([^.0])\.*/g)].map((m): Rail => ({
  above: key === 'over', from: Math.max(from, m.index * cell + shift), to: Math.min(to, (m.index + m[0].length) * cell + shift), colour: m[1]
})))).filter((r) => r.to > r.from)

/** The time that has gone by at a place in the drawing, in cells. */
export const realOf = (breaks: Break[], t: number): number => breaks.reduce((sum, b) => sum + (b.at < t ? b.skip : 0), t)

/** `part`: what is shown of it instead of `hbounds`. */
export function timeline(w: Wave, part?: [number, number]): Timeline {
  const scale = scaleOf(w)
  const placed = lanesOf(w.signal!)
  const names = placed.map(({ lane }, i) => wordsOf(lane.name).trim() || tr(`第 ${i + 1} 行`, `line ${i + 1}`))
  const what = (i: number) => tr(`信号“${names[i]}”`, `Signal “${names[i]}”`)
  const told = placed.map(({ lane }, i) => {
    const wave = typeof lane.wave === 'string' ? lane.wave : ''
    if (Array.isArray(lane.wave)) fail(`${what(i)}是分段曲线，不能和 cycle、timing 这些字段一起用`, `${what(i)} is a curve, which does not go with fields like cycle and timing`)
    const own = lane.freq === undefined ? null : periodOf(lane.freq, scale, what(i))
    // It goes on all the time, unless its letters say when it stands still: then each of them is as long as one of its cycles.
    const free = own !== null && /^[pn]?\.*$/i.test(wave)
    const whole = own ?? Number(lane.period ?? 1)
    const range = (Array.isArray(lane.shift) ? lane.shift : [lane.shift ?? 0]).map((v) => cellsIn(v, scale, what(i) + tr('的 shift', ', shift'), whole)).sort((a, b) => a - b)
    if (!range.length || range.length > 3) fail(`${what(i)}的 shift 写一个值，或 [最小, 最大]，或 [最小, 典型, 最大]`, `${what(i)}: shift is one value, [min, max] or [min, typical, max]`)
    const typical = range.length === 2 ? (range[0] + range[1]) / 2 : range[range.length >> 1]
    const back = Number(lane.phase ?? 0)
    const duty = lane.duty === undefined ? 0.5 : parseFloat(String(lane.duty)) / 100
    if (!(duty > 0 && duty < 1)) fail(`${what(i)}的 duty 是高电平占百分之几，写 1 到 99`, `${what(i)}: duty is the share of the high level, from 1 to 99 percent`)
    if (lane.times !== undefined && !Array.isArray(lane.times)) fail(`${what(i)}的 times 要写成列表：times: [3.5, 5.8]`, `${what(i)}: times has to be a list: times: [3.5, 5.8]`)
    const said = (lane.times as unknown[] | undefined)?.map((v) => cellsIn(v, scale, what(i) + tr('的 times', ', times'), whole))
    const cell = own ?? whole * (lane.ddr ? 0.5 : 1)
    if (!cell) fail(`${what(i)}的 period 不能是 0`, `${what(i)}: period cannot be 0`)
    if (said?.some((t, k) => t <= (said[k - 1] ?? 0)) && own === null) fail(`${what(i)}的 times 要从小到大写`, `${what(i)}: times have to go up`)
    return { lane, wave, own, free, said, times: said, cell, duty, shift: { min: range[0] - back, typical: typical - back, max: range.at(-1)! - back } }
  })
  const breaks = breaksOf(w, scale, told.flatMap((x) => (x.free || x.said && x.own === null ? [] : lettersOf(x.wave, x.cell, 0.5, [0, 0]).gaps)))
  /** Where a time is in the drawing. */
  const placeOf = (real: number, words: () => string): number => {
    let gone = 0
    for (const b of breaks) {
      if (real <= b.at + gone) break
      if (real < b.at + gone + b.skip) fail(`${words()}在省略掉的那一段里，图上没有这个时刻`, `${words()} is in the time that is left out`)
      gone += b.skip
    }
    return real - gone
  }
  if (breaks.length) told.forEach((x, i) => { x.times = x.said?.map((t, k) => placeOf(t, () => `${what(i)}的 ${JSON.stringify((x.lane.times as unknown[])[k])} `)) })
  // Clocks of their own go on as far as the others.
  const letters = (wave: string) => wave.replace(/[<>]/g, '').length
  const ends = told.map((x) => (x.free ? (letters(x.wave) > 1 ? letters(x.wave) : 0) : x.times ? Math.ceil((x.times.at(-1) ?? 0) + 0.25) : lettersOf(x.wave, x.cell, 0.5, [0, 0]).length))
  const last = Math.max(...ends) || 8
  // A change that is moved over the end would be missing.
  const late = Math.max(0, ...told.map((x) => { const c = x.free ? undefined : x.times && x.own === null ? undefined : lettersOf(x.wave, x.cell, 0.5, [0, 0]).changes.at(-1); return c && c.at > 0 && !c.sharp ? c.at + x.shift.max : 0 }))
  const end = late >= last ? Math.ceil(late + 0.25) : last
  const bounds = Array.isArray(w.config?.hbounds) ? w.config.hbounds.map(Number) : []
  const whole: [number, number] = [Number.isFinite(bounds[0]) ? Math.max(0, bounds[0]) : 0, Number.isFinite(bounds[1]) ? bounds[1] : end]
  const [from, to] = part ?? whole
  // Edges are counted in the whole, whatever part is shown.
  const reaching = Math.max(end, whole[1])
  if (!(to > from)) fail('hbounds 要写成 [从第几格, 到第几格]', 'hbounds is written [first cell, last cell]')
  if (to - from > MOST_CELLS || to > MOST_CELLS * 4 || told.some((x) => Math.abs(x.shift.max) > MOST_CELLS || Math.abs(x.shift.min) > MOST_CELLS) || told.reduce((sum, x) => sum + (x.own !== null || CLOCK.test(x.wave) ? 2 * to / x.cell : 0), 0) > MOST_CHANGES) fail('这张图太长了，画不下', 'This diagram is too long to be drawn')

  const inside = (t: number) => Math.min(to, Math.max(from, t))
  const nodes = new Map<string, Point>()
  const all: Change[][] = []
  const lanes = told.map(({ lane, wave, own, free, times, cell, duty, shift }, i): TimedLane => {
    const reach: [number, number] = [Math.min(0, from - shift.max - cell), Math.max(to, whole[1]) - shift.min + cell]
    let read: Letters
    if (times && own === null) {
      const states = [...wave].filter((c) => !/[.|<>]/.test(c))
      if (states.some((c) => CLOCK.test(c))) fail(`${what(i)}写了 times，wave 里就不能有时钟 p、n；时钟用 freq`, `${what(i)} has times, so wave cannot have a clock (p, n); that is what freq is for`)
      if (states.length !== times.length + 1) fail(`${what(i)}的 wave 有 ${states.length} 个状态，times 要写 ${Math.max(0, states.length - 1)} 个时刻，现在是 ${times.length} 个`, `${what(i)}: with ${states.length} states in wave there have to be ${Math.max(0, states.length - 1)} times, not ${times.length}`)
      read = lettersOf(states.join(''), 1, 0.5, [0, 0])
      read.changes.forEach((c, k) => { c.at = c.min = c.max = k ? times[k - 1] : 0 })
      read.starts = read.changes.map((c) => c.at)
    } else read = lettersOf(!free ? wave : CLOCK.test(wave[0] ?? '') ? wave[0] : 'p', cell, duty, reach)
    const data = typeof lane.data === 'string' ? lane.data.trim().split(/\s+/) : Array.isArray(lane.data) ? lane.data : []
    let box = 0
    for (const c of read.changes) if (isBox(c.state)) c.text = data[box++]
    // What is the same goes on, but each sign for a box begins a new one.
    const kept = read.changes.filter((c, k, all) => !k || isBox(c.state) || c.state !== all[k - 1].state)
    const moved = kept.map((c, k): Change => (k || c.at < 0 || CLOCK.test(wave[0] ?? '') || free ? { ...c, at: c.at + shift.typical, min: c.min + shift.min, max: c.max + shift.max, typical: Array.isArray(lane.shift) && lane.shift.length === 3 } : { ...c, at: -Infinity, min: -Infinity, max: -Infinity }))
    if (typeof lane.node === 'string') {
      const starts = free ? Array.from({ length: Math.min(lane.node.length, MOST_CELLS) }, (_v, k) => k * cell) : read.starts.slice()
      // A row of nodes alone, as WaveDrom has it for dimension lines, or more nodes than letters.
      if (!times) for (let t = read.length; starts.length < Math.min(lane.node.length, MOST_CELLS); t += cell) starts.push(t);
      [...lane.node.replace(/[<>]/g, '')].forEach((c, k) => { if (c !== '.' && k < starts.length) nodes.set(c, { x: starts[k] + (k || CLOCK.test(wave[0] ?? '') || free ? shift.typical : Math.max(0, shift.typical)), lane: i }) })
    }
    // What there is at the edge on the left. Before its first tick a clock is at the other level.
    const counted = moved.filter((c, k) => c.at >= 0 && c.at < reaching && (k || c.at > -Infinity))
    const seen = new Map<State, number>()
    counted.forEach((c, k) => { const same = (seen.get(c.state) ?? 0) + 1; seen.set(c.state, same); c.nth = [k + 1, same] })
    all.push(counted)
    const first = moved.findLastIndex((c) => c.max <= from && c.at < from)
    const begin: Change = first >= 0 ? moved[first] : { at: from, min: from, max: from, state: moved[0] ? (/[01]/.test(moved[0].state) ? String(1 - Number(moved[0].state)) : moved[0].state) : '' }
    const rails = railsOf(lane, cell, shift.typical, from, to)
    return { lane, depth: placed[i].depth, name: names[i], rails, gaps: read.gaps.map((g) => g + shift.typical), changes: [{ ...begin, at: from, min: from, max: from, sharp: false, arrow: false }, ...moved.slice(first + 1).filter((c) => c.min < to).map((c) => ({ ...c, at: inside(c.at), min: inside(c.min), max: inside(c.max) }))] }
  })

  const point = (ref: unknown, where: string): Point => {
    const text = typeof ref === 'string' ? ref.trim() : ''
    if ([...text].length === 1 && nodes.has(text)) return nodes.get(text)!
    const m = /^(.+?)\s*(?:\b(rise|fall|edge)\b|([↑↓↕]))\s*(\d*)(?:\s*(min|max))?$/i.exec(text)
    if (m) {
      const lane = names.findIndex((n) => n.toLowerCase() === m[1].trim().toLowerCase())
      if (lane < 0) return fail(`${where}：没有叫“${m[1]}”的信号`, `${where}: there is no signal “${m[1]}”`)
      const kind = m[3] ? { '↑': 'rise', '↓': 'fall', '↕': 'edge' }[m[3]]! : m[2].toLowerCase()
      const found = all[lane].filter((c) => kind === 'edge' || c.state === (kind === 'rise' ? '1' : '0'))
      const number = Number(m[4] || 1)
      const c = found[number - 1]
      if (!c) return fail(`${where}：“${m[1]}”只有 ${found.length} 个${{ rise: '上升沿', fall: '下降沿', edge: '变化' }[kind]}，没有第 ${number} 个`, `${where}: “${m[1]}” has only ${found.length} of them (${kind})`)
      return { x: m[5] ? c[m[5].toLowerCase() as 'min' | 'max'] : c.at, lane }
    }
    if (ref !== undefined && amount(ref)) return { x: placeOf(cellsIn(ref, scale, where), () => `${where}：${JSON.stringify(ref)} `), lane: null }
    return fail(ref === undefined ? `${where}：少了 from 或 to` : `${where}：找不到 ${JSON.stringify(ref)}。可以写 node 里的字母、"CLK rise 2" 或时刻 "12ns"`, ref === undefined ? `${where}: from or to is missing` : `${where}: ${JSON.stringify(ref)} is not there. Use a letter from node, "CLK rise 2" or a time like "12ns"`)
  }
  const listed = (key: 'timing' | 'highlight') => {
    const list = w[key] ?? []
    return Array.isArray(list) && list.every((x) => x && typeof x === 'object' && !Array.isArray(x)) ? list as Record<string, unknown>[] : fail(`${key} 要写成列表：${key}: [ { from: "a", to: "b" } ]`, `${key} has to be a list: ${key}: [ { from: "a", to: "b" } ]`)
  }
  const spans = listed('timing').map((x, i): Span => {
    const name = wordsOf(x.name).trim()
    const where = `timing ${name || i + 1}`
    const [a, b] = [point(x.from, where), point(x.to, where)]
    const limits = [x.min, x.typ, x.max].map((v) => ({ v, a: amount(v) }))
    const units = new Set(limits.flatMap(({ v, a }) => (v === undefined || v === null ? [] : [a ? a.unit || wordsOf(x.unit) || scale.unit : '?'])))
    const unit = units.size === 1 && !units.has('?') ? [...units][0] : ''
    const values = limits.map(({ v, a }) => (v === undefined || v === null ? '' : a && unit ? exact(a.value) : a && !a.unit ? exact(a.value) + (scale.unit && ' ' + scale.unit) : wordsOf(v))) as Span['values']
    const long = Math.abs(realOf(breaks, b.x) - realOf(breaks, a.x))
    // Where time has been left out, nobody can measure, unless it is said how much.
    const torn = !breaks.length && lanes.some((l, k) => (a.lane === null && b.lane === null || k === a.lane || k === b.lane) && l.gaps.some((g) => g > Math.min(a.x, b.x) && g < Math.max(a.x, b.x)))
    const drawn = scale.cycle && !torn ? `${tidy(long * scale.cycle)} ${scale.unit}` : ''
    let wrong = ''
    // Without a scale it is a sketch.
    if (drawn) {
      const limit = (k: 0 | 2) => { const { a } = limits[k]; return a && (!a.unit || a.unit.toLowerCase() === 'tck' || Object.hasOwn(SECONDS, a.unit.toLowerCase())) ? cellsIn(a.unit || !unit || unit === scale.unit ? limits[k].v : a.value + unit, scale, where) : null }
      const [least, most] = [limit(0), limit(2)]
      const both = (k: 0 | 2) => values[k] + (unit && ' ' + unit)
      if ((least ?? 0) >= 0 && (least !== null || most !== null) && b.x < a.x - 1e-6) wrong = tr(`图上是反的：to 比 from 早 ${drawn}`, `The wrong way round as drawn: to comes ${drawn} before from`)
      else if (least !== null && (b.x < a.x ? -long : long) < least - 1e-6) wrong = tr(`图上是 ${b.x < a.x ? '-' : ''}${drawn}，小于最小值 ${both(0)}`, `${b.x < a.x ? '-' : ''}${drawn} as drawn, less than the smallest value ${both(0)}`)
      else if (most !== null && long > most + 1e-6) wrong = tr(`图上是 ${drawn}，大于最大值 ${both(2)}`, `${drawn} as drawn, more than the largest value ${both(2)}`)
    }
    return { from: a, to: b, name, text: wordsOf(x.text), values, unit, drawn, wrong }
  })
  const bands = listed('highlight').map((x, i): Band => {
    const where = `highlight ${wordsOf(x.text) || i + 1}`
    return { from: point(x.from, where), to: x.to === undefined ? null : point(x.to, where), text: wordsOf(x.text), colour: /^[3-9]$/.test(String(x.color)) ? String(x.color) : '' }
  })
  // Only what is in the part that is shown, and no farther than that.
  const seen = bands.filter((b) => (b.to ? Math.max(b.from.x, b.to.x) > from && Math.min(b.from.x, b.to.x) < to : b.from.x >= from && b.from.x <= to))
    .map((b) => ({ ...b, from: { ...b.from, x: inside(b.from.x) }, to: b.to && { ...b.to, x: inside(b.to.x) } }))
  return { lanes, from, to, end, unit: scale.unit, cycle: scale.cycle, spans, bands: seen, nodes, breaks, zoom: part ? null : zoomOf(w, from, to, point) }
}

/** How long each `|` stands for. One that several signals have in the same cell is the same, however far their edges are shifted. */
function breaksOf(w: Wave, scale: Scale, gaps: number[]): Break[] {
  const skip = fieldOf(w, 'skip')
  if (skip === undefined) return []
  const places = gaps.filter((g) => g > 0).sort((a, b) => a - b).filter((g, i, all) => !i || g - all[i - 1] >= 0.5)
  const list = Array.isArray(skip) ? skip : [skip]
  if (!places.length) return fail('skip 是 wave 里的 | 省略了多久，可是没有一个信号的 wave 里有 |', 'skip says how much time is left out at |, but no wave has a |')
  if (list.length !== places.length) return fail(`波形里有 ${places.length} 处 |，skip 要写 ${places.length} 个时间，从左到右，现在是 ${list.length} 个`, `There are ${places.length} places with |, so skip needs ${places.length} times from left to right, not ${list.length}`)
  return places.map((at, i) => {
    const long = cellsIn(list[i], scale, 'skip')
    if (!(long > 0)) fail('skip 要写省略了多久，比如 "95ms"', 'skip is the time left out, such as "95ms"')
    return { at, skip: long, text: scale.cycle ? `${exact(long * scale.cycle)} ${scale.unit}` : tr(`${exact(long)} 格`, `${exact(long)} cells`) }
  })
}

/** What the spans of a diagram are called. */
export const namesOf = ({ timing }: Wave): Set<string> => new Set((Array.isArray(timing) ? timing : []).map((x) => String((x as { name?: unknown } | null)?.name ?? '')))

/** `zoom: [from, to]`: numbers are cells as in `hbounds`, everything else is said as in `timing`. */
function zoomOf(w: Wave, from: number, to: number, point: (ref: unknown, where: string) => Point): [number, number] | null {
  const zoom = fieldOf(w, 'zoom')
  if (zoom === undefined) return null
  if (!Array.isArray(zoom) || zoom.length !== 2) return fail('zoom 要写成 [从哪里, 到哪里]，比如 zoom: [2, 4] 或 zoom: ["76ns", "150ns"]', 'zoom is written [from, to], such as zoom: [2, 4] or zoom: ["76ns", "150ns"]')
  const [a, b] = zoom.map((v) => (typeof v === 'number' ? v : point(v, 'zoom').x))
  if (!(b > a)) return fail('zoom 的后一个要比前一个晚', 'The second of zoom has to be later than the first')
  const cut: [number, number] = [Math.max(from, a), Math.min(to, b)]
  if (!(cut[1] - cut[0] > 1e-6)) return fail(`zoom 要放大的那一段不在图里：图从第 ${exact(from)} 格到第 ${exact(to)} 格。不带单位的数是第几格，写时间要带单位，比如 "76ns"`, `What zoom asks for is not in the drawing, which goes from cell ${exact(from)} to ${exact(to)}. A number alone counts cells; a time has a unit, such as "76ns"`)
  return cut
}

/** What a diagram in real time shows that is not as its own limits have it. Chinese, as all that the checker says. */
export function timingIssues(w: Wave): WaveIssue[] {
  if (!isTimed(w)) return []
  const t = timeline(w)
  const lost = (w.edge ?? []).flatMap((e): WaveIssue[] => {
    const arrow = typeof e === 'string' ? e.trim().split(/\s+/)[0] : ''
    const c = [arrow.at(0), arrow.at(-1)].find((c) => c && !t.nodes.has(c) && lanesOf(w.signal!).some(({ lane }) => typeof lane.node === 'string' && lane.node.includes(c)))
    return c ? [{ level: 'error', near: arrow, text: `箭头 ${arrow} 用到的点 ${c} 在 node 里，但那个信号没有这么多个时刻，这支箭头不会画出来。写了 times 时，node 的每个字符对应一次变化` }] : []
  })
  if (t.from >= t.end && !t.lanes.some((x) => x.lane.freq !== undefined)) lost.push({ level: 'error', near: 'hbounds', text: `hbounds 从第 ${t.from} 格画起，波形到第 ${t.end} 格就结束了，图上什么变化也没有` })
  // The scale would go on as if nothing were missing.
  const gap = t.lanes.flatMap((l) => l.gaps).find((g) => g > t.from && g < t.to)
  if (gap !== undefined && !t.breaks.length && t.cycle && [w.head, w.foot].some((x) => x?.time)) lost.push({ level: 'warn', near: 'time', text: '时间刻度没有算上 | 省略掉的时间，它后面的时刻都不对。用 skip 写省略了多久，比如 skip: "95ms"；只是示意就去掉 time: true' })
  return [...lost, ...t.spans.flatMap((s): WaveIssue[] => (s.wrong ? [{ level: 'warn', near: s.name || 'timing', text: `${s.name || 'timing'}：${s.wrong}` }] : !isShown(s, t) ? [{ level: 'warn', near: s.name || 'timing', text: `${s.name || 'timing'} 不在 hbounds 显示的那一段里，图上和表里都没有它` }] : []))]
}
/** Whether something of a span is in the part that is drawn. */
export const isShown = ({ from, to }: { from: { x: number }; to: { x: number } }, t: { from: number; to: number }): boolean => {
  const [a, b] = [Math.min(from.x, to.x), Math.max(from.x, to.x)]
  return b > t.from + 1e-9 && a < t.to - 1e-9 || a >= t.from - 1e-9 && b <= t.to + 1e-9
}
