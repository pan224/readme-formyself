import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cycleOf, readHeader, VcdFile, VcdReader } from '../../src/main/vcd'
import { scaleOf } from '../../src/renderer/editor/wave-parts'
import { readWave, waveIssues } from '../../src/renderer/editor/wave-source'
import { timeline, timingIssues } from '../../src/renderer/editor/wave-time'
import { valueText, waveFrom } from '../../src/renderer/editor/wave-vcd'
import { readClock, readTime, spell } from '../../src/shared/time'
import { vcdIn, vcdRemark } from '../../src/shared/vcd-name'

const folder = mkdtempSync(join(tmpdir(), 'cinnabar-vcd-'))
afterAll(() => rmSync(folder, { recursive: true }))
const file = async (text: string, name = 'a.vcd') => { writeFileSync(join(folder, name), text); return new VcdFile(join(folder, name)).open() }
const HEAD = `$date today $end
$timescale 1 ns $end
$scope module tb $end
$var wire 1 ! clk $end
$var reg 8 " data [7:0] $end
$scope module uut $end
$var wire 1 ! clk $end
$var wire 1 # \\odd[3] $end
$var parameter 32 $ WIDTH $end
$var real 64 % level $end
$upscope $end
$upscope $end
$enddefinitions $end
`

describe('what simulators write', () => {
  it('begins with its signals', () => {
    expect(readHeader(HEAD)).toEqual({ second: 1e-9, signals: [
      { name: 'clk', scope: 'tb', width: 1, real: false, code: '!' }, { name: 'data[7:0]', scope: 'tb', width: 8, real: false, code: '"' },
      { name: 'clk', scope: 'tb.uut', width: 1, real: false, code: '!' }, { name: 'odd[3]', scope: 'tb.uut', width: 1, real: false, code: '#' }, { name: 'level', scope: 'tb.uut', width: 64, real: true, code: '%' }
    ] })
    expect(readHeader(HEAD.slice(0, -10))).toBeNull()
    expect(readHeader('$timescale\n\t10ps\n$end $enddefinitions $end')!.second).toBeCloseTo(1e-11, 20)
  })
  it('is read in pieces that end anywhere', () => {
    const body = Buffer.from('#0\n$dumpvars\n0!\nbxxxx "\nx#\nr0.5 %\n$end\n$comment 1! nothing $end\n#5\n1!\nB1010 "\n#10\n0!\n1!\n0!\nb1010 "\n1# Z#\n#15 1! r1.25 % b11 "')
    for (let size = 1; size <= body.length; size++) {
      const r = new VcdReader([{ code: '!', width: 1, real: false }, { code: '"', width: 8, real: false }, { code: '#', width: 1, real: false }, { code: '%', width: 64, real: true }])
      for (let i = 0; i < body.length; i += size) r.push(body.subarray(i, i + size))
      r.end()
      const of = (code: string) => { const c = r.found.get(code)!; return Array.from({ length: c.count }, (_v, i) => `${c.times[i]}:${c.bits ? String.fromCharCode(c.bits[i]) : c.words[i]}`).join(' ') }
      expect([size, of('!'), of('"'), of('#'), of('%'), r.time]).toEqual([size, '0:0 5:1 10:0 15:1', '0:xxxx 5:1010 15:11', '0:x 10:z', '0:0.5 15:1.25', 15])
    }
  })
  it('is seen in cycles of its clock', async () => {
    let body = '#0\n0!\nb0 "\n0#\n'
    for (let k = 1; k < 200; k++) body += `#${k * 5}\n${k % 2}!\n${k % 20 === 1 ? `b${(k >> 1).toString(2)} "\n` : ''}${k === 101 ? '1#\n' : ''}`
    const f = await file(HEAD + body)
    expect(f.end).toBe(995)
    const v = await f.view([1, 0, 3], 512, 8)
    expect([v.from, v.step, v.clock, v.until]).toEqual([505, 10, 0, null])
    expect(v.traces.map((t) => [t.name, t.start, t.changes.length])).toEqual([['data[7:0]', '110010', 0], ['clk', '1', 15], ['odd[3]', '1', 0]])
    expect(await f.next(1, 505, 1)).toBe(605)
    expect(await f.next(1, 505, -1)).toBe(405)
    expect(await f.next(3, 505, 1)).toBeNull()
    expect(await f.next(1, 0, -1)).toBeNull()
    // Without a clock, in even steps.
    expect((await f.view([1], 0, 10)).clock).toBe(-1)
    expect((await f.view([1, 0], 0, 10, -1)).clock).toBe(-1)
    expect((await f.view([1], 0, 10)).step).toBe(100)
  })
  it('says so when it leaves something out', async () => {
    const reader = (room: number) => {
      const r = new VcdReader([{ code: '!', width: 1, real: false }, { code: '"', width: 8, real: false }], room)
      r.push(Buffer.from(Array.from({ length: 40 }, (_v, k) => `#${k}\n${k % 2}!\nb${k.toString(2)} "\n`).join('')))
      r.end()
      return [r.until, r.found.get('!')!.count, r.found.get('"')!.count]
    }
    expect(reader(1000)).toEqual([Infinity, 40, 40])
    // Six for each moment.
    expect(reader(60)).toEqual([10, 10, 10])
    // Of a slow clock two cycles, in which something fast changes too often to be drawn.
    const f = await file(HEAD + Array.from({ length: 9000 }, (_v, k) => `#${k}\n${k % 1500 ? '' : `${(k / 1500 + 1) % 2}!\n`}${k % 2}#\n`).join(''))
    expect((await f.view([0, 3], 0, 1)).traces.map((t) => t.many)).toEqual([false, false])
    expect((await f.view([0, 3], 0, 2)).traces.map((t) => t.many)).toEqual([false, true])
  })
  it('has names in Chinese, and definitions that end between two pieces', async () => {
    const f = await file(`$comment ${'x'.repeat((1 << 20) - 70)} $end $scope module 顶层 $end $var wire 1 ! 时钟 $end $enddefinitions\n   $end\n#0\n1!\n#7\n0!\n`)
    expect([f.header.signals[0].name, f.header.signals[0].scope, f.end]).toEqual(['时钟', '顶层', 7])
    expect(await f.next(0, 0, 1)).toBe(7)
  })
  it('has comments that look like values, and a beginning of its own', async () => {
    const f = await file(HEAD + '$comment b #9 r " 1! $end\n#2000\n$dumpvars\n0!\nb1 "\n$end\n#2005\n1!\n$comment bits $end\n#2010\n0!\n')
    expect([f.start, f.end]).toEqual([2000, 2010])
    const [clk, data] = await f.load([0, 1])
    expect([clk.count, data.words]).toEqual([3, ['1']])
  })
  it('can be cut out of a longer one', async () => {
    let s = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n }
    for (let round = 0; round < 60; round++) {
      // With names that are also signs of the format.
      let [time, body] = [rnd(50), '']
      for (let k = 0; k < 120; k++) {
        body += `#${time}\n${Array.from({ length: rnd(4) }, () => ['01xz'[rnd(4)] + '!', `b${rnd(200).toString(2)} "`, '01'[rnd(2)] + '#', `r${rnd(9) / 4} %`][rnd(4)] + '\n').join('')}`
        time += 1 + rnd(9)
      }
      const whole = await file(HEAD + body)
      const from = rnd(time + 20)
      const to = from + rnd(200)
      const path = join(folder, 'part.vcd')
      rmSync(path, { force: true })
      await whole.cut(from, to, path)
      const part = await new VcdFile(path).open()
      expect(part.header).toEqual(whole.header)
      expect([part.start, part.end]).toEqual([from, to])
      const ids = [0, 1, 2, 3, 4]
      const [a, b] = [await whole.load(ids), await part.load(ids)]
      const at = (c: (typeof a)[number], t: number) => { let v = 'x'; for (let i = 0; i < c.count && c.times[i] <= t; i++) v = c.bits ? String.fromCharCode(c.bits[i]) : c.words[i]; return v }
      for (let t = from; t <= to; t += 1 + rnd(3)) expect([t, ...b.map((c) => at(c, t))], readFileSync(path, 'latin1')).toEqual([t, ...a.map((c) => at(c, t))])
      expect(b.every((c) => !c.count || c.times[0] >= from && c.times[c.count - 1] <= to)).toBe(true)
    }
    await expect((await file(HEAD)).cut(0, 1, join(folder, 'part.vcd'))).rejects.toThrow('EEXIST')
  })
  it('may have been stopped in the middle of a word, and has signals that are called like a moment', async () => {
    const end = async (body: string) => { const f = await file(HEAD + body); return [f.start, f.end] }
    expect(await end('#0\n0!\n#9995000\n1!\n#999')).toEqual([0, 9995000])
    expect(await end('#0\n0!\n#50\n1!\n#100\n')).toEqual([0, 100])
    expect(await end('b1010 #5\n#20\n0!\n#30\nb1 #7\nr1.5 #9\n')).toEqual([20, 30])
    expect(await end('#7')).toEqual([7, 7])
    // Longer than what is looked at first.
    expect(await end(`#0\n0!\n#40\n${'1!\n'.repeat(40_000)}#4`)).toEqual([0, 40])
    expect(readHeader('$timescale 1.0 ps $end $enddefinitions $end')!.second).toBeCloseTo(1e-12, 20)
  })
  it('is something else', async () => {
    await expect(file('# A text\n\nabout nothing')).rejects.toThrow('not a VCD')
    await expect(file('')).rejects.toThrow('not a VCD')
    await expect(file('$date $end $scope module a $end')).rejects.toThrow('not a VCD')
    expect((await file(HEAD)).end).toBe(0)
    expect((await (await file(HEAD)).view([0, 1], 0, 4)).traces.map((t) => [t.start, t.changes])).toEqual([['x', []], ['x', []]])
  })
  it('takes a clock for one, and no pulse that comes as regularly', async () => {
    let body = ''
    for (let t = 0; t < 4000; t++) body += `#${t}\n${t % 100 === 0 ? '1a\n' : t % 100 === 1 ? '0a\n' : ''}${t % 8 === 0 ? '1b\n1c\n' : t % 8 === 4 ? '0b\n0c\n' : ''}`
    const f = await file(`$timescale 1ns $end $var wire 1 a heartbeat $end $var wire 1 b toggles $end $var wire 1 c adc_ck $end $enddefinitions $end\n${body}`)
    expect((await f.view([0], 50, 4)).clock).toBe(-1)
    expect((await f.view([0, 1], 50, 4)).clock).toBe(1)
    expect((await f.view([0, 1, 2], 50, 4)).clock).toBe(2)
    // Unless somebody wants it.
    expect((await f.view([0], 50, 4, 0)).step).toBe(100)
    // On a board the clock is hardly ever among the signals, and whatever is regular there is something else, unless it is called one.
    let cap = '$timescale 1ps $end $var reg 1 a busy $end $var reg 1 b sck $end $var reg 1 c _TRIGGER $end $var reg 1 d _WINDOW $end $var reg 1 e _GAP $end $enddefinitions $end\n'
    for (let t = 0; t < 4000; t++) cap += `#${t}\n${t % 100 === 0 ? '1a\n' : t % 100 === 50 ? '0a\n' : ''}${t % 8 === 0 ? '1b\n' : t % 8 === 4 ? '0b\n' : ''}`
    const board = await file(cap)
    expect([(await board.view([0], 50, 4)).clock, (await board.view([0, 1], 50, 4)).clock]).toEqual([-2, 1])
  })
  it('can come from a board, where samples are counted', async () => {
    const capture = `$timescale 1ps $end $scope module dut $end $var reg 4 " data [3:0] $end $var reg 1 $ _TRIGGER $end $var reg 1 % _WINDOW $end $var reg 1 & _GAP $end $upscope $end $enddefinitions $end
#0 $dumpvars b10 " 0$ 1% 0& $end #20 b11 " 1$ #23 b100 " #30 0$ 0% 1& #31 0& #40 1$`
    const f = await file(capture)
    expect(f.ila).toBe(true)
    expect(await f.moments()).toEqual([{ at: 20, kind: 'trigger' }, { at: 30, kind: 'pause' }, { at: 40, kind: 'trigger' }])
    const v = await f.view([0], 16, 8)
    expect([v.from, v.step, v.clock, v.moments]).toEqual([16, 1, -2, [{ at: 20, kind: 'trigger' }]])
    // Nobody knows how long a sample is, until somebody says so.
    expect(waveFrom({ ...v, second: 0 }, 'hex')).toBe('{ signal: [\n  { name: "data[3:0]", wave: "=...=..=", data: ["2", "3", "4"] }\n], highlight: [{ from: 4, text: "触发" }], head: { tick: 0 } }')
    expect(waveFrom({ ...v, second: 1e-8 }, 'hex')).toContain('highlight: [{ from: "40ns", text: "触发" }], config: { cycle: "10ns" }, head: { time: true } }')
    expect([...waveIssues(readWave(waveFrom({ ...v, second: 0 }, 'hex')), true), ...timingIssues(readWave(waveFrom({ ...v, second: 0 }, 'hex')))]).toEqual([])
    const other = await file(HEAD + '#0 1! #5 0!')
    expect([other.ila, await other.moments()]).toEqual([false, []])
  })
  it('has clocks, and what only looks like one', () => {
    expect(cycleOf([0, 10, 20, 30])).toBe(10)
    expect(cycleOf([0, 10, 20.1, 30])).toBeCloseTo(10, 0)
    expect(cycleOf([0, 10, 40, 50])).toBe(0)
    expect(cycleOf([0, 10])).toBe(0)
    // Somebody says that it is one.
    expect(cycleOf([0, 10, 20, 90, 100, 110], true)).toBe(10)
  })
})

describe('a diagram of it', () => {
  it('names its values', () => {
    const v = (value: string, width: number) => (['hex', 'dec', 'signed', 'bin'] as const).map((r) => valueText(value, width, r))
    expect(v('11111111', 8)).toEqual(['FF', '255', '-1', '11111111'])
    expect(v('101', 8)).toEqual(['05', '5', '5', '00000101'])
    expect(v('x1010', 10)).toEqual(['xxA', 'xxA', 'xxA', 'xxxxxx1010'])
    expect(v('1' + '0'.repeat(63), 64)).toEqual(['8000000000000000', '9223372036854775808', '-9223372036854775808', '1' + '0'.repeat(63)])
    expect(valueText('1.2500000001', 64, 'hex', true)).toBe('1.25')
    expect([5e-9, 1e-12 * 1500, 2.5e-7, 3, 0, 1e-15].map((x) => Object.values(spell(x)).join(''))).toEqual(['5ns', '1.5ns', '250ns', '3s', '0ns', '1fs'])
  })
  const trace = (id: number, width: number, start: string, ...changes: [number, string][]) => ({ id, name: 'abcdefgh'[id], width, real: false, start, changes })
  const clock = (from: number, period: number, to: number, high = period / 2) => { const out: [number, string][] = []; for (let t = from; t < to; t += period) out.push([t, '1'], [t + high, '0']); return out.filter(([t]) => t > 0 && t < to) }
  it('writes each signal in the shortest way', () => {
    const code = waveFrom({ from: 0, step: 10, cells: 8, second: 1e-9, clock: 3, until: null, moments: [], traces: [
      trace(0, 1, '0', [10, '1'], [30, '0']), trace(1, 8, 'x', [20, '1'], [40, '10'], [40.001, '10']), trace(2, 4, '1', [5, '10'], [10, '11'], [15, 'zzzz']), trace(3, 1, '1', ...clock(0, 10, 80)),
      trace(4, 1, '0', [11, '1'], [31, '0']), trace(5, 1, '0', [13.5, '1']), trace(6, 1, '1', ...clock(0, 25, 80, 5)), trace(7, 1, '0', ...clock(5, 10, 80))
    ] }, 'hex', 'tb.vcd')
    expect(code).toBe(`// tb.vcd
{ signal: [
  { name: "d", wave: "p......." },
  { name: "a", wave: "01.0...." },
  { name: "b", wave: "x.=.=...", data: ["01", "02"] },
  { name: "c", wave: "===z............", ddr: true, data: ["1", "2", "3"] },
  { name: "e", wave: "01.0....", shift: "1ns" },
  { name: "f", wave: "01", times: [13.5] },
  { name: "g", wave: "p", freq: "25ns", duty: 20 },
  { name: "h", wave: "n......." }
], config: { cycle: "10ns", hbounds: [0, 8] }, head: { time: true } }`)
    const w = readWave(code)
    expect([...waveIssues(w, true), ...timingIssues(w), timeline(w).to]).toEqual([8])
  })
  it('calls the values of a state by their names', () => {
    const names = new Map([[0, new Map([['0', 'IDLE'], ['2', 'READ "x"']])]])
    const code = waveFrom({ from: 0, step: 10, cells: 8, second: 1e-9, clock: -1, until: null, moments: [], traces: [trace(0, 2, '0', [20, '10'], [40, '11'], [60, 'x']), trace(1, 2, '0', [20, '10'])] }, 'hex', '', undefined, names)
    // One that has none keeps its number, and only the signal that was meant has any.
    expect(timeline(readWave(code)).lanes.map((l) => l.changes.map((c) => c.text ?? ''))).toEqual([['IDLE', 'READ "x"', '3', ''], ['0', '2']])
  })
  const one = (t: ReturnType<typeof trace>, cells = 8, second = 1e-12, step = 100_000) => waveFrom({ from: 0, step, cells, second, clock: -1, until: null, moments: [], traces: [t] }, 'hex')
  it('leaves nothing out, however short it was', () => {
    // A bus settles 50 ps after the edge: what comes after that still stands in its own cell.
    const code = one(trace(0, 8, '1010', [100_000, '11111111'], [100_050, '1011'], [200_000, '1100'], [300_000, '1101']))
    expect(code).toContain('wave: "=====", times: [100, 100.05, 200, 300], data: ["0A", "FF", "0B", "0C", "0D"]')
    expect(timeline(readWave(code)).lanes[0].changes.map((c) => c.text)).toEqual(['0A', 'FF', '0B', '0C', '0D'])
    // More places if they are needed to tell two apart.
    expect(one(trace(0, 1, '0', [700_000_000_000, '1'], [700_000_000_001, '0']), 8, 1e-15, 100_000_000_000)).toContain('times: [700, 700.000000001]')
  })
  it('knows values in capitals', async () => {
    const f = await file(HEAD + '#0\nbZZZZZZZZ "\nZ!\n#10\nbUUUUUUUU "\n#20\nbX "\n#30\nb1Z "\n')
    const [data] = await f.load([1])
    expect(data.words).toEqual(['zzzzzzzz', 'uuuuuuuu', 'x', '1z'])
    expect(waveFrom(await f.view([1], 0, 4, -1), 'bin')).toMatch(/wave: "z\.*x\.*=/)
  })
  it('takes for a clock only what goes on evenly', () => {
    const real = { ...trace(0, 1, '0', [100_000, '0.5'], [200_000, '1'], [300_000, '0.5'], [400_000, '0'], [500_000, '0.5'], [600_000, '1'], [700_000, '0.5']), real: true }
    expect(one(real)).toContain('data: ["0", "0.5", "1", "0.5", "0", "0.5", "1", "0.5"]')
    expect(valueText('100013.5', 64, 'hex', true)).toBe('100013.5')
    // 156.25 kHz seen at 24 MHz: a cycle has 153 samples or 154. After a hundred of them it is still where it was seen.
    const changes = Array.from({ length: 201 }, (_v, i): [number, string] => [Math.round(20 + i * 76.8), i % 2 ? '0' : '1'])
    const { lanes } = timeline(readWave(one(trace(0, 1, '0', ...changes), 100, 1e-9 / 0.024, 154)))
    const shown = lanes[0].changes.slice(1)
    expect(lanes[0].lane.freq).toBeDefined()
    expect(Math.max(...shown.map((c, i) => Math.abs(c.at * 154 - changes[i][0])))).toBeLessThan(2)
  })
  it('understands how somebody writes a time, and a clock', () => {
    expect(['100MHz', '100 mhz', '100', '100M', '10ns', '10 NS', '0.1GHz', '100000 kHz', '100000000Hz'].map((x) => readClock(x)! * 1e9).map((x) => Number(x.toPrecision(9)))).toEqual(Array(9).fill(10))
    for (const x of ['', '0', '-5', '100兆', 'MHz', '1e3', '0MHz', '10 m']) expect(readClock(x), x).toBe(x === '10 m' ? 1e-7 : null)
    expect([readTime('2.5 ms', 'ns'), readTime('40', 'us'), readTime('x', 'ns')].map((x) => x && Number(x.toPrecision(9)))).toEqual([2.5e-3, 4e-5, null])
  })
  it('has a scale that counts as it is told to', () => {
    const at = (value: unknown, first = 0, every = 1) => scaleOf(value, 5, first, every).join(' ')
    expect([at(0), at('0'), at(3, 2), at(true), at(undefined), at('')]).toEqual(['0 1 2 3 4', '0 1 2 3 4', '5 6 7 8 9', '1 2 3 4 5', '', ''])
    expect([at('0 5'), at('0 5', 1), at('1 2.5'), at([0, 5])]).toEqual(['0 5 10 15 20', '5 10 15 20 25', '2.5 5.0 7.5 10.0 12.5', '0 5 10 15 20'])
    expect([at('a b c d'), at('a b c d', 2), at(['0ns', '5ns']), at(0, 0, 2), at(1, 0, 2)]).toEqual(['a b c d ', 'c d   ', '0ns 5ns   ', '0  2  4', ' 2  4 '])
  })
  it('says which file it comes from', () => {
    const line = vcdRemark('image_md/a b.vcd', '985 ns')
    expect(line).toBe('image_md/a b.vcd，从 985 ns 起')
    expect(vcdIn(`// ${line}\n{ signal: [] }`)).toEqual({ path: 'image_md/a b.vcd', at: 3 })
    expect(vcdIn('// x/tb.vcd, from 5 ns\n{}')?.path).toBe('x/tb.vcd')
    expect(vcdRemark('x.ila', 35)).toBe('x.ila，从第 35 个采样点起')
    for (const line of [vcdRemark('x.ila', 35), vcdRemark('x.ila', '5 us', '100MHz')]) expect(vcdIn(`// ${line}\n{}`)?.path).toBe('x.ila')
    for (const other of ['{ signal: [] }', '// see tb.vcd\n{}', '{}\n// tb.vcd，从 5 ns 起', '']) expect(vcdIn(other)).toBeNull()
  })
  it('shows what the simulator has seen, for signals of any kind', async () => {
    let s = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >> 8) % n }
    for (let round = 0; round < 150; round++) {
      const period = [4, 10, 25, 3000][rnd(4)]
      const end = period * 60
      const kinds = Array.from({ length: 5 }, () => ({ width: [1, 1, 4, 12][rnd(4)], kind: rnd(5), late: 1 + rnd(period - 1) }))
      const events: [number, string][] = []
      for (let t = 0; t <= end; t += period / 2) events.push([t, (t / (period / 2)) % 2 ? '0!' : '1!'])
      kinds.forEach(({ width, kind, late }, i) => {
        const id = String.fromCharCode(34 + i)
        const put = (t: number) => { const v = Array.from({ length: width }, () => (rnd(30) ? '01'[rnd(2)] : 'xz'[rnd(2)])).join(''); if (t <= end && Number.isInteger(t)) events.push([t, width === 1 ? v + id : `b${v.replace(/^0+(?=.)/, '')} ${id}`]) }
        put(0)
        if (kind === 4) for (let t = late; t < end; t += late * 2) { events.push([t, width === 1 ? '1' + id : `b1 ${id}`], [t + late, width === 1 ? '0' + id : `b0 ${id}`]) }
        else for (let k = 1; k < 60; k++) if (!rnd(3)) put(kind === 0 ? k * period : kind === 1 ? k * period / 2 : kind === 2 ? k * period + late : rnd(end))
      })
      events.sort((a, b) => a[0] - b[0])
      const f = await file(`$timescale 1ps $end\n$var wire 1 ! clk $end\n${kinds.map((k, i) => `$var wire ${k.width} ${String.fromCharCode(34 + i)} s${i} $end`).join('\n')}\n$enddefinitions $end\n${events.map(([t, e]) => `#${t}\n${e}`).join('\n')}\n`, 'r.vcd')
      const at = rnd(period * 40)
      const cells = 1 + rnd(18)
      const v = await f.view([0, 1, 2, 3, 4, 5], at, cells, rnd(4) ? 0 : -1)
      // As from a simulation, or without anybody knowing the time.
      const code = waveFrom(rnd(3) ? v : { ...v, second: 0 }, 'bin')
      const drawn = timeline(readWave(code))
      expect(drawn.to, code).toBe(cells)
      const all = await f.load([0, 1, 2, 3, 4, 5])
      for (let k = 0; k < 6; k++) {
        const lane = drawn.lanes.find((l) => l.name === (k ? `s${k - 1}` : 'clk'))!
        const width = k ? kinds[k - 1].width : 1
        for (let n = 0; n < 40; n++) {
          const t = v.from + rnd(Math.max(1, Math.floor(v.step * cells)))
          // A change may stand a thousandth of a cell beside where it was, on the line of the cell.
          if (all[k].times.subarray(0, all[k].count).some((x) => Math.abs(x - t) < v.step * 0.0015)) continue
          let value = 'x'
          for (let i = 0; i < all[k].count && all[k].times[i] <= t; i++) value = all[k].bits ? String.fromCharCode(all[k].bits![i]) : all[k].words[i]
          const shown = lane.changes.findLast((c) => c.at <= (t - v.from) / v.step)!
          const is = shown.state === '=' ? shown.text : shown.state.repeat(width)
          const should = width === 1 ? value : value.padStart(width, /^[xz]/.test(value) ? value[0] : '0')
          expect(is, `${code}\n${lane.name} at ${t} of ${v.from}+${v.step}`).toBe(should)
        }
      }
    }
  }, 30_000)
})
