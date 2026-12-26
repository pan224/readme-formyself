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
      const quiet = Array.from({ length: below }, () => ({ name: 'x', wave: '0' }))
      const code = { signal: [{ name: 'a', wave: '01', times: [20], node: '.A' }, ...quiet, { name: 'b', wave: '01', times: [20 + by / 4], node: '.B' }], edge: [`A${kind}B`], config: { cycle: '10ns' }, foot: { tick: 0 } }
      const [{ line, head }] = arrows(drawWave(JSON.stringify(code)))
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
    expect([...svg.matchAll(/class="w-label([^"]*)"[^>]*>\s*<text[^>]*>(?:<tspan[^>]*>)?([^<]*)/g)].map((m) => [m[1].trim(), m[2]])).toEqual([['w-tie1', '说明'], ['', 'a'], ['', 'd'], ['', 'b']])
  })
})
