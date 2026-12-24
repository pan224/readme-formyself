import { describe, expect, it } from 'vitest'
import { common } from '../../src/renderer/editor/diff'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { changedPlaces, mergeVersions, wordChanges, type Mark } from '../../src/renderer/editor/versions'
import type { Node as PMNode } from 'prosemirror-model'

const o = { math: true, sub: true, sup: true, highlight: true }
let seed = 7
const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }

/** The length of the longest common subsequence, by the slow way. */
function longest(a: string[], b: string[]): number {
  let row = new Array(b.length + 1).fill(0)
  for (const x of a) { const next = [0]; b.forEach((y, j) => next.push(x === y ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next }
  return row[b.length]
}

describe('what is common', () => {
  it('is as much as there can be, in order', () => {
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [0, 1].map(() => Array.from({ length: random(14) }, () => 'abcd'[random(4)]))
      const pairs = common(a, b)
      expect(pairs.length, `${a.join('')} ${b.join('')}`).toBe(longest(a, b))
      pairs.forEach(([x, y], k) => { expect(a[x]).toBe(b[y]); if (k) { expect(x).toBeGreaterThan(pairs[k - 1][0]); expect(y).toBeGreaterThan(pairs[k - 1][1]) } })
    }
  })
  it('gives up in time when nothing is the same', () => {
    const [a, b] = ['a', 'b'].map((x) => Array.from({ length: 20_000 }, (_, i) => x + i))
    const began = performance.now()
    expect(common(['s', ...a, 'e'], ['s', ...b, 'e'])).toEqual([[0, 0], [20_001, 20_001]])
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

/** The old text with `[-…-]` around what went and `{+…+}` for what came. */
const words = (a: string, b: string) => {
  let out = ''
  let pos = 0
  for (const e of wordChanges(a, b, o)) { out += a.slice(pos, e.from) + (e.to > e.from ? `[-${a.slice(e.from, e.to)}-]` : '') + (e.text ? `{+${e.text}+}` : ''); pos = e.to }
  return out + a.slice(pos)
}

describe('words', () => {
  it('are marked where they went and came', () => {
    expect(words('今天天气很好', '今天天气不好')).toBe('今天天气[-很-]{+不+}好')
    expect(words('the quick fox', 'the very quick fox')).toBe('the {+very +}quick fox')
    expect(words('一句话。再一句。', '一句话。')).toBe('一句话。[-再一句。-]')
    expect(words('', '新')).toBe('{+新+}')
  })
  it('leave formulas and pictures whole, and do not show signs', () => {
    expect(words('量 $x_1$ 是', '量 $x_2$ 是')).toBe('量 [-$x_1$-]{+$x_2$+} 是')
    expect(words('![a](b.png) 图', '![a](c.png) 图')).toBe('[-![a](b.png)-]{+![a](c.png)+} 图')
    expect(words('很 **重要** 的', '很 **不重要** 的')).toBe('很 **{+不+}重要** 的')
    expect(words('很重要的', '很**重要**的')).toBe('很重要的')
    expect(words('[词](a.md)', '[词](b.md)')).toBe('[词](a.md)')
  })
  it('do not fall into crumbs', () => {
    expect(words('先把门关上再说', '最后把灯打开再说')).toBe('[-先把门关上-]{+最后把灯打开+}再说')
  })
})

const doc = (md: string) => parseMarkdown(md).doc
/** Every block with a sign for its mark; blocks in blocks are indented. */
const show = (a: string, b: string) => {
  const before = doc(a)
  const { doc: d, marks } = mergeVersions(before, doc(b), o)
  d.check()
  const sign = (m: Mark | undefined) => (m ? { gone: '-', new: '+', changed: '~' }[m.kind] : ' ')
  const out: string[] = []
  const visit = (node: PMNode, pos: number, depth: number) => {
    const own = marks.find((m) => m.block && m.from === pos && m.to === pos + node.nodeSize)
    const inside = marks.filter((m) => !m.block && m.from > pos && m.to < pos + node.nodeSize)
    if (node.isTextblock || node.isLeaf) out.push(`${sign(own)}${'  '.repeat(depth)}${node.textContent}${inside.length ? ' *' : ''}`)
    else { out.push(`${sign(own)}${'  '.repeat(depth)}${node.type.name}`); node.forEach((c, o2) => visit(c, pos + 1 + o2, depth + 1)) }
  }
  d.forEach((node, at) => visit(node, at, 0))
  return { text: out.join('\n'), doc: d, marks, before }
}

describe('blocks', () => {
  it('stay, go, come and change', () => {
    expect(show('# 题\n\n第一段文字在这里。\n\n要删的。\n\n尾', '# 题\n\n第一段文字改在这里。\n\n尾\n\n新加的').text).toBe(' 题\n 第一段文字在这里。 *\n-要删的。\n 尾\n+新加的')
    expect(show('甲', '甲').marks).toEqual([])
    expect(show('## 一样的题', '### 一样的题').text).toBe('~一样的题')
    expect(show('```js\na\n```', '```js\nb\n```').text).toBe('-a\n+b')
  })
  it('go into lists, quotes and tables', () => {
    expect(show('- 一\n- 二\n- 三', '- 一\n- 三\n- 四').text).toBe(' bullet_list\n   list_item\n     一\n-  list_item\n     二\n   list_item\n     三\n+  list_item\n     四')
    expect(show('> 引用里的一段话\n>\n> 第二', '> 引用里的这段话\n>\n> 第二').text).toBe(' blockquote\n   引用里的一段话 *\n   第二')
    expect(show('- [ ] 待办', '- [x] 待办').text).toBe(' bullet_list\n~  list_item\n     待办')
    const table = show('| 名 | 值 |\n|---|---|\n| 甲 | 1 |\n| 乙 | 2 |', '| 名 | 数 |\n|---|---|\n| 甲 | 5 |\n| 乙 | 2 |\n| 丙 | 3 |')
    expect(table.doc.child(0).childCount).toBe(4)
    expect(table.marks.filter((m) => m.block).map((m) => [m.kind, table.doc.nodeAt(m.from)!.textContent])).toEqual([['new', '丙3']])
    expect(show('| 名 | 值 |\n|---|---|\n| 甲 | 1 |\n| 乙 | 2 |', '| 名 | 值 |\n|---|---|\n| 新 | 1 |\n| 甲 | 1 |\n| 乙 | 3 |').text.split('\n').filter((l) => /^[-+~]|\*$/.test(l))).toEqual(['+  table_row', '       2 *'])
  })
  it('puts only one front matter at the top', () => {
    const { doc: d } = show('---\ntitle: 甲\n---\n\n文', '---\ntitle: 乙\n---\n\n文')
    expect(d.children.map((c) => c.type.name)).toEqual(['front_matter', 'paragraph'])
  })
  it('counts changes that lie side by side as one', () => {
    const { doc: d, marks } = show('一段话在这里\n\n二\n\n三\n\n四\n\n五', '一段话不在这里\n\n二二二\n\n三\n\n四\n\n六六')
    expect(changedPlaces(d, marks).length).toBe(2)
  })
  it('gives back both documents: without what came the earlier one, without what went the later one', () => {
    const line = () => ['文字很多的一段话', '另外一段', 'abc def', '$x_1$ 公式', '**粗** 体'][random(5)] + random(4)
    const block = (): string => [() => line(), () => `# ${line()}`, () => `- ${line()}\n- ${line()}`, () => `> ${line()}`, () => `| ${line()} | 乙 |\n| --- | --- |\n| ${line()} | 2 |`, () => `\`\`\`\n${line()}\n\`\`\``][random(6)]()
    for (let i = 0; i < 400; i++) {
      const a = Array.from({ length: 1 + random(8) }, block)
      const b = a.flatMap((x) => [[x], [], [x, block()], [block()], [x.replace('文字', '话')]][random(5)])
      if (!b.length) b.push('空')
      const [before, after] = [doc(a.join('\n\n<!-- -->\n\n')), doc(b.join('\n\n<!-- -->\n\n'))]
      const { doc: d, marks } = mergeVersions(before, after, o)
      d.check()
      const without = (kind: string) => {
        const out: PMNode[] = []
        d.forEach((node, at) => { if (!marks.some((m) => m.block && m.kind === kind && m.from === at && m.to === at + node.nodeSize)) out.push(node) })
        return out
      }
      const [old, late] = [without('new'), without('gone')]
      expect(old.map((x) => x.type.name)).toEqual(before.children.map((x) => x.type.name))
      expect(late.map((x) => x.type.name)).toEqual(after.children.map((x) => x.type.name))
      // Blocks that were changed inside show the earlier text; in lists and tables rows were added.
      old.forEach((x, k) => { if (x.isTextblock) expect(x.eq(before.child(k))).toBe(true) })
      late.forEach((x, k) => { if (!x.eq(after.child(k))) expect(before.children.some((y) => y.type === x.type)).toBe(true) })
    }
  })
})
