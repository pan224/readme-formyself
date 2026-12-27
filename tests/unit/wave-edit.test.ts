import JSON5 from 'json5'
import { describe, expect, it, vi } from 'vitest'
import { addTo, setField } from '../../src/renderer/editor/wave-edit'
import { measured, type Plan, seenAt, spanFor, spotAt, zoomFor } from '../../src/renderer/editor/wave-read'
import { readWave } from '../../src/renderer/editor/wave-source'
import { namesOf, timeline } from '../../src/renderer/editor/wave-time'

vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: (s: string) => ({ width: s.length * 7 }) }) }) })
const { drawWave, planOf } = await import('../../src/renderer/editor/wave')

let seed = Number(process.env.FUZZ_SEED ?? 11)
const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 11) % n }
const pick = <T>(list: readonly T[]): T => list[random(list.length)]

describe('A field that is put into a timing diagram', () => {
  const code = `// asset/a.vcd，从 5 ns 起
{ signal: [
    { name: "a, b }", wave: "01" }, // 逗号, 括号 }
    { name: 'c\\'', wave: "p." } /* zoom: 1 */
  ],
  config: { cycle: "5ns" } // 完
}
`
  it('stands behind the last one, and all else stays', () => {
    expect(setField(code, 'zoom', '[1, 2]')).toBe(code.replace('"5ns" } // 完', '"5ns" }, // 完\n  zoom: [1, 2]'))
    expect(addTo(code, 'timing', '{ from: 1, to: 2 }')).toBe(code.replace('"5ns" } // 完', '"5ns" }, // 完\n  timing: [\n    { from: 1, to: 2 }\n  ]'))
    expect(setField('{signal:[{wave:"01"}],}', 'zoom', '[0, 1]')).toBe('{signal:[{wave:"01"}],\n  zoom: [0, 1]}')
    expect(setField('{}', 'zoom', '[0, 1]')).toBe('{\n  zoom: [0, 1]}')
  })
  it('takes the place of the one that is there', () => {
    expect(setField('{ "zoom" : [1,\n 2], signal: [] }', 'zoom', '[3, 4]')).toBe('{ "zoom" : [3, 4], signal: [] }')
    expect(setField('{ signal: [], config: { zoom: ["1ns", "2ns"], hscale: 2 } }', 'zoom', '[3, 4]')).toBe('{ signal: [], config: { zoom: [3, 4], hscale: 2 } }')
  })
  it('goes on with a list as it is written', () => {
    expect(addTo('{ timing: [\n      { a: 1 }, // eins\n      { b: 2 } // zwei\n  ] }', 'timing', '{ c: 3 }')).toBe('{ timing: [\n      { a: 1 }, // eins\n      { b: 2 }, // zwei\n      { c: 3 }\n  ] }')
    expect(addTo('{ timing: [{ a: 1 }, { b: 2 }] }', 'timing', '{ c: 3 }')).toBe('{ timing: [{ a: 1 }, { b: 2 }, { c: 3 }] }')
    expect(addTo('{ timing: [{ a: 1 },] }', 'timing', '{ c: 3 }')).toBe('{ timing: [{ a: 1 }, { c: 3 }] }')
    expect(addTo('{ timing: [] }', 'timing', '{ c: 3 }')).toBe('{ timing: [{ c: 3 }] }')
  })
  it('is there afterwards whatever the text looks like', () => {
    const space = () => pick(['', ' ', '\n', '\n  ', ' // , } ]\n', ' /* [ { " */ '])
    const value = (depth: number): string => {
      const kind = random(depth > 2 ? 4 : 6)
      if (kind < 4) return [`"${pick(['x', '\\"', "'", '}', '//', ','])}"`, String(random(99) / 10), "'it\\'s'", 'true'][kind]
      const [open, close] = kind === 4 ? '{}' : '[]'
      const parts = Array.from({ length: random(4) }, (_v, i) => (open === '{' ? `${pick([`k${i}`, `"k${i}"`, `'k ${i}'`])}${space()}:${space()}` : '') + value(depth + 1))
      return open + space() + parts.join(space() + ',' + space()) + (parts.length && random(3) === 0 ? space() + ',' : '') + space() + close
    }
    for (let i = 0; i < 2000; i++) {
      const text = `${space()}{${space()}k9: ${value(0)}${space()}${pick([',', ''])}${space()}}${space()}`
      const before = JSON5.parse(text) as Record<string, unknown>
      expect(JSON5.parse(setField(text, 'zoom', '[1, 2]')), text).toEqual({ ...before, zoom: [1, 2] })
      const twice = addTo(addTo(text, 'timing', '{ a: 1 }'), 'timing', '{ b: 2 }')
      expect(JSON5.parse(twice), text).toEqual({ ...before, timing: [{ a: 1 }, { b: 2 }] })
      for (const comment of text.match(/\/\/ .*|\/\* .*?\*\//g) ?? []) expect(twice).toContain(comment)
    }
  })
})

describe('What has been measured on a timing diagram', () => {
  const plan = (code: string): Plan => planOf(code)!
  const code = '{ signal: [{ name: "CLK", freq: "200MHz" }, { name: "DIN", times: ["3.2ns", "14ns"], wave: "x=x", data: ["D0"] }, { name: "Q", wave: "0.1.0.", shift: ["0.8ns", "2ns"] }], config: { cycle: "5ns" } }'
  it('is said by the edges between which it is', () => {
    const p = plan(code)
    const [din, clk] = [spotAt(p, 0.64, 1), spotAt(p, 1, 0)]
    expect(measured(p, din, clk, 0.01)).toBe('DIN D0 → CLK ↑：1.8 ns')
    expect(measured(p, clk, din, 0.01)).toBe('DIN D0 → CLK ↑：1.8 ns')
    expect(measured(p, clk, null, 0.01)).toBe('CLK ↑：5 ns')
    expect(measured(p, spotAt(p, 0.3, 1), clk, 0.01)).toBe('1.5 ns → CLK ↑：3.5 ns')
    // The one at which the mouse is, of two at the same moment.
    const both = plan('{ signal: [{ name: "a", wave: "01" }, { name: "b", wave: "10" }] }')
    expect([0, 1, -1].map((row) => spotAt(both, 1, row).edge?.name)).toEqual(['a', 'b', 'a'])
    expect(measured(both, spotAt(both, 0, 0), spotAt(both, 1, 1), 0.01)).toBe('0 格 → b ↓：1 格')
  })
  it('becomes a line of `timing` that means the same, also where edges are uncertain', () => {
    const p = plan(code)
    expect(spanFor(p, spotAt(p, 0.64, 1), spotAt(p, 1, 0), 0.01, new Set())).toBe('{ from: "DIN edge 1", to: "CLK rise 2" }')
    expect(spanFor(p, spotAt(p, 2.4, 2), spotAt(p, 2.16, 2), 0.01, new Set())).toBe('{ from: "Q rise 1 min", to: "Q rise 1 max" }')
    const cells = plan('{ signal: [{ name: "a", wave: "01" }, { name: "A", wave: "10" }] }')
    expect(spanFor(cells, spotAt(cells, 0.25, 0), spotAt(cells, 1, 0), 0.01, new Set(['t1', 't2']))).toBe('{ name: "t3", from: 0.25, to: 1 }')
  })
  it('leads to the same moments again, in every diagram', () => {
    for (let round = 0; round < 400; round++) {
      const timed = random(2) === 0
      const lanes = Array.from({ length: 1 + random(3) }, (_v, i) => ({
        name: pick(['clk', 'a b', `s${i}`, 'x[7:0]', '数据']), wave: Array.from({ length: 3 + random(6) }, (_w, k) => (k && random(3) === 0 ? '.' : pick([...'01xz=3p']))).join('').replace(/(?<=.)p/g, '.'),
        ...(timed && random(2) && { shift: pick([0.2, [0.1, 0.3], '1ns', ['1ns', '2ns', '3ns']]) })
      }))
      const text = JSON5.stringify({ signal: lanes, ...(timed && { config: { cycle: '10ns' } }) })
      const p = plan(text)
      const moments = p.lanes.flatMap((l, i) => l.changes.slice(1).filter((c) => c.state && c.at > p.from).flatMap((c) => [c.min, c.at, c.max].map((t) => [t, i] as const)))
      if (moments.length < 2) continue
      const [a, b] = [pick(moments), random(3) ? pick(moments) : [p.from + random(100) / 100, 0] as const]
      if (Math.abs(a[0] - b[0]) < 0.02) continue
      const spots = [a, b].map(([t, row]) => spotAt(p, t, row))
      const next = addTo(text, 'timing', spanFor(p, spots[0], spots[1], 0.002, namesOf(readWave(text))))
      const [span] = timeline(readWave(next)).spans
      expect([span.from.x, span.to.x].map((x) => Number(x.toFixed(2))), next).toEqual([a[0], b[0]].sort((x, y) => x - y).map((x) => Number(x.toFixed(2))))
      const near = timeline(readWave(setField(text, 'zoom', zoomFor(p, a[0], b[0])))).zoom!
      expect(near[0], next).toBeLessThanOrEqual(span.from.x + 0.01)
      expect(near[1], next).toBeGreaterThanOrEqual(span.to.x - 0.01)
      expect(near[1] - near[0]).toBeLessThan((span.to.x - span.from.x) * 1.2 + 0.03)
      expect(drawWave(setField(next, 'zoom', zoomFor(p, a[0], b[0])))).toContain('w-frame')
    }
  })
  it('is seen in the drawing itself where it can be', () => {
    const p = plan('{ signal: [{ name: "a", wave: "01x=z", data: ["一二三四五六七八九十"] }], config: { cycle: "1ns" } }')
    const at = (t: number) => seenAt(p, p.lanes[0], t)
    expect(at(0.5)).toEqual({ height: 10 })
    expect(at(1.5)).toEqual({ height: -10 })
    expect(at(1)).toEqual({ height: 0 })
    expect(at(2.5)).toEqual({ height: 0 })
    expect(at(4.5)).toEqual({ height: 0 })
    expect(at(3.5)).toMatchObject({ from: 3, to: 4, words: '一二三四五六七八九十' })
  })
})
