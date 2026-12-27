import { history, redo, undo } from 'prosemirror-history'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import { drawnBy } from '../../src/renderer/editor/diagrams'
import { equationNumbers, equationsOf } from '../../src/renderer/editor/equation-numbers'
import { collectEquations } from '../../src/renderer/editor/equations'
import type { InlineOptions } from '../../src/renderer/editor/inline'
import { figureNumbers } from '../../src/renderer/editor/figure-numbers'
import { type LiveContext } from '../../src/renderer/editor/live'
import { linkKeeper } from '../../src/renderer/editor/link-keeper'
import { mentionKeeper, staleMentions } from '../../src/renderer/editor/mention-keeper'
import { collectMentions, collectNumbered, findNumbered, mentionIssues } from '../../src/renderer/editor/mentions'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { atOnce } from '../../src/renderer/editor/proof'
import { collectThings } from '../../src/renderer/editor/things'

// There is no page here to be cleaned.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (s: string) => s }) }))

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map(), notes: new Map() } as unknown as InlineOptions
const read = (text: string) => parseMarkdown(text).doc
const all = (doc: ReturnType<typeof read>, equations = collectEquations(doc, false)) => collectNumbered(doc, opts, collectThings(doc, opts, { captions: true, diagrams: drawnBy({ mermaid: true, wavedrom: true, flowcharts: true }), equations }), equations)
const found = (text: string) => collectMentions(read(text), opts).filter((m) => !m.foreign).map((m) => `${m.kind[0]}${m.number}`)
const wrong = (text: string) => { const doc = read(text); return mentionIssues(doc, opts, all(doc)).map((x) => `${x.text}：${x.why}`) }
const pictures = (k: number, from = 1) => Array.from({ length: k }, (_v, i) => `![照片 ${'甲乙丙丁戊己庚'[from + i - 1]}](p${from + i}.png)`).join('\n\n')

describe('Figures spoken of by a number', () => {
  it('are found as people write them', () => {
    expect(found('如图 3 所示，表2 列出了结果，见图 4(b)，由式 (5) 和公式（6）得到。图 1 是总览。')).toEqual(['f3', 't2', 'f4', 'f1', 'f5', 'f6'])
    expect(found('图 3 只画了一半，图 4 根据实测，表 5 分为两栏。')).toEqual(['f3', 'f4', 't5'])
    expect(found('对照**图 2** 和图 3-2，查表 4.1。')).toEqual(['f2', 'f3-2', 't4.1'])
    expect(found('See Figure 2, Table 3 and Eq. (4).')).toEqual(['f2', 't3', 'f4'])
  })
  it('are no counted things, and no other words', () => {
    expect(found('共有图 3 张，表 2 个，代表 3 组，仪表 1，形式 (1)，嵌入式 (1)，两种方式 (2)，图 3D，列表 2，图 3–5，图 2 到 4，格式 (2)，图 15% 以上。')).toEqual([])
  })
  it('may stand behind any word', () => {
    const words = '说明 通过 给出 画出 比较 分析 其中 本文 对应 类似 上面 只有 注意 修改 参阅 代入 不是 除了 利用 根据 观察 得到 此时 以上 上述 需要 直接 由此 关于 加上 图中 例如 列出 补上 就是'.split(' ')
    for (const w of words) expect(collectMentions(read(`${w}图 3 可知。\n\n${w}表 3 可知。\n\n${w}式 (2) 可知。`), opts).filter((m) => !m.loose).length, w).toBe(3)
    expect(found('联立式 (1)，由关系式 (2) 和方程式 (3)，解式 (4)。')).toEqual(['f1', 'f2', 'f3', 'f4'])
  })
  it('may be the third of its kind as well, which nobody is told is missing', () => {
    const doc = read(`${pictures(3)}\n\n流程图 2，时序图 5。`)
    expect(collectMentions(doc, opts).map((m) => `${m.number} ${m.loose}`)).toEqual(['2 true', '5 true'])
    expect(mentionIssues(doc, opts, all(doc))).toEqual([])
  })
  it('are of another document if the sentence says so', () => {
    for (const x of ['《用户手册》的图 5', '数据手册图 5', '文献 [3] 的表 2', '见 §8.1 表 30', '按图 12（《说明》）', '表 4.5（印刷页 56）', '[原理](b.md) 图 5', 'UG470 图 5']) expect(found(x + '。'), x).toEqual([])
    expect(found('见手册。图 5 是我们的。')).toEqual(['f5'])
    expect(found('按标准的图 5 和 GB/T 1234 图 6。')).toEqual([])
    // The same words mean something else as well.
    expect(found('探头和标准温度计放在一起，接法见图 3。协议栈见图 4，规范化以后如图 5。')).toEqual(['f3', 'f4', 'f5'])
    // A chapter may be one of this document, but that a number is missing there cannot be said.
    expect(found('第 3 章的图 5。')).toEqual(['f5'])
    expect(wrong(`${pictures(2)}\n\n见第 3 章的图 3，附录里的图 4。`)).toEqual([])
  })
  it('are not in links, code and captions', () => {
    expect(found('[图 3](#a)、`图 4`。\n\n图 5 测试台\n\n```\n见图 6\n```')).toEqual([])
    expect(found('- 图 5 里的毛刺\n- 图 6')).toEqual(['f5', 'f6'])
  })

  it('lead to the picture, table or formula with that number', () => {
    const doc = read(`${pictures(2)}\n\n表 7 占用\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nx \\label{a}\n$$\n\n![](q.png)\n图 9 写在下面\n\n### 1.2 表 3：分辨率\n\n文字`)
    const list = all(doc)
    const at = (kind: 'figure' | 'table' | 'formula', number: string) => { const x = findNumbered(list, { kind, number }); return x && doc.nodeAt(x.pos)!.type.name + (x.counted ? ' counted' : '') }
    expect(at('figure', '2')).toBe('paragraph counted')
    expect(at('table', '7')).toBe('table')
    expect(at('formula', '1')).toBe('math_block counted')
    expect(at('figure', '9')).toBe('paragraph')
    expect(at('table', '3')).toBe('heading')
    expect(at('figure', '3')).toBeUndefined()
  })
  it('are reported if there is none, and only where the others have such numbers', () => {
    expect(wrong(`${pictures(4)}\n\n见图 5，也见图 4。`)).toEqual(['图 5：本文的图只编到 4'])
    expect(wrong('图 1 甲\n\n![](a.png)\n\n图 3 乙\n\n![](b.png)\n\n见图 2。')).toEqual(['图 2：本文没有图 2'])
    expect(wrong('![](a.png)\n\n见图 5 和式 (3)。')).toEqual([])
    expect(wrong(`${pictures(1)}\n\n见图 31，图 3-2。`)).toEqual([])
    expect(wrong('图 3-1 甲\n\n![](a.png)\n\n图 3-2 乙\n\n![](b.png)\n\n见图 3-4。')).toEqual(['图 3-4：本文没有图 3-4'])
  })
})

describe('When something is put in before them', () => {
  const ctx = { pictures: () => ({ captions: true, paper: false }), inline: () => opts, settings: () => ({}) } as unknown as LiveContext
  const open = (text: string) => {
    let state = EditorState.create({ doc: read(text), plugins: [history({ newGroupDelay: 0 }), figureNumbers(ctx), equationNumbers(() => false, () => {}), mentionKeeper(ctx, () => {}), linkKeeper(ctx, { places: () => ({ headings: [], named: [] }), links: () => 'user' })] })
    const apply = (tr: Transaction) => { state = state.apply(tr) }
    const at = (words: string) => { let pos = -1; state.doc.descendants((x, p) => { if (pos < 0 && x.isTextblock && x.textContent.includes(words)) pos = p; return pos < 0 }); return pos }
    return {
      get state() { return state }, apply, at,
      insert: (text: string, before: string) => apply(state.tr.insert(at(before), read(text).children)),
      remove: (words: string) => { const p = at(words); apply(state.tr.delete(p, p + state.doc.nodeAt(p)!.nodeSize)) },
      stale: () => staleMentions(state).map((x) => `${x.text.replace(/\*|\(b\)/g, '')}→${x.now ?? '-'}`),
      fix: () => {
        const issues = mentionIssues(state.doc, opts, all(state.doc, equationsOf(state)), staleMentions(state))
        const { tr } = state
        for (const e of issues.flatMap((x) => x.edits).sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
        apply(tr)
        return issues.map((x) => x.why)
      },
      text: () => state.doc.lastChild!.textContent, undo: () => undo(state, apply), redo: () => redo(state, apply)
    }
  }
  const DOC = `${pictures(3)}\n\n见图 1、图 2 和**图 3**(b)。`

  it('formulas with numbers of their own that count are followed as well', () => {
    const e = open('$$\na \\tag{1}\n$$\n\n$$\nb \\tag{2}\n$$\n\n由式 (2) 和式 (1) 得。\n')
    e.insert('$$\nx \\tag{1}\n$$', 'b ')
    expect(e.state.doc.textContent).toBe('a \\tag{1}x \\tag{2}b \\tag{3}由式 (2) 和式 (1) 得。')
    expect(e.stale()).toEqual(['式 (2)→3'])
    e.fix()
    expect(e.state.doc.textContent).toContain('由式 (3) 和式 (1) 得。')
    undo(e.state, e.apply); undo(e.state, e.apply)
    expect([e.state.doc.textContent, e.stale()]).toEqual(['a \\tag{1}b \\tag{2}由式 (2) 和式 (1) 得。', []])
  })
  it('those behind it can follow', () => {
    const e = open(DOC)
    e.insert('![照片 新](new.png)', '照片 乙')
    expect(e.stale()).toEqual(['图 2→3', '图 3→4'])
    e.insert('一段话', '照片 甲')
    expect(e.stale()).toEqual(['图 2→3', '图 3→4'])
    e.insert('![照片 又一张](new2.png)', '照片 甲')
    expect(e.stale()).toEqual(['图 1→2', '图 2→4', '图 3→5'])
    expect(e.fix()).toEqual(['这里说的图现在是 2 号', '这里说的图现在是 4 号', '这里说的图现在是 5 号'])
    expect(e.text()).toBe('见图 2、图 4 和**图 5**(b)。')
    expect(e.stale()).toEqual([])
  })
  it('nothing is left to do when it is undone', () => {
    const e = open(DOC)
    e.insert('![照片 新](new.png)', '照片 甲')
    e.undo()
    expect(e.stale()).toEqual([])
    e.redo()
    expect(e.stale()).toEqual(['图 1→2', '图 2→3', '图 3→4'])
  })
  it('what is taken out is gone, until it comes back elsewhere', () => {
    const e = open(DOC)
    e.remove('照片 甲')
    expect(e.stale()).toEqual(['图 1→-', '图 2→1', '图 3→2'])
    e.insert('![照片 甲](p1.png)', '见图')
    expect(e.stale()).toEqual(['图 1→3', '图 2→1', '图 3→2'])
    e.fix()
    expect(e.text()).toBe('见图 3、图 1 和**图 2**(b)。')
    expect(e.stale()).toEqual([])
  })
  it('a number that somebody has changed since is what is meant', () => {
    const e = open(DOC)
    e.insert('![照片 新](new.png)', '照片 甲')
    const p = e.at('见图')
    e.apply(e.state.tr.insertText('4', p + 4, p + 5))
    expect(e.text()).toBe('见图 4、图 2 和**图 3**(b)。')
    expect(e.stale()).toEqual(['图 2→3', '图 3→4'])
    e.insert('![照片 再](new3.png)', '照片 新')
    expect(e.stale()).toEqual(['图 4→5', '图 2→4', '图 3→5'])
  })
  it('what may mean something else is left for a person to decide', () => {
    const e = open(`${pictures(3)}\n\n见图 2 和流程图 3。`)
    e.insert('![照片 新](new.png)', '照片 甲')
    expect(e.stale()).toEqual(['图 2→3', '图 3→4'])
    expect(mentionIssues(e.state.doc, opts, all(e.state.doc, equationsOf(e.state)), staleMentions(e.state)).map(atOnce)).toEqual([true, false])
  })
  it('what was put right comes back with its meaning when that is undone', () => {
    const e = open(DOC)
    e.insert('![照片 新](new.png)', '照片 乙')
    e.fix()
    e.undo()
    expect(e.stale()).toEqual(['图 2→3', '图 3→4'])
    e.undo()
    expect(e.stale()).toEqual([])
    expect(e.text()).toBe('见图 1、图 2 和**图 3**(b)。')
  })
  it('a number that nothing had does not get a meaning by an undo', () => {
    const e = open(`${pictures(3)}\n\n见图 4，那张还没有。`)
    e.insert('![照片 新](new.png)', '照片 甲')
    e.undo()
    expect(e.stale()).toEqual([])
    const f = open(`${pictures(3)}\n\n见图 2 和图 4。`)
    f.insert('![照片 新](new.png)', '照片 甲')
    f.fix()
    f.undo()
    f.undo()
    expect(f.stale()).toEqual([])
    expect(f.text()).toBe('见图 2 和图 4。')
  })
  it('writing beside a picture takes it out of the count for a while', () => {
    const e = open(DOC)
    const end = () => { const p = e.at('(p1.png)'); return p + e.state.doc.nodeAt(p)!.nodeSize - 1 }
    e.apply(e.state.tr.insertText('字', end()))
    expect(e.stale()).toEqual(['图 1→-', '图 2→1', '图 3→2'])
    const p = e.at('照片 甲')
    e.apply(e.state.tr.insertText('改过的', p + 6, p + 6))
    e.apply(e.state.tr.delete(end() - 1, end()))
    expect(e.stale()).toEqual([])
  })
  it('formulas are counted as well', () => {
    const e = open('$$\na \\label{a}\n$$\n\n$$\nb \\label{b}\n$$\n\n由式 (2) 得到。')
    e.apply(e.state.tr.insert(0, read('$$\nc \\label{c}\n$$').children))
    expect(e.stale()).toEqual(['式 (2)→3'])
    e.fix()
    expect(e.text()).toBe('由式 (3) 得到。')
  })

  it('is known while the number is written by which a new formula has the same one', () => {
    const START = '$$\na \\tag{1}\n$$\n\n$$\nb \\tag{2}\n$$\n\n由式 (2) 和式 (1) 得。\n'
    for (const steps of [1, 40]) {
      const e = open(START)
      const caret = (pos: number) => e.apply(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos)))
      const before = e.state.doc
      const place = e.at('b ')
      e.apply(e.state.tr.insert(place, read('$$\n\n$$').children))
      caret(place + 1)
      const letters = 'x \\tag{2}'
      for (const c of steps === 1 ? [letters] : letters) {
        // The editor closes the bracket at once, so the number is one from its first letter.
        if (c === '{') { e.apply(e.state.tr.insertText('{}')); caret(e.state.selection.head - 1) }
        else if (c === '}') caret(e.state.selection.head + 1)
        else e.apply(e.state.tr.insertText(c))
      }
      expect(e.stale()).toEqual([])
      caret(e.at('由式') + 1)
      expect(e.state.doc.textContent).toBe('a \\tag{1}x \\tag{2}b \\tag{3}由式 (2) 和式 (1) 得。')
      expect(e.stale()).toEqual(['式 (2)→3'])
      while (e.undo()) { /* all the way */ }
      expect(e.state.doc.eq(before)).toBe(true)
      expect(e.stale()).toEqual([])
      while (e.redo()) { /* and back */ }
      expect(e.stale()).toEqual(['式 (2)→3'])
      e.fix()
      expect(e.text()).toBe('由式 (3) 和式 (1) 得。')
    }
  })
  it('at whatever is done, each one is known to mean what it meant', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 1)
    const random = (k: number) => { seed = (seed * 48271 + 11) % 2147483647; return seed % k }
    for (let run = 0; run < Number(process.env.FUZZ_RUNS ?? 60); run++) {
      let made = 0
      const picture = () => `![照片 P${made++}x](p.png)`
      const e = open(`${[picture(), picture(), picture(), picture()].join('\n\n')}\n\n说 P0x，见图 1。\n\n说 P2x，见图 3，以及\n\n说 P3x，见图 4。`)
      const did: string[] = []
      for (let k = 0; k < 14; k++) {
        const blocks: number[] = []
        e.state.doc.forEach((_b, p) => blocks.push(p))
        const shown = blocks.filter((p) => e.state.doc.nodeAt(p)!.textContent.startsWith('!'))
        const what = ['insert', 'insert', 'remove', 'move', 'undo', 'undo', 'redo', 'fix', 'write'][random(9)]
        did.push(what)
        const p = shown[random(shown.length || 1)]
        if (what === 'insert') e.apply(e.state.tr.insert(blocks[random(blocks.length)], read(picture()).children))
        else if (what === 'undo') e.undo()
        else if (what === 'redo') e.redo()
        else if (what === 'fix') e.fix()
        else if (what === 'write') e.apply(e.state.tr.insertText('写', e.state.doc.content.size - 1))
        else if (p !== undefined) {
          const node = e.state.doc.nodeAt(p)!
          const { tr } = e.state
          tr.delete(p, p + node.nodeSize)
          if (what === 'move') { const to: number[] = []; tr.doc.forEach((_b, q) => to.push(q)); tr.insert(to[random(to.length)], node) }
          e.apply(tr)
        }
        const names: string[] = []
        e.state.doc.forEach((b) => { const m = /^!\[照片 (P\d+x)/.exec(b.textContent); if (m) names.push(m[1]) })
        e.state.doc.forEach((b, at) => {
          const m = /^说 (P\d+x)，见图 (\d+)/.exec(b.textContent)
          if (!m) return
          const stale = staleMentions(e.state).find((x) => x.from > at && x.to < at + b.nodeSize)
          const right = names.includes(m[1]) ? String(names.indexOf(m[1]) + 1) : null
          expect(stale ? stale.now : m[2], `${run}: ${did.join(' ')}: ${m[1]} in ${names.join(' ')}`).toBe(right)
        })
      }
    }
  })
})
