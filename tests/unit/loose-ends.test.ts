import { describe, expect, it, vi } from 'vitest'
import { collectEquations } from '../../src/renderer/editor/equations'
import { collectHeadings } from '../../src/renderer/editor/headings'
import type { InlineOptions } from '../../src/renderer/editor/inline'
import { countUp, filesIn, keyOf, looseEnds, type Lost } from '../../src/renderer/editor/loose-ends'
import { parseMarkdown } from '../../src/renderer/editor/parse'

// There is no page here to be cleaned.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (s: string) => s }) }))

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map(), notes: new Map() } as unknown as InlineOptions
const all = (text: string, files: [string, Lost][] = []) => {
  const { doc } = parseMarkdown(text)
  return looseEnds(doc, opts, { headings: collectHeadings(doc, opts), equations: collectEquations(doc, false), files: new Map(files), numbers: [] })
}
const said = (text: string, files?: [string, Lost][]) => all(text, files).map((x) => `${x.end}: ${x.text}`)

describe('What is still open', () => {
  it('notes and tasks', () => {
    const text = '# 题\n\n这里要补图。<!-- 换成新的测量 -->然后。\n\n<!-- 整段\n重写 -->\n\n- [ ] 量**温漂**\n- [x] 已经做了\n- 一般\n  - [ ] 里面一层\n\n<!-- more -->\n\n```\n<!-- 代码里的 -->\n- [ ] 不是\n```\n'
    expect(said(text)).toEqual(['remark: 换成新的测量', 'remark: 整段 重写', 'task: 量温漂', 'task: 里面一层'])
    const { doc } = parseMarkdown(text)
    const [note, , task] = all(text)
    expect(doc.textBetween(note.from, note.to)).toBe('<!-- 换成新的测量 -->')
    expect(doc.textBetween(task.from, task.to)).toBe('量**温漂**')
  })
  it('links to nowhere in the document itself', () => {
    expect(said('[`代码`](#无) 和 [**粗**](#无)')).toEqual(['link: 代码', 'link: 粗'])
    expect(said('# 一 总览\n\n[去](#一-总览)、[去](#二)、<a id="锚"></a>[锚](#锚)。\n\n$$\nx \\label{a}\n$$\n\n由 \\eqref{a} 和 \\eqref{b}，见 [式](#eq-a)。')).toEqual(['link: 去', 'link: \\eqref{b}'])
  })
  it('files, as far as somebody has looked', () => {
    const text = '[另一篇](b.md#三) 和 [数据](d.csv)，![图](p/a.png)、![](p/b%20c.png)，[网站](https://a.b/c.md)，![](https://a.b/c.png)。\n\n<img src="q.png">\n\n[另一篇](b.md#三)'
    expect(filesIn(parseMarkdown(text).doc, opts).map((x) => `${x.as} ${x.address}`)).toEqual(['doc b.md#三', 'file d.csv', 'picture p/a.png', 'picture p/b%20c.png', 'picture q.png'])
    expect(said(text)).toEqual([])
    expect(all(text, [[keyOf('doc', 'b.md#三'), 'part'], [keyOf('file', 'd.csv'), 'file'], [keyOf('picture', 'p/a.png'), null], [keyOf('picture', 'p/b%20c.png'), 'file'], [keyOf('picture', 'q.png'), 'file']]).map((x) => `${x.text}：${x.why}`)).toEqual([
      '另一篇：b.md 里没有“三”', '数据：找不到 d.csv', 'b c.png：找不到 p/b c.png', 'q.png：找不到 q.png', '另一篇：b.md 里没有“三”'
    ])
  })
  it('formulas that cannot be set', () => {
    expect(said('$a+b$ 和 $\\frac{a}{$。\n\n$$\n\\notthere{x}\n$$\n\n$$\n\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\n$$')).toEqual(['formula: \\frac{a}{', 'formula: \\notthere{x}'])
  })
  it('counted up in one line', () => {
    expect(countUp(all('<!-- 一 -->\n\n甲<!-- 二 -->\n\n- [ ] 做\n\n[去](#无)'))).toBe('1 个断链、1 个待办、2 条批注')
    expect(countUp([])).toBe('')
  })
})
