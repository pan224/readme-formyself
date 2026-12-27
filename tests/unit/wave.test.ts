import { describe, expect, it } from 'vitest'
import { DIAGRAMS, drawnBy, starters } from '../../src/renderer/editor/diagrams'
import { aboutWave, lanesOf, readWave, waveIssues } from '../../src/renderer/editor/wave-source'
import { defaultSettings, migrateSettings, sanitizeSettings } from '../../src/shared/settings'

const issues = (src: string) => waveIssues(readWave(src)).map((x) => `${x.level} ${x.text}`)

describe('the source of a timing diagram', () => {
  it('is read as WaveDrom reads it', () => {
    const w = readWave(`{signal: [ {name: 'clk', wave: 'p..'}, ['组', {name: "a", wave: '01.', period: '2'}, {}], {wave: ['pw', {d: 'm 0 0'}]}, ], // a note
      config: {hscale: 2}}`)
    expect(lanesOf(w.signal!).map((x) => [x.lane.name, x.depth])).toEqual([['clk', 10], ['a', 35], [undefined, 35], [undefined, 10]])
    expect(lanesOf(w.signal!)[1].lane.period).toBe(2)
  })
  it.each<[string, RegExp]>([
    ['{ signal: [\n  { name: "a", wave: "p" }\n  { name: "b", wave: "p" }\n] }', /^第 3 行第 3 列的 \{ 读不懂：上一行末尾可能少了逗号$/],
    ['{ signal: [\n  { name: “a”, wave: "p" } ] }', /^第 2 行第 11 列的 “ 读不懂：要用英文标点$/],
    ['{ signal: [ { name: "a", wave: "p" }', /少了 \} 或 \]/],
    ['', /少了 \} 或 \]/], ['[]', /花括号/], ['{}', /signal（时序图）/], ['{ signal: {} }', /方括号/], ['{ signal: [] }', /还没有信号/], ['{ signal: [{ wave: 5 }] }', /引号里/],
    ['{ signal: [{ wave: "p", period: "x" }] }', /period 要写一个数/], ['{ signal: [{ wave: "p" }], head: 1 }', /head 后面要写花括号/],
    ['{ reg: [{ name: "a" }] }', /位数/], ['{ reg: [] }', /字段的列表/], ['{ assign: 1 }', /方括号/]
  ])('that cannot be drawn is said to be wrong: %j', (src, words) => { expect(() => readWave(src)).toThrow(words) })
  it('is not drawn if that would never end', () => {
    for (const src of ['{ signal: [{ wave: "p", period: 1e9 }] }', '{ signal: [{ wave: "p", phase: -1e9 }] }', '{ signal: [{ wave: "p" }], config: { hbounds: [1e9, 2e9] } }', `{ signal: [{ wave: "${'p'.repeat(4000)}" }], config: { hscale: "100" } }`]) expect(() => readWave(src)).toThrow(/太长/)
    for (const src of ['{ reg: [{ bits: 1e9 }] }', '{ reg: [{ bits: 1 }], config: { lanes: 1e9 } }', '{ reg: [{ bits: 1 }], config: { bits: 1e9 } }']) expect(() => readWave(src)).toThrow(/位数太多/)
  })
  it('is looked through for what is not drawn as it was meant', () => {
    expect(issues(`{ signal: [ { name: 'clk', wave: 'P.nHhLl' }, { name: 'd', wave: 'x.3|.x=2', data: 'a b c', node: '.a..b' }, { name: 'DDR', wave: 'x<=.=.>x', data: ['D0', 'D1'] } ], edge: ['a~>b 说明', 'a-|->b'] }`)).toEqual([])
    expect(issues('{ signal: [{ name: "a", wave: "0q1" }] }')).toEqual([expect.stringMatching(/^error .*没有 q 这种波形/)])
    expect(issues('{ signal: [{ name: "a", wave: ".01" }] }')).toEqual([expect.stringMatching(/^error .*不能用 \. 开头/)])
    expect(issues('{ signal: [{ name: "a", wave: "x=x", data: ["A", "B"] }] }')).toEqual([expect.stringMatching(/^warn .*有 2 个 data，wave 里只有 1 个/)])
    expect(issues('{ signal: [{ name: "a", wave: "x=x", data: ["一个写不下的名称"] }] }')).toEqual([expect.stringMatching(/^warn “一个写不下的名称”比它的格子宽/)])
    expect(issues('{ signal: [{ name: "a", wave: "x=x", data: ["一个写不下的名称"] }], config: { hscale: 2 } }')).toEqual([])
    expect(issues('{ signal: [{ name: "a", wave: "01", node: "a" }], edge: ["a->c"] }')).toEqual([expect.stringMatching(/^error 箭头 a->c 用到的点 c/)])
    expect(issues('{ signal: [{ name: "a", wave: "01", node: "ab" }], edge: ["a=>b"] }')).toEqual([expect.stringMatching(/^warn 没有 => 这种箭头/)])
  })
  it('has something in the part that is shown', () => {
    const part = (hbounds: string, wave = 'p...') => issues(`{ signal: [{ name: "clk", wave: "${wave}" }, { wave: "01", period: 2 }], config: { hbounds: ${hbounds} } }`)
    expect(part('[1, 4]')).toEqual([])
    expect(part('[9, 12]')).toEqual(['error hbounds 从第 9 格画起，波形一共只有 4 格，图上什么也没有'])
    expect(part('[2, 12]')).toEqual(['warn hbounds 画到第 12 格，波形一共只有 4 格，后面是空的'])
    expect(part('[3, 1]')).toEqual(['error hbounds 要写成 [从第几格, 到第几格]，后一个要大一些'])
  })
  it('says in a few words what it is about', () => {
    expect(aboutWave('{ signal: [{ name: "clk", wave: "p" }, ["组", { name: "a<sub>1</sub>" }], {}], head: { tick: 0 } }')).toBe('clk、a1')
    expect(aboutWave('{ signal: [{ name: "clk", wave: "p" }], head: { text: ["tspan", "写", ["tspan", { class: "h1" }, "时序"]] } }')).toBe('写时序')
    expect(aboutWave('{ reg: [{ bits: 1, name: "EN" }, { bits: 7 }] }')).toBe('EN')
    expect(aboutWave('{ assign: [["out", "a"]] }')).toBe('out')
    expect(aboutWave('{')).toBe('')
  })
  it('has examples to begin with that are right', () => {
    for (const kind of ['wave', 'register']) expect(issues(starters()[kind][1])).toEqual([])
  })
})

describe('diagrams', () => {
  it('can be switched off one by one', () => {
    expect([...drawnBy(defaultSettings)].sort()).toEqual([...DIAGRAMS].sort())
    expect([...drawnBy({ ...defaultSettings, wavedrom: false })].sort()).toEqual(['flow', 'flowchart', 'mermaid', 'sequence'])
  })
  it('stay off if they were with the one switch of before', () => {
    const now = (raw: unknown) => sanitizeSettings(migrateSettings(raw))
    expect(now({ version: 3, diagrams: false })).toMatchObject({ mermaid: false, wavedrom: false, flowcharts: false })
    expect(now({ version: 3, diagrams: true })).toEqual(defaultSettings)
    expect(now({ version: 4, mermaid: false })).toMatchObject({ mermaid: false, wavedrom: true })
  })
})
