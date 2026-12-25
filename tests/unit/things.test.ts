import { describe, expect, it } from 'vitest'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { collectEquations } from '../../src/renderer/editor/equations'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { byChapter, collectThings, type ThingKind } from '../../src/renderer/editor/things'

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() } as Parameters<typeof collectThings>[1]
const things = (md: string, o = {}) => { const { doc } = parseMarkdown(md); return collectThings(doc, opts, { captions: true, diagrams: DIAGRAMS, equations: collectEquations(doc, false), ...o }) }
const list = (md: string, kind: ThingKind, o = {}) => things(md, o).filter((x) => x.kind === kind).map((x) => (x.number ? `[${x.number}] ` : '') + x.text)

describe('what a document has besides headings', () => {
  it('pictures and diagrams', () => {
    const md = '![滤波前后](a.png)\n\n文字 ![](图/1-2-%E6%9E%B6%E6%9E%84.png) 和 [![徽章](b.svg)](x)\n\n![图 7 旧编号](c.png)\n\n| ![表里的](d.png) |\n| --- |\n| 1 |\n\n> <img src="e.png" alt="引用里" width="50%">\n\n' +
      '```mermaid\ngraph LR\n  A[采样] --> B{够了?}\n  B --> C[(存储)]\n```\n\n```js\nx\n```\n\n<div class="x"><img src="f.png"><p>更多</p></div>\n'
    expect(list(md, 'figure')).toEqual(['[图 1] 滤波前后', '1-2-架构.png', '徽章', '[图 7] 旧编号', '表里的', '[图 2] 引用里', '采样、够了?、存储', 'f.png'])
    expect(list(md, 'figure', { captions: false, diagrams: new Set<string>() })).toEqual(['滤波前后', '1-2-架构.png', '徽章', '[图 7] 旧编号', '表里的', '引用里', 'f.png'])
    expect(list('```mermaid\n---\ntitle: "状态机"\n---\nstateDiagram-v2\n  空闲 --> 运行\n```\n\n```mermaid\nsequenceDiagram\n  title 握手\n  A->>B: 你好\n```\n', 'figure')).toEqual(['状态机', '握手'])
  })
  it('tables, by the title above them or else by their head', () => {
    const t = '| 参数 | **值** | |\n| - | - | - |\n| 1 | 2 | 3 |\n\n'
    expect(list(`${t}表 2-1　*噪声*参数\n\n${t}说明：\n\n${t}- 项\n\n  表A 内层\n\n  ${t.trim().replaceAll('\n', '\n  ')}\n`, 'table')).toEqual(['参数、值', '[表 2-1] 噪声参数', '参数、值', '[表A] 内层'])
  })
  it('formulas with their numbers and their first line', () => {
    const f = things('$$\na=b\\label{a}\n$$\n\n- $$\n  \\begin{align}\n  x&=1\\\\\n  y&=2\\nonumber\\\\\n  z&=\\begin{cases}1\\\\2\\end{cases}\n  \\end{align}\n  $$\n\n$$\n\n$$\n\n$$c \\tag{甲}$$\n\n$$\\begin{alignat}{2} p&\\&q \\\\ r \\end{alignat}$$\n').filter((x) => x.kind === 'formula')
    expect(f.map((x) => `${x.number} ${x.tex}`)).toEqual(['(1) a=b', '(2)–(3) x=1', '(甲) c', '(4)–(5) p\\&q'])
  })
  it('tasks that are not done', () => {
    expect(list('- [ ] 补 **曲线**\n- [x] 写完\n- [ ] 改名\n  - [ ] 里层\n- 普通\n\n1. [ ] 有序\n', 'task')).toEqual(['补 曲线', '改名', '里层', '有序'])
  })
  it('come in the order of the document, each with its place', () => {
    const md = '# 甲\n\n$$a$$\n\n- [ ] 一\n\n  $$b$$\n\n  ![图](x.png)\n\n| a |\n| - |\n\n$$c$$\n'
    const { doc } = parseMarkdown(md)
    const all = things(md)
    expect(all.map((x) => x.kind).join()).toBe('formula,task,formula,figure,table,formula')
    expect(all.map((x) => doc.nodeAt(x.pos)!.type.name).join()).toBe('math_block,list_item,math_block,paragraph,table,math_block')
  })
  it('are counted within their chapter', () => {
    const md = '$$a$$\n\n# 甲\n\n$$b$$\n\n![图](x.png)\n\n$$c$$\n\n## 乙\n\n字\n\n# 丙\n\n$$d$$\n\n![图](y.png)\n'
    const { doc } = parseMarkdown(md)
    const of = (kind: ThingKind) => byChapter(things(md), kind, collectHeadings(doc, opts)).map((x) => `${x.chapter}:${x.nth} ${x.thing.tex ?? x.thing.src}`)
    expect(of('formula')).toEqual(['-1:1 a', '0:1 b', '0:2 c', '2:1 d'])
    expect(of('figure')).toEqual(['0:1 x.png', '2:1 y.png'])
  })
})
