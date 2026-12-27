import { describe, expect, it } from 'vitest'
import { starters } from '../../src/renderer/editor/diagrams'
import { lanesOf, readWave, waveIssues } from '../../src/renderer/editor/wave-source'
import { isTimed, timeline, timingIssues } from '../../src/renderer/editor/wave-time'

const read = (src: string) => timeline(readWave(src))
/** The changes of a signal: when, and to what. */
const lane = (own: string, config = 'cycle: "10ns"', wave = '{ wave: "p......." }') => read(`{ signal: [{ name: "S", ${own} }, ${wave}], config: { ${config} } }`).lanes[0].changes.map((c) => `${Number(c.at.toFixed(4))}${c.max > c.min ? `(${Number(c.min.toFixed(4))}~${Number(c.max.toFixed(4))})` : ''}:${c.state}`).join(' ')

describe('signals in real time', () => {
  it('are only for diagrams that ask for it', () => {
    const timed = (src: string) => isTimed(readWave(src))
    expect(timed('{ signal: [{ wave: "p", period: 2, phase: 0.5, node: "a" }], edge: [], config: { hscale: 2 }, head: { tick: 0 } }')).toBe(false)
    expect(timed('{ reg: [{ bits: 1 }], config: { cycle: "1ns" } }')).toBe(false)
    for (const own of ['freq: "1MHz"', 'ddr: true', 'shift: 1', 'times: [1]', 'duty: 40']) expect(timed(`{ signal: [["g", { wave: "01", ${own} }]] }`)).toBe(true)
    for (const own of ['config: { cycle: "1ns" }', 'timing: []', 'highlight: []', 'head: { time: true }']) expect(timed(`{ signal: [{ wave: "01" }], ${own} }`)).toBe(true)
  })
  it('read the letters as WaveDrom does', () => {
    expect(lane('wave: "0.1..0.."')).toBe('0:0 2:1 5:0')
    expect(lane('wave: "p.0"')).toBe('0:0 0:1 0.5:0 1:1 1.5:0')
    expect(lane('wave: "n.1"')).toBe('0:1 0:0 0.5:1 1:0 1.5:1')
    expect(lane('wave: "x=.=2z"')).toBe('0:x 1:= 3:= 4:= 5:z')
    expect(lane('wave: "x<01>1"')).toBe('0:x 1:0 1.5:1')
    expect(lane('wave: "01", period: 2')).toBe('0:0 2:1')
    expect(lane('wave: "01.0", phase: 0.5')).toBe('0:0 0.5:1 2.5:0')
    expect(lane('wave: "0101", phase: 1.5')).toBe('0:1 0.5:0 1.5:1')
    expect(lane('wave: "hHlLq"')).toBe('0:1 2:0 4:x')
  })
  it('have clocks of any frequency, duty and phase', () => {
    const clocks = 'cycle: "10ns", hbounds: [0, 3]'
    expect(lane('wave: "p", freq: "50MHz"', clocks)).toBe('0:0 0:1 1:0 2:1')
    expect(lane('wave: "p", freq: "20ns", duty: 25', clocks)).toBe('0:0 0:1 0.5:0 2:1 2.5:0')
    expect(lane('wave: "n", freq: "0.05 GHz", duty: "25%"', clocks)).toBe('0:1 0:0 1.5:1 2:0')
    // A quarter of its own period, and what was before it has come.
    expect(lane('wave: "p", freq: "50MHz", shift: "90°"', clocks)).toBe('0:0 0.5:1 1.5:0 2.5:1')
    expect(lane('wave: "p", freq: "50MHz", shift: "270deg"', clocks)).toBe('0:1 0.5:0 1.5:1 2.5:0')
    expect(lane('wave: "p", freq: "50MHz", shift: "-5ns"', clocks)).toBe('0:1 0.5:0 1.5:1 2.5:0')
    expect(lane('wave: "p.", shift: "90°"', clocks)).toBe('0:0 0.25:1 0.75:0 1.25:1 1.75:0 2.25:1 2.75:0')
    // It lasts as long as the others.
    expect(read('{ signal: [{ wave: "p", freq: "100MHz" }, { wave: "0....1" }], config: { cycle: "10ns" } }').to).toBe(6)
  })
  it('have clocks of their own that stand still at times', () => {
    const clocks = 'cycle: "10ns", hbounds: [0, 8]'
    expect(lane('wave: "0.p.0", freq: "100MHz"', clocks)).toBe('0:0 2:1 2.5:0 3:1 3.5:0')
    expect(lane('wave: "0p.0", freq: "50MHz", shift: "5ns"', clocks)).toBe('0:0 2.5:1 3.5:0 4.5:1 5.5:0')
    expect(lane('wave: "x=x", freq: "20ns"', clocks)).toBe('0:x 2:= 4:x')
    // As long as what it has to say.
    expect(read('{ signal: [{ wave: "0p..0", freq: "50MHz" }], config: { cycle: "10ns" } }').to).toBe(10)
  })
  it('have lines above and below them', () => {
    const t = read('{ signal: [{ name: "D", wave: "01010101", over: ".2..0.3.", under: "4", ddr: true }], config: { cycle: "10ns" } }')
    expect(t.lanes[0].rails).toEqual([{ above: true, from: 0.5, to: 2, colour: '2' }, { above: true, from: 3, to: 4, colour: '3' }, { above: false, from: 0, to: 0.5, colour: '4' }])
  })
  it('change on both edges, later, or whenever it is said', () => {
    expect(lane('wave: "x345x", ddr: true')).toBe('0:x 0.5:3 1:4 1.5:5 2:x')
    expect(lane('wave: "x3x", ddr: true, shift: "90°"')).toBe('0:x 0.75:3 1.25:x')
    expect(lane('wave: "01", shift: "2.5ns"')).toBe('0:0 1.25:1')
    expect(lane('wave: "01", shift: 2.5')).toBe('0:0 1.25:1')
    expect(lane('wave: "01", shift: 0.25', '')).toBe('0:0 1.25:1')
    expect(lane('wave: "010", shift: ["1ns", "3ns"]')).toBe('0:0 1.2(1.1~1.3):1 2.2(2.1~2.3):0')
    expect(lane('wave: "01", shift: ["1ns", "1.5ns", "3ns"]')).toBe('0:0 1.15(1.1~1.3):1')
    expect(lane('wave: "x=x", times: [32, "0.061us"]')).toBe('0:x 3.2:= 6.1:x')
    expect(lane('wave: "0.1.", times: ["1.5tCK"]')).toBe('0:0 1.5:1')
  })
  it('keep their data and nodes', () => {
    const t = read('{ signal: [{ name: "D", wave: "x=.=x", data: "A B", node: ".a.bc", ddr: true, shift: "1ns" }, { wave: "p", freq: "50MHz", node: ".d" }, { wave: "0101", node: "e" }], config: { cycle: "10ns" } }')
    expect(t.lanes[0].changes.map((c) => c.text)).toEqual([undefined, 'A', 'B', undefined])
    expect(Object.fromEntries([...t.nodes].map(([k, p]) => [k, [Number(p.x.toFixed(4)), p.lane]]))).toEqual({ a: [0.6, 0], b: [1.6, 0], c: [2.1, 0], d: [2, 1], e: [0, 2] })
  })
  it('mean the same edge whatever part is shown', () => {
    const at = (bounds: string) => read(`{ signal: [{ name: "C", wave: "p......." }], timing: [{ from: "C rise 5", to: "C rise 6" }], config: { cycle: "10ns"${bounds} } }`).spans.map((s) => [s.from.x, s.to.x])
    expect(at('')).toEqual([[4, 5]])
    expect(at(', hbounds: [3, 7]')).toEqual([[4, 5]])
    expect(at(', hbounds: [2.5, 4.5]')).toEqual([[4, 5]])
  })
  it('show every change, also one that is moved over the end', () => {
    const t = read('{ signal: [{ wave: "0..1", shift: "12ns" }], config: { cycle: "10ns" } }')
    expect(t.lanes[0].changes.at(-1)).toMatchObject({ at: 4.2, state: '1' })
    expect(t.to).toBe(5)
  })
  it('take clocks of half a cell and the like, which WaveDrom makes as fast as others', () => {
    const timed = (period: number, hscale = 1) => isTimed(readWave(`{ signal: [{ wave: "p...", period: ${period} }], config: { hscale: ${hscale} } }`))
    expect([timed(0.5), timed(1.5), timed(2), timed(0.5, 2)]).toEqual([true, true, false, false])
  })
  it('end where the window does', () => {
    const t = read('{ signal: [{ wave: "0101=x", data: "A" }], config: { cycle: "10ns", hbounds: [2.5, 5] } }')
    expect([t.from, t.to]).toEqual([2.5, 5])
    expect(t.lanes[0].changes.map((c) => [c.at, c.state, c.text])).toEqual([[2.5, '0', undefined], [3, '1', undefined], [4, '=', 'A']])
  })
})

describe('spans', () => {
  const spans = (timing: string, config = 'cycle: "5ns"') => read(`{ signal: [{ name: "CLK", wave: "p..." }, { name: "D[7:0]", wave: "x=x", times: [${config ? '3.2, 6.1' : '0.64, 1.22'}], node: ".ab" }, { name: "Q", wave: "0.1", shift: ["1ns", "2ns"].slice }], timing: [${timing}], config: { ${config} } }`.replace(', shift: ["1ns", "2ns"].slice', config ? ', shift: ["1ns", "2ns"]' : '')).spans
  it('are measured from edge to edge', () => {
    const [s] = spans('{ name: "tSU", text: "建立", from: "D[7:0] edge 1", to: "CLK rise 2", min: 1.5 }')
    expect([s.from.lane, s.to.lane, s.name, s.text, s.values, s.unit, s.drawn, s.wrong]).toEqual([1, 0, 'tSU', '建立', ['1.5', '', ''], 'ns', '1.8 ns', ''])
    const x = (from: string) => { const [p] = spans(`{ from: "${from}", to: 0 }`); return Number((p.from.x * 5).toFixed(4)) }
    expect(['CLK rise', 'clk fall 2', 'CLK↑3', 'CLK ↓ 1', 'a', 'b', '12ns', '2tCK', 'Q rise 1', 'Q rise 1 min', 'Q edge 1 max'].map(x)).toEqual([0, 7.5, 10, 2.5, 3.2, 6.1, 12, 10, 11.5, 11, 12])
  })
  it('say if the drawing is not within their limits', () => {
    const wrong = (limits: string) => spans(`{ from: "a", to: "CLK rise 2", ${limits} }`)[0].wrong
    expect(wrong('min: 1.8, max: 1.8')).toBe('')
    expect(wrong('min: 2')).toBe('图上是 1.8 ns，小于最小值 2 ns')
    expect(wrong('max: "1500ps"')).toBe('图上是 1.8 ns，大于最大值 1500 ps')
    expect(wrong('min: "0.4tCK"')).toBe('图上是 1.8 ns，小于最小值 0.4 tCK')
    expect(wrong('min: 1500, unit: "ps"')).toBe('')
    expect(wrong('typ: 9')).toBe('')
    // Without a scale it is a sketch.
    const [s] = spans('{ from: "a", to: "b", min: "2ns" }', '')
    expect([s.values, s.unit, s.drawn, s.wrong]).toEqual([['2', '', ''], 'ns', '', ''])
  })
  it('are the right way round, and not measured where time has been left out', () => {
    const wrong = (from: string, to: string, limits: string) => spans(`{ from: "${from}", to: "${to}", ${limits} }`)[0].wrong
    expect(wrong('CLK rise 2', 'a', 'min: 1')).toBe('图上是反的：to 比 from 早 1.8 ns')
    expect(wrong('CLK rise 2', 'a', 'max: 3')).toBe('图上是反的：to 比 from 早 1.8 ns')
    // A hold time can be less than nothing.
    expect(wrong('CLK rise 2', 'a', 'min: -2')).toBe('')
    expect(wrong('CLK rise 2', 'a', 'min: -1')).toBe('图上是 -1.8 ns，小于最小值 -1 ns')
    expect(wrong('CLK rise 2', 'a', 'typ: 1')).toBe('')
    const [s] = read('{ signal: [{ name: "RST", wave: "10|1" }], timing: [{ name: "tRST", from: "RST fall", to: "RST rise", min: "100us" }], config: { cycle: "5ns" } }').spans
    expect([s.values, s.unit, s.drawn, s.wrong]).toEqual([['100', '', ''], 'us', '', ''])
  })
  it('keep limits as they are written if their units differ', () => {
    const of = (limits: string) => { const [s] = spans(`{ from: "a", to: "b", ${limits} }`); return [...s.values, s.unit] }
    expect(of('min: "1ns", typ: 2, max: "3 ns"')).toEqual(['1', '2', '3', 'ns'])
    expect(of('min: "0.5tCK", max: "3ns"')).toEqual(['0.5tCK', '', '3ns', ''])
    expect(of('max: "见表 2"')).toEqual(['', '', '见表 2', ''])
    expect(of('min: 7812.5, max: 15625')).toEqual(['7812.5', '', '15625', 'ns'])
  })
  it('mark a stretch or a moment', () => {
    const { bands } = read('{ signal: [{ name: "C", wave: "p.." }], highlight: [{ from: 1, to: "C fall 2", text: "窗口", color: 5 }, { from: "C rise 2" }] }')
    expect(bands).toEqual([{ from: { x: 1, lane: null }, to: { x: 1.5, lane: 0 }, text: '窗口', colour: '5' }, { from: { x: 1, lane: 0 }, to: null, text: '', colour: '' }])
  })
})

describe('what is wrong in it', () => {
  it.each<[string, RegExp]>([
    ['{ signal: [{ name: "C", wave: "p", freq: "125MHz" }] }', /“C” 写了 freq，还要在 config 里写一格有多长|信号“C” 写了 freq|信号“C”/],
    ['{ signal: [{ name: "C", wave: "p", freq: "fast" }], config: { cycle: "5ns" } }', /freq 要写成 "125MHz"/],
    ['{ signal: [{ name: "C", wave: "p", freq: "0MHz" }], config: { cycle: "5ns" } }', /freq 要写成/],
    ['{ signal: [{ name: "C", wave: "p" }], config: { cycle: 5 } }', /cycle 是一格有多长/],
    ['{ signal: [{ name: "C", wave: "01", shift: "1ns" }] }', /config 里写一格有多长/],
    ['{ signal: [{ name: "C", wave: "01", shift: "1kg" }], config: { cycle: "5ns" } }', /单位 kg 读不懂/],
    ['{ signal: [{ name: "C", wave: "01", shift: [1, 2, 3, 4] }] }', /\[最小, 典型, 最大\]/], ['{ signal: [{ name: "C", wave: "01", shift: [] }] }', /shift 写一个值/],
    ['{ signal: [{ name: "C", wave: "p", duty: 100 }] }', /1 到 99/],
    ['{ signal: [{ name: "C", wave: "x=x", times: [1] }] }', /3 个状态，times 要写 2 个时刻，现在是 1 个/],
    ['{ signal: [{ name: "C", wave: "x=x", times: [2, 1] }] }', /从小到大/], ['{ signal: [{ name: "C", wave: "p1", times: [2] }] }', /时钟用 freq/], ['{ signal: [{ name: "C", wave: "01", times: 2 }] }', /要写成列表/],
    ['{ signal: [{ name: "C", wave: "p" }], timing: [{ name: "tSU", from: "C rise 1" }] }', /^timing tSU：少了 from 或 to$/],
    ['{ signal: [{ name: "C", wave: "p" }], timing: [{ from: "D rise 1", to: "C rise 1" }] }', /^timing 1：没有叫“D”的信号$/],
    ['{ signal: [{ name: "C", wave: "p" }], timing: [{ from: "C rise 1", to: "C rise 4" }] }', /只有 1 个上升沿，没有第 4 个/],
    ['{ signal: [{ name: "C", wave: "p" }], timing: [{ from: "z", to: "C rise 1" }] }', /找不到 "z"/], ['{ signal: [{ wave: "p" }], timing: {} }', /timing 要写成列表/], ['{ signal: [{ wave: "p" }], highlight: [5] }', /highlight 要写成列表/],
    ['{ signal: [{ name: "C", wave: ["pw", {}] }], timing: [] }', /分段曲线/], ['{ signal: [{ wave: "p", period: 0 }], timing: [] }', /不能是 0/], ['{ signal: [{ wave: "p" }], timing: [], config: { hbounds: [3, 1] } }', /hbounds/],
    // What would never end.
    ['{ signal: [{ wave: "p", freq: "1fs" }, { wave: "p...." }], config: { cycle: "1s" } }', /太长/], ['{ signal: [{ wave: "01", times: [1e9] }] }', /太长/], ['{ signal: [{ wave: "p", shift: 1e12 }] }', /太长/], ['{ signal: [{ wave: "p", freq: "1GHz" }], config: { cycle: "1ns", hbounds: [0, 1e9] } }', /太长/], ['{ signal: [{ wave: "p", duty: 50, period: 1e-7 }, { wave: "0..." }] }', /太长/]
  ])('is said: %s', (src, words) => { expect(() => read(src)).toThrow(words) })
  it('is found by the checker', () => {
    const src = '{ signal: [{ name: "C", wave: "p..", time: [1] }], timing: [{ name: "t1", from: "C rise 1", to: "C rise 2", min: 6, maximum: 3 }], config: { cycle: "5ns" } }'
    expect(waveIssues(readWave(src), true).map((x) => x.text)).toEqual(['signal 里没有 time 这个字段，写了不起作用', 'timing 里没有 maximum 这个字段，写了不起作用'])
    expect(timingIssues(readWave(src))).toEqual([{ level: 'warn', near: 't1', text: 't1：图上是 5 ns，小于最小值 6 ns' }])
  })
  it('is said when nothing can be seen of what was asked for', () => {
    const say = (rest: string, config = '') => timingIssues(readWave(`{ signal: [{ name: "C", wave: "p.....", node: "a....b" }, { name: "D", wave: "01", times: [1], node: "..c" }], config: { cycle: "5ns"${config} }${rest} }`)).map((x) => `${x.level} ${x.near}`)
    expect(say(', edge: ["a~>b"]')).toEqual([])
    // With times there is a letter for each change.
    expect(say(', edge: ["a~>c x"]')).toEqual(['error a~>c'])
    expect(say(', timing: [{ name: "t1", from: "C rise 1", to: "C rise 2" }, { name: "t2", from: "C rise 1", to: "C rise 5" }]', ', hbounds: [3, 5]')).toEqual(['warn t1'])
    expect(say('', ', hbounds: [8, 9]')).toEqual(['error hbounds'])
    // A clock of its own goes on for ever.
    expect(timingIssues(readWave('{ signal: [{ wave: "p", freq: "50MHz" }, { wave: "01" }], config: { cycle: "5ns", hbounds: [8, 16] } }'))).toEqual([])
  })
  it('is nothing in the example to begin with', () => {
    const w = readWave(starters().timing[1])
    expect([...waveIssues(w, true), ...timingIssues(w)]).toEqual([])
    expect(lanesOf(w.signal!)).toHaveLength(3)
  })
})
