import { describe, expect, it } from 'vitest'
import { collectDocLinks } from '../../src/renderer/editor/doc-links'
import { parseMarkdown } from '../../src/renderer/editor/parse'

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map([['R', { href: '丙.md', title: '' }]]) } as Parameters<typeof collectDocLinks>[1]
const all = (md: string) => { const { doc } = parseMarkdown(md); return collectDocLinks(doc, opts).map((x) => ({ ...x, doc })) }
const said = (md: string) => all(md).map((x) => `${x.address} ${x.text.slice(0, x.start)}[${x.text.slice(x.start, x.end)}]${x.text.slice(x.end)}`)

describe('the links in a document', () => {
  it('are found with the words around them, however they are written', () => {
    expect(said('先读 **[乙 `x`](<../乙 b.md#三> "题")** 再说')).toEqual(['../乙 b.md#三 先读 [乙 x] 再说'])
    expect(said('看[丙][r]，<a href="丁.md">**这里**</a>也有，[](戊.md)。')).toEqual(['丙.md 看[丙]，这里也有，。', '丁.md 看丙，[这里]也有，。', '戊.md 看丙，这里也有，[戊.md]。'])
    expect(said('> - 里面[一](1.md)\n>   第二行[二](D:/x/2.md)')).toEqual(['1.md 里面[一] 第二行二', 'D:/x/2.md 里面一 第二行[二]'])
    expect(said('# 标题[甲](甲.md)\n\n<div class="x">\n<a class="y" href="乙.md">乙\n<b>文</b></a>\n</div>\n')).toEqual(['甲.md 标题[甲]', '乙.md [乙 文]'])
    expect(said('[![图](a.png)](乙.md)')).toEqual(['乙.md [图]'])
  })
  it('are those that may lead to another document', () => {
    expect(said('[a](#b) [c](https://d.e/f.md) <https://g.h> [i](mailto:j@k.md) `[l](m.md)` \\[n](o.md) [p](file:///C:/q.md) ![r](s.md)\n\n```\n[t](u.md)\n```\n').map((x) => x.split(' ')[0])).toEqual(['file:///C:/q.md'])
  })
  it('in a table come with the beginning of their row', () => {
    expect(said('| 项目 | 出处 |\n| --- | --- |\n| **增益** | 见[方法](乙.md) |\n| [噪声](丙.md) | 无 |\n')).toEqual(['乙.md 增益 | 见[方法]', '丙.md [噪声]'])
  })
  it('are cut to what is around them', () => {
    const [x] = all('字'.repeat(100) + '[甲](甲.md)' + '尾'.repeat(400))
    expect([x.text.slice(0, x.end), x.text.length]).toEqual(['…' + '字'.repeat(24) + '甲', 200])
  })
  it('have their place in the document', () => {
    for (const x of all('零\n\n- 一[甲](甲.md)\n\n  | a |\n  | - |\n  | b[乙](乙.md) |\n\n再[**丙**](丙.md)\n')) expect(x.doc.textBetween(x.pos, x.pos + 3)).toMatch(/^\[(?:甲\]|乙\]|\*\*)$/)
  })
})
