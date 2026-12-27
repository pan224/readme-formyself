/** Makes a timing diagram (`wave-time.ts`) of what a simulator has written. Pure. */
import { tr } from '../../shared/i18n'
import { clean, spell, UNITS } from '../../shared/time'
import type { VcdTrace, VcdView } from '../../shared/types'

export type Radix = 'hex' | 'dec' | 'signed' | 'bin'
const written = (seconds: number) => { const { value, unit } = spell(seconds); return value + unit }

/** What a value is called in its box. */
export function valueText(value: string, width: number, radix: Radix, real = false): string {
  // Nothing in front of the point is ever rounded.
  if (real) return String(clean(Number(value), Math.max(5, String(Math.trunc(Math.abs(Number(value)))).length + 1)))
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
  if (t.width !== 1 || t.real || changes.length < 4 || changes.some(([, v]) => !/[01]/.test(v))) return null
  const rises = changes.filter(([, v]) => v === '1').map(([x]) => x)
  const falls = changes.filter(([, v]) => v === '0').map(([x]) => x)
  // Whole units of time make single ones a little longer or shorter.
  const period = (rises.at(-1)! - rises[0]) / (rises.length - 1)
  const down = falls.filter((x) => x > rises[0])
  const pairs = Math.min(down.length, rises.length)
  const high = down.slice(0, pairs).reduce((sum, x, i) => sum + x - rises[i], 0) / pairs
  // Half a unit of time each for the edge and for where it is looked for.
  const little = Math.max(period * 0.01, Math.min(1.01, period * 0.02))
  // None is missing, at the beginning and the end neither.
  const even = (list: number[]) => list.every((x, i) => Math.abs(x - list[0] - i * period) < little) && list[0] - period < from + little && list.at(-1)! + period > to - little
  if (!(period > 0) || !(high > 0) || !even(rises) || !even(falls) || t.start !== (falls[0] < rises[0] ? '1' : '0')) return null
  return { period, rise: rises[0], duty: high / period }
}

/**
 * `remark` says where it comes from, in a line of its own that is not drawn. With `second` 0 nobody knows how long a unit of time is,
 * and cells are counted. `mark` is a moment that gets a line. `names`: for each signal that is a state what its values are called, by the value in decimal.
 */
export function waveFrom({ from, step, second, traces, clock, cells, moments }: VcdView, radix: Radix, remark = '', mark: number | null = null, names?: ReadonlyMap<number, ReadonlyMap<string, string>>): string {
  const cycle = spell(step * second)
  const size = UNITS.find(([u]) => u === cycle.unit)![1]
  const inUnit = (ticks: number, places?: number) => clean(second ? ticks * second / size : ticks / step, places)
  const long = (ticks: number) => (second ? `"${written(ticks * second)}"` : String(inUnit(ticks)))
  const rows = traces.map((t) => {
    const one = t.width === 1 && !t.real
    const parts: string[] = []
    const say = (wave: string, ...more: string[]) => { parts.push(`wave: "${wave}"`, ...more) }
    let own = clockIn(t, from, from + step * cells)
    if (own) {
      const { period, duty } = own
      const near = (a: number, b: number) => Math.abs(a - b) < period * 1e-4
      const late = ((own.rise - from) % period + period) % period
      const even = Math.abs(duty - 0.5) < 1e-3
      const starts = near(late, 0) || near(late, period)
      const plain = even && Math.abs(period - step) < step * 1e-4
      if (plain && starts) say('p'.padEnd(cells, '.'))
      else if (plain && near(late, period / 2)) say('n'.padEnd(cells, '.'))
      else if (!second) own = null
      else say('p', `freq: "${written(period * second)}"`, ...(starts ? [] : [`shift: ${long(late)}`]), ...(even ? [] : [`duty: ${clean(duty * 100, 5)}`]))
      if (own) return { t, parts }
    }
    // Its states, one after the other, without those that come out the same.
    const states = [{ at: 0, state: stateOf(t.start, one), value: t.start }]
    for (const [x, value] of t.changes) {
      const [state, last] = [stateOf(value, one), states.at(-1)!]
      if (state !== last.state || (state === '=' && value !== last.value)) states.push({ at: (x - from) / step, state, value })
    }
    const late = states.slice(1).map((s) => s.at)
    // Whether all changes are at the beginning of a cell, or of a half.
    const fits = (parts: number, shift = 0) => late.every((x, i) => {
      const [y, before] = [x, late[i - 1] ?? 0].map((v) => (v - shift) * parts)
      // Two of them can be so close together that there is one letter for both.
      return Math.abs(y - Math.round(y)) < 1e-3 && Math.round(y) > (i ? Math.round(before) : 0) && Math.round(y) < cells * parts
    })
    const letters = (parts: number, shift = 0) => {
      const out = Array.from({ length: cells * parts }, () => '.')
      states.forEach((s, i) => { out[i && Math.round((s.at - shift) * parts)] = s.state })
      return out.join('')
    }
    const shift = late.length > 1 ? late[0] % 1 : 0
    if (fits(1)) say(letters(1))
    else if (fits(2)) say(letters(2), 'ddr: true')
    else if (shift > 1e-3 && fits(1, shift)) say(letters(1, shift), `shift: ${long(shift * step)}`)
    else {
      const times = [7, 15].map((places) => late.map((x) => inUnit(x * step, places))).find((list) => list.every((x, i) => x > (list[i - 1] ?? 0)))
      say(states.map((s) => s.state).join(''), `times: [${times!.join(', ')}]`)
    }
    const called = names?.get(t.id)
    const data = states.filter((s) => s.state === '=').map((s) => (called && /^[01]+$/.test(s.value) && called.get(String(BigInt('0b' + s.value)))) || valueText(s.value, t.width, radix, t.real))
    if (data.length) parts.push(`data: ${JSON.stringify(data).replaceAll('","', '", "')}`)
    return { t, parts }
  })
  rows.sort((a, b) => Number(b.t.id === clock) - Number(a.t.id === clock))
  const titles = rows.map(({ t }) => JSON.stringify(t.name) + ',')
  const wide = Math.max(...titles.map((n) => n.length))
  // How long it is can be seen from a signal with a letter for each cell, unless one with times goes on for longer.
  const has = (key: string) => (row: { parts: string[] }) => row.parts[1]?.startsWith(key) ?? false
  const bounds = rows.some(has('times')) || rows.every(has('freq')) ? `hbounds: [0, ${cells}]` : ''
  const config = [second && `cycle: "${cycle.value}${cycle.unit}"`, bounds].filter(Boolean).join(', ')
  const lines = [...moments.map(({ at, kind }) => `{ from: ${long(at - from)}, text: "${kind === 'trigger' ? tr('触发', 'Trigger') : tr('不连续', 'Pause')}" }`), ...(mark === null ? [] : [`{ from: ${(mark - from) / step * (second ? cycle.value : 1)} }`])]
  return `${remark && `// ${remark}\n`}{ signal: [\n${rows.map(({ parts }, i) => `  { name: ${titles[i].padEnd(wide)} ${parts.join(', ')} }`).join(',\n')}\n]${lines.length ? `, highlight: [${lines.join(', ')}]` : ''}${config && `, config: { ${config} }`}, head: { ${second ? 'time: true' : 'tick: 0'} } }`
}
