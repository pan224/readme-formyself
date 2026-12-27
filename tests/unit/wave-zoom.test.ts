import { describe, expect, it, vi } from 'vitest'
import { between, momentAt, type Plan } from '../../src/renderer/editor/wave-read'
import { readWave } from '../../src/renderer/editor/wave-source'
import { timeline, timingIssues } from '../../src/renderer/editor/wave-time'

vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: (s: string) => ({ width: s.length * 7 }) }) }) })
const { drawWave, planOf } = await import('../../src/renderer/editor/wave')
const plan = (code: string): Plan => planOf(code)!
const read = (code: string) => timeline(readWave(code))
const words = (svg: string) => [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/gs)].map((m) => m[1].replace(/<[^>]*>/g, ''))

let seed = Number(process.env.FUZZ_SEED ?? 23)
const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 11) % n }

const SPI = (more: string) => `{ signal: [{ name: "SCK", freq: "100MHz" }, { name: "DIN", wave: "x3=4x", times: ["12ns", "22ns", "32ns", "42ns"], data: ["A", "B", "C"] }, { name: "CS", wave: "10", times: ["5ns"] }], config: { cycle: "10ns", hbounds: [0, 8] }, head: { time: true }, ${more} }`

describe('A part of a timing diagram that is enlarged below it', () => {
  it('is said in cells, times, or by edges', () => {
    const zoom = (z: string, more = '') => read(SPI(`zoom: ${z}, ${more}`)).zoom?.map((x) => Number(x.toFixed(6)))
    expect(zoom('[1, 3.5]')).toEqual([1, 3.5])
    expect(zoom('["12ns", "0.03us"]')).toEqual([1.2, 3])
    expect(zoom('["DIN edge 1", "SCK rise 4"]')).toEqual([1.2, 3])
    // Only what is there can be enlarged.
    expect(zoom('[6, 99]')).toEqual([6, 8])
    expect(read('{ signal: [{ wave: "0101" }], config: { zoom: [1, 2] } }').zoom).toEqual([1, 2])
    expect(read(SPI('')).zoom).toBeNull()
  })
  it('says what is wrong with it', () => {
    const wrong = (z: string) => { try { read(SPI(`zoom: ${z}`)); return '' } catch (e) { return (e as Error).message } }
    expect(wrong('3')).toContain('[从哪里, 到哪里]')
    expect(wrong('[1]')).toContain('[从哪里, 到哪里]')
    expect(wrong('[3, 1]')).toContain('要比前一个晚')
    expect(wrong('[20, 30]')).toContain('不在图里')
    expect(wrong('["XX rise 1", 3]')).toContain('没有叫“XX”的信号')
  })
  it('has the frame above, its own finer scale, and what is measured in it', () => {
    const code = SPI('zoom: ["10ns", "24ns"], timing: [{ name: "tSU", from: "DIN edge 1", to: "SCK rise 3", min: 5 }, { name: "tW", from: "CS fall 1", to: "SCK rise 7" }]')
    const p = plan(code)
    const svg = drawWave(code)
    expect(svg.match(/w-frame/g)).toHaveLength(1)
    expect([p.zoom!.from, Number(p.zoom!.to.toFixed(6))]).toEqual([1, 2.4])
    // As wide as the whole one, and below it.
    expect(p.zoom!.cell * 1.4).toBeCloseTo(Math.max(480, p.cell * 8), 0)
    expect(p.zoom!.rows[0]).toBeGreaterThan(p.rows.at(-1)! + 20)
    // CS stands still there and nothing is said of it.
    expect(p.zoom!.lanes.map((l) => l.name)).toEqual(['SCK', 'DIN'])
    const said = words(svg)
    expect(said.filter((x) => x === 'SCK')).toHaveLength(2)
    expect(said.filter((x) => x === 'CS')).toHaveLength(1)
    expect(said).toContain('12')
    expect(said.filter((x) => x === 'tSU')).toHaveLength(2)
  })
})

describe('Time that is left out of a timing diagram', () => {
  const POLL = (more: string) => `{ signal: [{ name: "S", wave: "p..|.." }, { name: "R", wave: "0.1|.0" }], config: { cycle: "1ms" }, head: { time: true }, ${more} }`
  it('is counted by the scale, the cursor, and what is measured', () => {
    const code = POLL('skip: "95ms", timing: [{ name: "tD", from: "R rise 1", to: "R fall 1" }]')
    const p = plan(code)
    expect(p.breaks).toHaveLength(1)
    expect(p.breaks[0]).toMatchObject({ skip: 95, text: '95 ms' })
    expect(words(drawWave(code)).filter((x) => /^\d+(?: ms)?$/.test(x))).toEqual(['0', '1', '2', '3', '99', '100', '101 ms'])
    expect(between(p, 2, 5, 0.01)).toBe('Δ 98 ms')
    expect(between(p, 1, 2, 0.01)).toBe('Δ 1 ms')
    expect(momentAt(p.count, 2, 0.01)).toBe('2 ms')
    expect(read(code).spans[0].drawn).toBe('98 ms')
    expect(drawWave(code)).toContain('省略 95 ms')
  })
  it('is one break through all signals, wherever their edges are', () => {
    expect(read('{ signal: [{ wave: "0.|1." }, { wave: "0.|1.", shift: 0.4 }], config: { cycle: "1ms" }, skip: "3ms" }').breaks).toHaveLength(1)
    expect(read('{ signal: [{ wave: "0.|1.|0" }], config: { cycle: "1ms" }, skip: ["3ms", 7] }').breaks.map((b) => b.skip)).toEqual([3, 7])
  })
  it('makes times behind it the real ones', () => {
    const t = read('{ signal: [{ name: "a", wave: "0.|..." }, { name: "b", wave: "010", times: ["1ms", "98ms"] }], config: { cycle: "1ms" }, skip: "95ms" }')
    expect(t.lanes[1].changes.map((c) => c.at)).toEqual([0, 1, 3])
    expect(() => read('{ signal: [{ name: "a", wave: "0.|..." }, { name: "b", wave: "010", times: ["1ms", "50ms"] }], config: { cycle: "1ms" }, skip: "95ms" }')).toThrow('在省略掉的那一段里')
  })
  it('says what is wrong with it', () => {
    expect(() => read('{ signal: [{ wave: "01" }], skip: 3 }')).toThrow('没有一个信号的 wave 里有 |')
    expect(() => read('{ signal: [{ wave: "0|1|0" }], skip: 3 }')).toThrow('有 2 处 |')
    expect(() => read('{ signal: [{ wave: "0|1" }], skip: 0 }')).toThrow('省略了多久')
    // The scale would go on as if nothing were missing.
    const issues = (more: string, head = 'head: { time: true }') => timingIssues(readWave(`{ signal: [{ wave: "0.|1." }], config: { cycle: "1ms" }, ${head}, ${more} }`)).map((x) => x.text)
    expect(issues('')).toEqual([expect.stringContaining('skip')])
    expect(issues('skip: "9ms"')).toEqual([])
    expect(issues('', 'foot: {}')).toEqual([])
  })
})

describe('The scale of an enlarged part', () => {
  it('has as many places as its steps need', () => {
    const scales = (zoom: string, cycle = '5ns') => [...drawWave(`{ signal: [{ name: "CLK", wave: "p...." }], config: { cycle: "${cycle}" }, head: { time: true }, zoom: ${zoom} }`).matchAll(/<g class="muted">(.*?)<\/g>/gs)].map((m) => [...m[1].matchAll(/<tspan>(.*?)<\/tspan>/g)].map((x) => x[1]))
    expect(scales('["2.9ns", "5.1ns"]')).toEqual([['0', '5', '10', '15', '20', '25 ns'], ['3', '3.5', '4', '4.5', '5 ns']])
    for (const [zoom, cycle] of [['["5ns", "5.02ns"]', '5ns'], ['["20ns", "29ns"]', '8ns'], ['["1us", "1.7us"]', '1us']]) {
      const near = scales(zoom, cycle)[1]
      expect(new Set(near).size, zoom).toBe(near.length)
      const steps = near.map(parseFloat).map((v, i, all) => (i ? v - all[i - 1] : 0)).slice(1)
      for (const s of steps) expect(s).toBeCloseTo(steps[0], 9)
    }
  })
})

describe('Words in a timing diagram', () => {
  it('stand beside each other, and mostly where there is nothing else', () => {
    let free = 0
    let all = 0
    for (let round = 0; round < 300; round++) {
      const names = 'ABCDEFGH'
      let used = 0
      const lanes = Array.from({ length: 2 + random(3) }, (_v, i) => {
        const wave = Array.from({ length: 8 }, (_w, k) => (k && random(2) ? '.' : '01x=34'[random(6)])).join('')
        const node = [...wave].map((c, k) => (k && c !== '.' && used < 8 && random(3) === 0 ? names[used++] : '.')).join('')
        return { name: `s${i}`, wave, node, data: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'] }
      })
      const edge = Array.from({ length: Math.floor(used / 2) }, (_v, i) => `${names[2 * i]}~>${names[2 * i + 1]} ${['ok', 'wait', 'tCO'][random(3)]}`)
      const code = JSON.stringify({ signal: lanes, edge, ...(random(2) && { config: { cycle: '5ns' } }) })
      const svg = drawWave(code)
      const labels = [...svg.matchAll(/<g class="w-label([^"]*)"[^>]*>\s*<text([^>]*)>(.*?)<\/text>/gs)].map((m) => {
        const at = (k: string) => Number(new RegExp(`\\b${k}="([-\\d.]+)"`).exec(m[2])![1])
        const text = m[3].replace(/<[^>]*>/g, '')
        return { free: m[1].includes('w-free'), text, x: at('x'), y: at('y') }
      })
      all += labels.length
      const own = labels.filter((l) => l.free)
      free += own.length
      // Two that are free are not on each other either.
      for (const [i, a] of own.entries()) for (const b of own.slice(i + 1)) if (Math.abs(a.y - b.y) < 6) expect(Math.abs(a.x - b.x), code + JSON.stringify([a, b])).toBeGreaterThan(5)
    }
    // In real diagrams nearly all do; these are as full as can be.
    expect(free / all).toBeGreaterThan(0.5)
  })
})
