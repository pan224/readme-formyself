import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: (s: string) => ({ width: s.length * 7 }) }) }) })
const { drawWave } = await import('../../src/renderer/editor/wave')

let seed = Number(process.env.FUZZ_SEED ?? 3)
const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 11) % n }
type Dot = [number, number]
const dots = (d: string): Dot[] => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
const far = (a: Dot, b: Dot) => Math.hypot(a[0] - b[0], a[1] - b[1])
/** The last stretch of a line as it is seen: some points on it, from its end back. */
function along(d: string): Dot[] {
  const all = dots(d)
  const [a, b, c, e] = all.slice(-4)
  if (d.includes('C')) return Array.from({ length: 101 }, (_v, i): Dot => { const t = 1 - i / 100, u = 1 - t; return [0, 1].map((k) => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * e[k]) as Dot })
  const [from, to] = all.slice(-2)
  return Array.from({ length: 101 }, (_v, i): Dot => [to[0] + (from[0] - to[0]) * i / 100, to[1] + (from[1] - to[1]) * i / 100])
}
const arrows = (svg: string) => [...svg.matchAll(/<g class="w-arrow([^"]*)">\s*<path class="w-line" d="([^"]*)"\/>(?:\s*<path class="w-head" d="([^"]*)"\/>)?/g)].map((m) => ({ more: m[1].trim(), line: m[2], head: m[3] }))

describe('Arrows in a timing diagram', () => {
  it('have a head that goes on where the line leads, however close the two moments are', () => {
    for (let round = 0; round < 400; round++) {
      const kind = ['~>', '-~>', '~->', '->', '-|>', '|->', '-|->'][random(7)]
      const [below, by] = [random(6), 1 + random(60)]
      const [A, B] = random(2) ? 'AB' : 'ab'
      const quiet = Array.from({ length: below }, () => ({ name: 'x', wave: '0' }))
      const code = { signal: [{ name: 'a', wave: '01', times: [20], node: '.' + A }, ...quiet, { name: 'b', wave: '01', times: [20 + by / 4], node: '.' + B }], edge: [A + kind + B], config: { cycle: '10ns' }, foot: { tick: 0 } }
      const { line, head } = arrows(drawWave(JSON.stringify(code))).find((x) => x.head)!
      const [tip, side, notch, other] = dots(head)
      const seen = along(line)
      const what = JSON.stringify([kind, below, by, line, head])
      expect(far(side, tip), what).toBeCloseTo(far(other, tip), 1)
      // The line ends in the head: under it, but not out at its tip.
      expect(far(seen[0], notch), what).toBeLessThan(1.2)
      expect(far(seen[0], tip), what).toBeGreaterThan(2)
      // And comes from behind.
      const size = far(tip, notch)
      const before = seen.find((p) => far(p, seen[0]) > 0.6 * size) ?? seen.at(-1)!
      const [ax, ay, bx, by_] = [tip[0] - notch[0], tip[1] - notch[1], seen[0][0] - before[0], seen[0][1] - before[1]]
      const angle = Math.acos(Math.min(1, (ax * bx + ay * by_) / Math.hypot(ax, ay) / Math.hypot(bx, by_))) * 180 / Math.PI
      if (far(before, seen[0]) > 1) expect(angle, what).toBeLessThan(35)
    }
  })
  it('go down at the first moment if the second is close but rows below, behind the signals, and then over to it', () => {
    const draw = (to: number, kind = '~>', letters = 'AB') => {
      const svg = drawWave(JSON.stringify({ signal: [{ name: 'a', wave: '01', times: [20], node: '.' + letters[0] }, { name: 'x', wave: '3', data: ['D'] }, { name: 'y', wave: '0' }, { name: 'b', wave: '01', times: [to], node: '.' + letters[1] }], edge: [letters[0] + kind + letters[1]], config: { cycle: '10ns', hscale: 1 }, foot: { tick: 0 } }))
      return { svg, all: arrows(svg) }
    }
    for (const kind of ['~>', '-~>', '~->', '<~>']) for (const letters of ['AB', 'ab']) for (const to of [24, 25, 27, 30]) {
      const { svg, all } = draw(to, kind, letters)
      const [down, over] = all
      const what = JSON.stringify([kind, letters, to, all])
      expect(all, what).toHaveLength(2)
      const [a, b] = dots(down.line)
      expect(a[0], what).toBe(b[0])
      expect(a[0], what).toBeCloseTo(80, 1)
      // It is drawn before the box that it passes, which therefore covers it.
      expect(svg.indexOf(down.line), what).toBeLessThan(svg.indexOf('>D<'))
      // Level at the end, with a head that is seen beside the letter.
      const [tip, side, notch, other] = dots(over.head)
      expect(tip[1], what).toBeCloseTo(notch[1], 1)
      expect(tip[0], what).toBeCloseTo(to * 4, 0)
      expect(tip[0] - side[0], what).toBeGreaterThan(4)
      expect(side[0], what).toBeCloseTo(other[0], 1)
      expect(dots(over.line)[0], what).toEqual(b)
    }
    // At the same moment it is a line down, of which only the end is in front.
    for (const kind of ['~>', '->', '|->']) {
      const { svg, all } = draw(20, kind)
      expect(all.map((x) => [x.line, !!x.head]), kind).toEqual([['M80 15L80 93', false], [expect.stringMatching(/^M80 93/), true]])
      expect(svg.indexOf(all[0].line)).toBeLessThan(svg.indexOf('>D<'))
    }
    // What is to be straight is straight.
    expect(draw(24, '->').all).toHaveLength(1)
  })
  it('do so as well however far the second moment is, also in the part that is enlarged', () => {
    const signal = [{ name: 'a', wave: '01', times: [10], node: '.A' }, { name: 'x', wave: 'x3x', times: [5, 30], data: ['D'] }, { name: 'b', wave: '01', times: [40], node: '.B' }]
    for (const more of [{}, { zoom: ['8ns', '42ns'] }, { config: { cycle: '10ns', hscale: 3 } }]) {
      const all = arrows(drawWave(JSON.stringify({ signal, edge: ['A~>B w'], config: { cycle: '10ns' }, foot: { tick: 0 }, ...more })))
      expect(all, JSON.stringify(more)).toHaveLength(2)
      const [from, to] = dots(all[0].line)
      expect(from[0], JSON.stringify(more)).toBe(to[0])
    }
  })
  it('have a colour of their own, and share it with the span between the same edges', () => {
    const svg = drawWave(`{ signal: [{ name: "CK", wave: "p...", node: ".A" }, { name: "D", wave: "x3x", times: [7, 14], node: ".BC" }],
      edge: ["A~>B", "B->C 说明"], timing: [{ name: "tCO", from: "CK rise 2", to: "D edge 1", typ: 2 }], config: { cycle: "5ns" } }`)
    expect(arrows(svg).filter((x) => x.head).map((x) => x.more)).toEqual(['w-tie1', 'w-tie1', 'w-tie2'])
    expect(svg).toMatch(/<g class="w-label w-tie2">\s*<text[^>]*>(?:<tspan[^>]*>)?说明/)
    expect(svg).toMatch(/<g class="w-tie1">\s*<path class="w-foot-line"/)
    // With a single one there is nothing to tell apart.
    expect(drawWave('{ signal: [{ wave: "01", times: [5], node: ".A" }, { wave: "01", times: [9], node: ".B" }], edge: ["A~>B"], config: { cycle: "5ns" } }')).not.toContain('w-tie')
  })
  it('have it in the drawings of WaveDrom too, with their words, but not the letters of the nodes', () => {
    const svg = drawWave('{ signal: [{ name: "a", wave: "01..", node: ".a.d" }, { name: "b", wave: "0.1.", node: "..b" }], edge: ["a~>b 说明", "b~>d"] }')
    expect(arrows(svg).map((x) => x.more)).toEqual(['w-tie1', 'w-tie2'])
    expect([...svg.matchAll(/class="w-label([^"]*)"[^>]*>\s*<text[^>]*>(?:<tspan[^>]*>)?([^<]*)/g)].map((m) => [m[1].trim(), m[2]])).toEqual([['w-free', 'a'], ['w-free', 'd'], ['w-free', 'b'], ['w-free w-tie1', '说明']])
  })
})
