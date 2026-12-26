import { describe, expect, it, vi } from 'vitest'
import { between, countOf, momentAt, nearest, type Plan, rounded, valueAt } from '../../src/renderer/editor/wave-read'
import { readWave } from '../../src/renderer/editor/wave-source'
import { timeline } from '../../src/renderer/editor/wave-time'

// Nothing is shown here, so letters are as wide as they like.
vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: (s: string) => ({ width: s.length * 7 }) }) }) })
const { planOf } = await import('../../src/renderer/editor/wave')
const plan = (w: object): Plan => planOf(JSON.stringify(w))!

let seed = Number(process.env.FUZZ_SEED ?? 5)
const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 11) % n }

describe('What a timing diagram says at a moment', () => {
  it('is what the letters say', () => {
    const p = plan({ signal: [{ name: 'clk', wave: 'p...' }, { name: 'd', wave: 'x3.4', data: ['A', 'B'] }, { name: 'z', wave: '0zud' }] })
    const at = (t: number) => p.lanes.map((l) => valueAt(l, t))
    expect(at(0.2)).toEqual(['1', 'X', '0'])
    expect(at(1.6)).toEqual(['0', 'A', 'Z'])
    expect(at(2.6)).toEqual(['0', 'A', '弱 1'])
    expect(at(3)).toEqual(['0 → 1', 'A → B', '弱 1 → 弱 0'])
    expect(p.rows).toEqual([15, 45, 75].map((y) => y + p.rows[0] - 15))
    expect(p.cell).toBe(40)
  })
  it('is the same as in real time, for every half of a cell', () => {
    for (let round = 0; round < 300; round++) {
      const lanes = Array.from({ length: 1 + random(3) }, () => {
        const wave = Array.from({ length: 2 + random(9) }, (_v, i) => (i && random(3) === 0 ? '.' : 'pn01xzud=345hl'[random(14)])).join('')
        return { wave, data: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'], ...(random(3) === 0 && { period: 1 + random(3) }), ...(random(3) === 0 && { phase: random(4) / 2 }) }
      })
      const own = plan({ signal: lanes })
      const timed = timeline(readWave(JSON.stringify({ signal: lanes })))
      lanes.forEach((l, i) => {
        const end = l.wave.length * (l.period ?? 1) - (l.phase ?? 0)
        for (let t = 0.25; t < end; t += 0.5) expect(valueAt(own.lanes[i], t), JSON.stringify([l, t])).toBe(valueAt(timed.lanes[i], t))
        expect(valueAt(own.lanes[i], end + 0.25)).toBe('')
      })
    }
  })
  it('counts as the numbers above it do', () => {
    const p = plan({ signal: [{ wave: 'p........' }, { wave: '01.0.1...' }], config: { hbounds: [2, 7], hscale: 2 }, head: { tick: '0 5' } })
    expect([p.from, p.cell]).toEqual([2, 80])
    expect(momentAt(p.count, 3.5, p.from, 0.02)).toBe('17.5')
    expect(between(p, 3, 5.5, 0.02)).toBe('Δ 12.5')
    expect(momentAt(countOf(1, 0), 2, 0, 0.02)).toBe('3')
    expect(momentAt(countOf(undefined, 2), 4.5, 2, 0.02)).toBe('2.5 格')
  })
  it('is in doubt between the earliest and the latest edge', () => {
    const p = plan({ signal: [{ name: 'q', wave: '=.=.', shift: ['1ns', '3ns'], data: ['A', 'B'] }], config: { cycle: '5ns' } })
    expect([2.1, 2.3, 2.6, 2.7].map((t) => valueAt(p.lanes[0], t))).toEqual(['A', 'A / B', 'B', 'B'])
    expect(nearest(p, 2.22, 0, 0.1)).toBeCloseTo(2.2)
    expect(nearest(p, 2.4, 0, 0.1)).toBeCloseTo(2.4)
    expect(nearest(p, 1.5, 0, 0.1)).toBeNull()
  })
  it('has no more places than can be seen, but edges are exact', () => {
    const c = countOf(undefined, 0, 5, 'ns')
    expect(momentAt(c, rounded(c, 2.91234, 0.0135), 0, 0.0135)).toBe('14.6 ns')
    expect(momentAt(c, 1 / 3, 0, 0.0135)).toBe('1.667 ns')
  })
  it('is not measured where time has been left out', () => {
    const p = plan({ signal: [{ wave: 'p..|...' }, { wave: '0.1|.0.' }] })
    expect(between(p, 1, 3, 0.02)).toBe('Δ 2 格')
    expect(between(p, 1, 5, 0.02)).toBe('Δ 中间有省略')
  })
  it('is nothing for what has no time', () => {
    expect(planOf('{ reg: [{ bits: 8, name: "A" }] }')).toBeNull()
  })
})
