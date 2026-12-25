/** Makes a timing diagram (`wave-time.ts`) of what a simulator has written. Pure. */
import type { VcdTrace, VcdView } from '../../shared/types'

export type Radix = 'hex' | 'dec' | 'signed' | 'bin'
const UNITS: [string, number][] = [['s', 1], ['ms', 1e-3], ['us', 1e-6], ['ns', 1e-9], ['ps', 1e-12], ['fs', 1e-15]]
/** Without the noise of the last places. */
const clean = (v: number, places = 7) => Number(v.toPrecision(places))
/** A length of time in the unit in which it is one or more. */
export function spell(seconds: number, places = 7): { value: number; unit: string } {
  const [unit, size] = UNITS.find(([, u]) => Math.abs(seconds) >= u * 0.99999) ?? UNITS.at(-1)!
  return { value: clean(seconds / size, places), unit }
}
const written = (seconds: number) => { const { value, unit } = spell(seconds); return value + unit }

/** What a value is called in its box. */
export function valueText(value: string, width: number, radix: Radix, real = false): string {
  if (real) return String(clean(Number(value), 5))
  // What is left out in front is 0, or goes on as it begins.
  const bits = value.padStart(width, /^[xz]/.test(value) ? value[0] : '0')
  if (radix === 'bin') return bits
  if (radix !== 'hex' && /^[01]+$/.test(bits)) {
    const n = BigInt('0b' + bits)
    return String(radix === 'signed' && bits[0] === '1' && width > 1 ? n - (1n << BigInt(width)) : n)
  }
  return bits.padStart(Math.ceil(bits.length / 4) * 4, /^[xz]/.test(bits) ? bits[0] : '0').replace(/.{4}/g, (four) => (/^[01]+$/.test(four) ? parseInt(four, 2).toString(16).toUpperCase() : /^z+$/.test(four) ? 'z' : 'x'))
}

const stateOf = (v: string, one: boolean): string => {
  if (one) return /[01z]/.test(v) ? v : v === 'h' ? '1' : v === 'l' ? '0' : 'x'
  return /^z+$/.test(v) ? 'z' : /^[xuw-]+$/.test(v) ? 'x' : '='
}

/** A clock goes on all the time: how long it takes, where it rises, and how much of it is high. */
function clockIn(t: VcdTrace, from: number, to: number): { period: number; rise: number; duty: number } | null {
  const { changes } = t
  if (t.width !== 1 || changes.length < 4 || changes.some(([, v]) => !/[01]/.test(v))) return null
  const rises = changes.filter(([, v]) => v === '1').map(([x]) => x)
  const falls = changes.filter(([, v]) => v === '0').map(([x]) => x)
  const period = rises[1] - rises[0]
  const high = (falls.find((x) => x > rises[0]) ?? 0) - rises[0]
  const little = period * 0.01
  // None is missing, at the beginning and the end neither.
  const even = (list: number[]) => list.every((x, i) => !i || Math.abs(x - list[i - 1] - period) < little) && list[0] - period < from + little && list.at(-1)! + period > to - little
  if (!(period > 0) || high <= 0 || !even(rises) || !even(falls) || t.start !== (falls[0] < rises[0] ? '1' : '0')) return null
  return { period, rise: rises[0], duty: high / period }
}

/** `remark` says where it comes from, in a line of its own that is not drawn. */
export function waveFrom({ from, step, second, traces, clock, cells }: VcdView, radix: Radix, remark = ''): string {
  const cycle = spell(step * second)
  const size = UNITS.find(([u]) => u === cycle.unit)![1]
  const inUnit = (ticks: number) => clean(ticks * second / size)
  const rows = traces.map((t) => {
    const one = t.width === 1 && !t.real
    const parts: string[] = []
    const say = (wave: string, ...more: string[]) => { parts.push(`wave: "${wave}"`, ...more) }
    const own = clockIn(t, from, from + step * cells)
    if (own) {
      const { period, duty } = own
      const near = (a: number, b: number) => Math.abs(a - b) < period * 1e-4
      const late = ((own.rise - from) % period + period) % period
      const even = Math.abs(duty - 0.5) < 1e-3
      const starts = near(late, 0) || near(late, period)
      const plain = even && Math.abs(period - step) < step * 1e-4
      if (plain && starts) say('p'.padEnd(cells, '.'))
      else if (plain && near(late, period / 2)) say('n'.padEnd(cells, '.'))
      else say('p', `freq: "${written(period * second)}"`, ...(starts ? [] : [`shift: "${written(late * second)}"`]), ...(even ? [] : [`duty: ${clean(duty * 100, 5)}`]))
      return { t, parts }
    }
    // Its states, one after the other, without those that come out the same.
    const states = [{ at: 0, state: stateOf(t.start, one), value: t.start }]
    for (const [x, value] of t.changes) {
      const [state, last] = [stateOf(value, one), states.at(-1)!]
      if (state !== last.state || (state === '=' && value !== last.value)) states.push({ at: (x - from) / step, state, value })
    }
    const late = states.slice(1).map((s) => s.at)
    // Whether all changes are at the beginning of a cell, or of a half.
    const fits = (parts: number, shift = 0) => late.every((x) => { const y = (x - shift) * parts; return Math.abs(y - Math.round(y)) < 1e-3 && Math.round(y) > 0 && Math.round(y) < cells * parts })
    const letters = (parts: number, shift = 0) => {
      const out = Array.from({ length: cells * parts }, () => '.')
      states.forEach((s, i) => { out[i && Math.round((s.at - shift) * parts)] = s.state })
      return out.join('')
    }
    const shift = late.length > 1 ? late[0] % 1 : 0
    if (fits(1)) say(letters(1))
    else if (fits(2)) say(letters(2), 'ddr: true')
    else if (shift > 1e-3 && fits(1, shift)) say(letters(1, shift), `shift: "${written(shift * step * second)}"`)
    else say(states.map((s) => s.state).join(''), `times: [${late.map((x) => inUnit(x * step)).join(', ')}]`)
    const data = states.filter((s) => s.state === '=').map((s) => valueText(s.value, t.width, radix, t.real))
    if (data.length) parts.push(`data: ${JSON.stringify(data).replaceAll('","', '", "')}`)
    return { t, parts }
  })
  rows.sort((a, b) => Number(b.t.id === clock) - Number(a.t.id === clock))
  const names = rows.map(({ t }) => JSON.stringify(t.name) + ',')
  const wide = Math.max(...names.map((n) => n.length))
  // How long it is can be seen from a signal with a letter for each cell, unless one with times goes on for longer.
  const has = (key: string) => (row: { parts: string[] }) => row.parts[1]?.startsWith(key) ?? false
  const bounds = rows.some(has('times')) || rows.every(has('freq')) ? `, hbounds: [0, ${cells}]` : ''
  return `${remark && `// ${remark}\n`}{ signal: [\n${rows.map(({ parts }, i) => `  { name: ${names[i].padEnd(wide)} ${parts.join(', ')} }`).join(',\n')}\n], config: { cycle: "${cycle.value}${cycle.unit}"${bounds} }, head: { time: true } }`
}
