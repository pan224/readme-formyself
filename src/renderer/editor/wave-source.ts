/** What a code block `wavedrom` says: WaveJSON, as WaveDrom reads it. Pure, so that the checker has it too. */
import JSON5 from 'json5'
import { tr } from '../../shared/i18n'

type Bag = Record<string, unknown>
export interface Lane extends Bag { name?: unknown; wave?: string | unknown[] }
/** `depth`: how far the groups around it move its name to the right, in pixels. */
export interface PlacedLane { lane: Lane; depth: number }
export interface Wave extends Bag { signal?: unknown[]; assign?: unknown[]; reg?: Bag[]; config?: Bag; head?: Bag; foot?: Bag; edge?: unknown[] }

const isBag = (x: unknown): x is Bag => !!x && typeof x === 'object' && !Array.isArray(x)

/** The signals in the order in which they are drawn. A group is a list, with its name first. */
export function lanesOf(signal: unknown[], depth = 0): PlacedLane[] {
  const inner = depth + (/^(?:string|number)$/.test(typeof signal[0]) ? 25 : 10)
  return signal.flatMap((x) => (Array.isArray(x) ? lanesOf(x, inner) : isBag(x) ? [{ lane: x as Lane, depth: inner }] : []))
}
const numberOr = (x: unknown, other: number) => (typeof x === 'number' && Number.isFinite(x) ? x : other)

/** More than anybody can look at, and enough to make the window stand still. */
const MOST_BRICKS = 60_000
const MOST_BITS = 4096

/** Throws an error with a message for the author. */
export function readWave(code: string): Wave {
  let wave: unknown
  try { wave = JSON5.parse(code) } catch (e) { throw new Error(whatIsWrong(e as SyntaxError & { lineNumber?: number; columnNumber?: number }, code)) }
  const fail = (zh: string, en: string): never => { throw new Error(tr(zh, en)) }
  if (!isBag(wave)) return fail('最外面要有一对花括号：{ signal: [ … ] }', 'It has to be in braces: { signal: [ … ] }')
  const w = wave as Wave
  for (const key of ['config', 'head', 'foot'] as const) if (w[key] !== undefined && !isBag(w[key])) return fail(`${key} 后面要写花括号`, `${key} has to be followed by braces`)
  if (w.signal !== undefined) {
    if (!Array.isArray(w.signal)) return fail('signal 后面要写方括号：signal: [ … ]', 'signal has to be a list: signal: [ … ]')
    const wide = Math.max(1, Math.min(100, Number(w.config?.hscale) || 1))
    let bricks = 0
    for (const { lane } of lanesOf(w.signal)) {
      // A list is a curve, drawn as a path.
      if (lane.wave !== undefined && typeof lane.wave !== 'string' && !Array.isArray(lane.wave)) return fail('wave 要写在引号里：wave: "p..."', 'wave has to be in quotes: wave: "p..."')
      for (const key of ['period', 'phase'] as const) {
        if (lane[key] === undefined) continue
        lane[key] = typeof lane[key] === 'string' ? parseFloat(lane[key]) : lane[key]
        if (!Number.isFinite(lane[key])) return fail(`${key} 要写一个数`, `${key} has to be a number`)
      }
      if (Number(lane.period ?? 1) < 0) return fail('period 不能是负数', 'period cannot be negative')
      bricks += (lane.wave?.length ?? 0) * 2 * wide * Number(lane.period ?? 1) + Math.abs(Number(lane.phase ?? 0)) * 2
    }
    const bounds = w.config?.hbounds
    if (Array.isArray(bounds)) bricks += Math.abs(numberOr(bounds[0], 0)) * 2
    if (bricks > MOST_BRICKS) return fail('这张图太长了，画不下', 'This diagram is too long to be drawn')
    if (!lanesOf(w.signal).length) return fail('signal 里还没有信号', 'There are no signals yet')
  } else if (w.assign !== undefined) {
    if (!Array.isArray(w.assign)) return fail('assign 后面要写方括号：assign: [ … ]', 'assign has to be a list: assign: [ … ]')
  } else if (w.reg !== undefined) {
    if (!Array.isArray(w.reg) || !w.reg.length || !w.reg.every(isBag)) return fail('reg 后面要写字段的列表：reg: [ { bits: 8, name: "DATA" } ]', 'reg has to be a list of fields: reg: [ { bits: 8, name: "DATA" } ]')
    if (!w.reg.every((f) => Number.isInteger(f.bits) && Number(f.bits) > 0)) return fail('每个字段都要写位数：bits: 8', 'Each field needs its number of bits: bits: 8')
    if (Math.max(w.reg.reduce((sum, f) => sum + Number(f.bits), 0), numberOr(w.config?.bits, 0), numberOr(w.config?.lanes, 1) * 16) > MOST_BITS) return fail('位数太多了，画不下', 'There are too many bits to be drawn')
  } else return fail('里面要有 signal（时序图）、reg（寄存器）或 assign（逻辑电路）', 'It needs signal (timing), reg (register) or assign (logic)')
  return w
}

function whatIsWrong(e: SyntaxError & { lineNumber?: number; columnNumber?: number }, code: string): string {
  const { lineNumber: line, columnNumber: column } = e
  if (/end of input/.test(e.message)) return tr('还没有写完：少了 } 或 ]', 'Unfinished: a } or ] is missing')
  const sign = /invalid character '(.*?)' at/.exec(e.message)?.[1]
  if (sign === undefined || !line) return e.message
  const wide = '，：；“”‘’【】｛｝（）'.includes(sign)
  // What is missing is mostly a comma at the end of the line before.
  const before = code.split('\n')[line - 1]?.slice(0, (column ?? 1) - 1).trim() === '' && line > 1 && /[{[:"']/.test(sign)
  return tr(`第 ${line} 行第 ${column} 列的 ${sign} 读不懂`, `Line ${line}, column ${column}: ${sign} is not expected here`) +
    (wide ? tr('：要用英文标点', ': use the signs of an English keyboard') : before ? tr('：上一行末尾可能少了逗号', ': a comma may be missing at the end of the line before') : '')
}

const DATA = /[=2-9]/
/** Of a letter, in parts of the size of the text. */
const wide = (text: string) => [...text].reduce((sum, c) => sum + (/[⺀-￯]/.test(c) ? 1 : /[A-Z@%&MWmw_]/.test(c) ? 0.68 : /[ilI.,:;'|!()[\]]/.test(c) ? 0.3 : 0.55), 0)

export interface WaveIssue { level: 'error' | 'warn'; text: string; /** Words that stand where it is. */ near: string }

const KNOWN = { signal: /^(?:name|wave|data|node|period|phase|over|under|freq|duty|shift|ddr|times)$/, timing: /^(?:from|to|name|text|min|typ|max|unit)$/, highlight: /^(?:from|to|text|color)$/ }

/** What is drawn but hardly as it was meant. `timed`: in real time, where a box takes the room it needs. */
export function waveIssues(w: Wave, timed = false): WaveIssue[] {
  if (!w.signal) return []
  const out: WaveIssue[] = []
  const nodes = new Set<string>()
  const scale = Math.max(1, Math.round(Number(w.config?.hscale) || 1)) * ({ narrow: 0.5, narrower: 0.25, narrowerer: 0.125 }[String(w.config?.skin)] ?? 1)
  for (const [key, known] of Object.entries(KNOWN)) {
    const all = key === 'signal' ? lanesOf(w.signal).map((x) => x.lane) : Array.isArray(w[key]) ? w[key].filter(isBag) : []
    const odd = all.flatMap((x) => Object.keys(x)).find((k) => !known.test(k))
    if (odd) out.push({ level: 'warn', near: odd, text: `${key} 里没有 ${odd} 这个字段，写了不起作用` })
  }
  for (const { lane } of lanesOf(w.signal)) {
    if (typeof lane.node === 'string') for (const c of lane.node) if (c !== '.') nodes.add(c)
    const wave = typeof lane.wave === 'string' ? lane.wave : ''
    const name = typeof lane.name === 'string' ? lane.name : wave
    const odd = [...wave].find((c, i) => !/[pnPNhlHL01xzud=2-9.|<>]/.test(c) || !i && /[.|]/.test(c))
    if (odd) out.push({ level: 'error', near: wave, text: /[.|]/.test(odd) ? `信号“${name}”的 wave 不能用 ${odd} 开头，它是接着前一格画` : `信号“${name}”的 wave 里没有 ${odd} 这种波形，会画成未知（x）` })
    const data = typeof lane.data === 'string' ? lane.data.trim().split(/\s+/).filter(Boolean) : Array.isArray(lane.data) ? lane.data : []
    // One box, from its sign to the next one.
    const boxes = [...wave.matchAll(/([^.|<>])([.|]*)/g)].filter((m) => DATA.test(m[1])).map((m) => m[2].length + 1)
    if (data.length > boxes.length) out.push({ level: 'warn', near: wave, text: `信号“${name}”有 ${data.length} 个 data，wave 里只有 ${boxes.length} 个数据格（= 或 2–9），多的不显示` })
    if (timed || /[<>]/.test(wave)) continue
    const room = Number(lane.period ?? 1) * scale * 40
    const long = data.findIndex((d, i) => typeof d === 'string' && boxes[i] && wide(d.replace(/<[^>]*>/g, '')) * SMALLEST > boxes[i] * room)
    if (long >= 0) out.push({ level: 'warn', near: wave, text: `“${String(data[long])}”比它的格子宽，写不下：config 里加大 hscale，或在 wave 里用 . 把这一格拉长` })
  }
  const bounds = Array.isArray(w.config?.hbounds) ? w.config.hbounds.map(Number) : []
  // In real time signals go on to the edge by themselves.
  const cells = timed ? 0 : Math.ceil(Math.max(0, ...lanesOf(w.signal).map(({ lane }) => (typeof lane.wave === 'string' ? lane.wave.replace(/[<>]/g, '').length * (Number(lane.period ?? 1) || 1) - (Number(lane.phase ?? 0) || 0) : 0))))
  const near = 'hbounds'
  if (bounds.length && !(bounds[1] > bounds[0])) out.push({ level: 'error', near, text: 'hbounds 要写成 [从第几格, 到第几格]，后一个要大一些' })
  else if (cells && bounds[0] >= cells) out.push({ level: 'error', near, text: `hbounds 从第 ${bounds[0]} 格画起，波形一共只有 ${cells} 格，图上什么也没有` })
  else if (cells && bounds[1] > cells) out.push({ level: 'warn', near, text: `hbounds 画到第 ${bounds[1]} 格，波形一共只有 ${cells} 格，后面是空的` })
  for (const e of w.edge ?? []) {
    const arrow = typeof e === 'string' ? e.trim().split(/\s+/)[0] : ''
    const lost = [arrow.at(0), arrow.at(-1)].find((c) => c && !nodes.has(c))
    if (lost) out.push({ level: 'error', near: arrow, text: `箭头 ${arrow} 用到的点 ${lost} 不在任何信号的 node 里，这支箭头不会画出来` })
    else if (arrow && !ARROWS.has(arrow.slice(1, -1))) out.push({ level: 'warn', near: arrow, text: `没有 ${arrow.slice(1, -1)} 这种箭头，常用的是 ~>、-|>、->、<->` })
  }
  return out
}
const ARROWS = new Set(['-', '~', '-~', '~-', '-|', '|-', '-|-', '->', '~>', '-~>', '~->', '-|>', '|->', '-|->', '<->', '<~>', '<-~>', '<-|>', '<-|->', '+'])

/** Sizes of the letters in the drawing. Those of a box shrink to the smaller one before they stick out. */
export const LETTERS = 13
export const SMALLEST = 9

/** What the diagram is about, for the list beside the outline. */
export function aboutWave(code: string): string {
  let w: Wave
  try { w = readWave(code) } catch { return '' }
  const plain = (x: unknown): string => (Array.isArray(x) ? x.slice(1).map(plain).join('') : typeof x === 'string' || typeof x === 'number' ? String(x).replace(/<\/?\w+>/g, '') : '')
  const title = plain(w.head?.text) || plain(w.foot?.text)
  if (title) return title
  const names = w.signal ? lanesOf(w.signal).map((x) => plain(x.lane.name)) : w.reg ? w.reg.map((f) => plain(f.name)) : (w.assign ?? []).map((x) => (Array.isArray(x) ? String(x[0]) : ''))
  return names.map((x) => x.trim()).filter(Boolean).slice(0, 4).join(tr('、', ', '))
}
