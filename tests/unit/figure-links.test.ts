import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { describe, expect, it, vi } from 'vitest'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
import { equationNumbers, equationsOf } from '../../src/renderer/editor/equation-numbers'
import { collectEquations } from '../../src/renderer/editor/equations'
import { collectFigureLinks, collectReferences, figureAt, leadTo, linkIssues, linkMentions, nameFigures, spellOut } from '../../src/renderer/editor/figure-links'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { followed, linkKeeper, originFollowed } from '../../src/renderer/editor/link-keeper'
import { figureNumbers, type LiveContext } from '../../src/renderer/editor/live'
import { numberingKey } from '../../src/renderer/editor/live-key'
import { collectNumbered } from '../../src/renderer/editor/mentions'
import type { Origin } from '../../src/renderer/editor/origin'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { serializeMarkdown } from '../../src/renderer/editor/serialize'
import { collectThings } from '../../src/renderer/editor/things'
import { grouped } from '../../src/renderer/ui/suggest'
import type { Node as PMNode } from 'prosemirror-model'

// There is no page here to be cleaned.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (s: string) => s }) }))

const opts = { math: true, sub: false, sup: false, highlight: true, refs: new Map() } as never
function places(doc: PMNode, equations = collectEquations(doc, false), captions = true) {
  const headings = collectHeadings(doc, opts)
  const things = collectThings(doc, opts, { captions, diagrams: DIAGRAMS, equations })
  const numbered = collectNumbered(doc, opts, things, equations)
  return { headings, numbered, equations, named: nameFigures(things, collectNumbered(doc, opts, things, equations, true), headings) }
}
const read = (text: string) => parseMarkdown(text).doc
const names = (text: string, captions = true) => places(read(text), undefined, captions).named.map((x) => `${x.written} ${x.name}`.trim())

describe('Names of figures', () => {
  it('are made of their captions, as those of headings are of their words', () => {
    expect(names('# 结构\n\n![探头，浸入的 深度](a.svg)\n\n![结构](b.svg)\n\n![结构](c.svg)\n\n![](d.svg)\n\n![图 3-2 接线](e.svg)')).toEqual(['图 1 探头浸入的-深度', '图 2 结构-1', '图 3 结构-2', '图 3-2 接线'])
    expect(names('表 1 五个点\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n表 2\n\n| a | b |\n|---|---|\n| 1 | 2 |')).toEqual(['表 1 五个点', '表 2 表-2'])
    expect(names('```mermaid\ngraph LR\nA-->B\n```\n\n图 4：流程')).toEqual(['图 4 流程'])
    // Counted by the editor and by hand: each has its name, even if the numbers meet.
    expect(names('![甲甲](a.svg)\n\n```mermaid\ngraph LR\nA-->B\n```\n\n图 1：流程\n\n图 1 甲甲说的是这个。')).toEqual(['图 1 甲甲', '图 1 流程'])
  })
  it('are there without numbers as well', () => {
    expect(names('![甲乙](a.svg)', false)).toEqual(['甲乙'])
  })
  it('are found as they are written, headings first', () => {
    const { headings, named } = places(read('## 接线\n\n![接线](a.svg)\n\n![Probe Depth](b.svg)'))
    const to = (s: string) => { const x = leadTo(s, headings, named); return x && ('heading' in x ? 'heading' : x.figure.name) }
    expect(['接线', '接线-1', 'Probe-Depth', 'probe%2Ddepth', '%E6%8E%A5%E7%BA%BF-1', '没有'].map(to)).toEqual(['heading', '接线-1', 'probe-depth', 'probe-depth', '接线-1', null])
  })
})

describe('Links to figures', () => {
  it('are read with their number', () => {
    const got = (s: string) => collectFigureLinks(read(s), opts).map((x) => [x.id, x.kind ?? '', x.number ?? '', x.digits ? x.digits[1] - x.digits[0] : 0, x.before, x.after])
    expect(got('按[图 12](#深度)那样，见[下图](#深度)和**[见表 3-2(a)](#表)**。')).toEqual([['深度', 'figure', '12', 2, '按', '那样，见下图和见表 3-2(a)'], ['深度', '', '', 0, '按图 12那样，见', '和见表 3-2(a)。'], ['表', 'table', '3-2', 3, '按图 12那样，见下图和', '。']])
    expect(got('[图 1](a.md#b)、`[图 1](#b)`、[图 1][r]\n\n[r]: #b')).toEqual([])
  })
  it('that say another number are reported, and can be put right', () => {
    const issues = (s: string) => { const doc = read(s); const { headings, named } = places(doc); return linkIssues(doc, opts, headings, named).map((x) => `${x.text}→${x.now} ${x.why} ${x.edits.map((e) => doc.textBetween(e.from, e.to) + '>' + e.text)}`) }
    expect(issues('![甲甲](a.svg)\n\n![乙乙](b.svg)\n\n见[图 1](#乙乙)、[图 2(a)](#乙乙)、[表 5](#乙乙)、[图 7](#没有)。')).toEqual(['图 1→图 2 这个链接指向的是图 2 1>2'])
  })
})

describe('What can be referred to', () => {
  it('is listed with what is written for it', () => {
    const doc = read('![通路[1]](a.svg)\n\n$$\na=b \\label{x}\n$$\n\n$$\nc=d\n$$\n\n$$\n\\begin{align}\ne&=f \\\\\ng&=h % 说明\n\\end{align}\n$$\n\n$$\n\\begin{align*}\ni\n\\end{align*}\n$$')
    const { named, equations } = places(doc)
    const list = collectReferences(named, equations)
    // Labels count here already, so another one has to. It gets the number that it has by its place.
    expect(list.map((x) => [x.label, x.detail, x.text])).toEqual([
      ['图 1', '通路[1]', '[图 1](#通路1)'], ['式 (1)', 'a=b', '[式 (1)](#eq-x)'], ['式', 'c=d', '[式 (2)](#eq-eq-1)'], ['式 (2)', 'e&=f', '[式 (2)](#eq-2)'], ['式 (3)', 'g&=h % 说明', '[式 (3)](#eq-3)']
    ])
    const { tr } = EditorState.create({ doc })
    const { also } = list[2]
    tr.insertText(also!.text, also!.from)
    expect(places(tr.doc).named.map((x) => x.name + x.written)).toEqual(['通路1图 1', 'eq-x(1)', 'eq-eq-1(2)', 'eq-3(3)', 'eq-4(4)'])
  })
  it('gets a number that every program can read', () => {
    const list = (md: string) => { const doc = read(md); const { named, equations } = places(doc); return collectReferences(named, equations).map((x) => `${x.text}${x.also ? ' +' + x.also.text : ''}`) }
    const f = (...tags: string[]) => tags.map((t, i) => `$$\n${'abcdefg'[i]}${t && ` \\tag{${t}}`}\n$$\n`).join('\n')
    expect(list(f('', ''))).toEqual(['[式 (1)](#eq-1) + \\tag{1}', '[式 (1)](#eq-1) + \\tag{1}'])
    expect(list(f('1', '', '2'))).toEqual(['[式 (1)](#eq-1)', '[式 (2)](#eq-2) + \\tag{2}', '[式 (2)](#eq-2)'])
    // Where chapters count by themselves nothing is moved: it takes the next that is free.
    expect(list(f('2-1', '', '2-2', '*'))).toEqual(['[式 (2-1)](#eq-2-1)', '[式 (2-3)](#eq-2-3) + \\tag{2-3}', '[式 (2-2)](#eq-2-2)'])
    expect(list('$$\na % 说明\n$$\n')).toEqual(['[式 (1)](#eq-1) +\n\\tag{1}'])
  })
})

const linked = (text: string) => {
  const doc = read(text)
  const { named, numbered } = places(doc)
  const { edits, count, left } = linkMentions(doc, opts, named, numbered)
  const { tr } = EditorState.create({ doc })
  for (const e of [...edits].reverse()) tr.insertText(e.text, e.from, e.to)
  return { text: serializeMarkdown(tr.doc, { blocks: [], tail: '\n', text: '' }).text, count, left }
}
describe('Numbers written by hand', () => {
  const FIGURES = '![甲甲](a.svg)\n\n![乙乙](b.svg)\n\n'
  it('become links where it is certain what they mean', () => {
    expect(linked(`${FIGURES}见图 2、**图 1(a)** 和图 5。手册的图 1 不动。流程图 2、第 3 章的图 1 也不动。\n`)).toEqual({ count: 2, left: 2, text: `${FIGURES}见[图 2](#乙乙)、**[图 1(a)](#甲甲)** 和图 5。手册的图 1 不动。流程图 2、第 3 章的图 1 也不动。\n` })
    expect(linked(`${FIGURES}\`\`\`mermaid\ngraph LR\nA-->B\n\`\`\`\n\n图 1：流程\n\n见图 1 和图 2。\n`)).toMatchObject({ count: 1, left: 1 })
    expect(linked(`${FIGURES}## 图 2 的说明\n\n[图 2](#乙乙)、\`图 2\`\n`).count).toBe(0)
  })
  it('of formulas as well', () => {
    expect(linked('$$\na=b \\label{x}\n$$\n\n$$\nc=d \\tag{7}\n$$\n\n由式 (1) 和公式（7）得，Eq. (7) 也一样。\n')).toEqual({
      count: 3, left: 0, text: '$$\na=b \\label{x}\n$$\n\n$$\nc=d \\tag{7}\n$$\n\n由[式 (1)](#eq-x) 和[公式（7）](#eq-7)得，[Eq. (7)](#eq-7) 也一样。\n'
    })
  })
  it('that only LaTeX counts are written out', () => {
    const plain = (text: string) => {
      const doc = read(text)
      const { headings, equations } = places(doc)
      const { edits, formulas, links } = spellOut(doc, opts, headings, equations)
      const { tr } = EditorState.create({ doc })
      for (const e of [...edits].reverse()) if (e.text) tr.insertText(e.text, e.from, e.to); else tr.delete(e.from, e.to)
      const after = places(tr.doc)
      // The same numbers as before, and nothing to be done a second time.
      expect(after.numbered.map((x) => x.number)).toEqual(places(doc).numbered.map((x) => x.number))
      expect(spellOut(tr.doc, opts, after.headings, after.equations).edits).toEqual([])
      expect(linkIssues(tr.doc, opts, after.headings, after.named)).toEqual([])
      return `${formulas} ${links}\n` + serializeMarkdown(tr.doc, { blocks: [], tail: '\n', text: '' }).text
    }
    expect(plain('$$\na=b \\label{x}\n$$\n\n$$\n\\begin{align}\nc&=d \\label{y}\\\\\ne&=f % 说明\n\\end{align}\n$$\n\n$$\n\\label{z} g \\overset{\\eqref{x}}{=} h\n$$\n\n由式 \\eqref{y}、**公式\\eqref{z}** 和第 \\ref{x} 式，$i \\overset{\\eqref{y}}= j$，[见 \\eqref{x}](a.md)，\\eqref{没有}。\n')).toBe(
      '4 3\n$$\na=b \\tag{1}\n$$\n\n$$\n\\begin{align}\nc&=d \\tag{2}\\\\\ne&=f % 说明\n\\tag{3}\n\\end{align}\n$$\n\n$$\n g \\overset{\\text{(1)}}{=} h \\tag{4}\n$$\n\n由[式 (2)](#eq-2)、**[公式(4)](#eq-4)** 和第 [1](#eq-1) 式，$i \\overset{\\text{(2)}}= j$，[见 (1)](a.md)，\\eqref{没有}。\n')
  })
})

const ctx = { inline: () => opts, pictures: () => ({ onPaper: false, captions: true }) } as unknown as LiveContext
describe('Links follow', () => {
  let mode: 'user' | 'outside' | 'wait' = 'user'
  const open = (text: string) => {
    mode = 'user'
    const parsed = parseMarkdown(text)
    let origin: Origin = parsed.origin
    let state = EditorState.create({
      doc: parsed.doc, plugins: [history({ newGroupDelay: 400 }), figureNumbers(ctx), equationNumbers(() => false, () => {}), linkKeeper(ctx, { places: (s) => places(s.doc, equationsOf(s)), links: () => mode })]
    })
    const dispatch = (tr: Transaction) => {
      const done = state.applyTransaction(tr)
      state = done.state
      for (const t of done.transactions) { const list = followed(t); if (list) origin = originFollowed(origin, t.before, t.doc, list) }
    }
    const find = (words: string, end = false) => { let at = -1; state.doc.descendants((x, pos) => { if (at < 0 && x.isText && x.text!.includes(words)) at = pos + x.text!.indexOf(words) + (end ? words.length : 0) }); if (at < 0) throw new Error('not there: ' + words); return at }
    return {
      get state() { return state },
      text: () => serializeMarkdown(state.doc, origin).text,
      dispatch, find,
      insert: (md: string, before: string) => { const $at = state.doc.resolve(find(before)); dispatch(closeHistory(state.tr).insert($at.before(1), read(md).content)) },
      remove: (words: string) => { const $at = state.doc.resolve(find(words)); dispatch(closeHistory(state.tr).delete($at.before(1), $at.after(1))) },
      change: (words: string, to: string) => { const at = find(words); const tr = closeHistory(state.tr).insertText(to, at, at + words.length); dispatch(tr.setSelection(TextSelection.create(tr.doc, at + to.length))) },
      undo: () => undo(state, dispatch), redo: () => redo(state, dispatch)
    }
  }
  const TEXT = '![甲甲](a.svg)\n\n![乙乙](b.svg)\n\n见[图 2](#乙乙)和[图 1](#甲甲)。\n\n* 列表里的 [图 2](#乙乙)\n* 二\n'

  it('without a delay at every letter, even if there are thousands', () => {
    const N = 2000
    const long = (n: number) => open(Array.from({ length: n }, (_x, i) => `$$\nx_{${i}} \\tag{${i + 1}}\n$$\n\n由[式 (${i + 1})](#eq-${i + 1}) 和[式 (${n - i})](#eq-${n - i}) 得第 ${i} 个。\n\n表 ${i + 1} 组${i}\n\n| a |\n|---|\n| ${i} |`).join('\n\n') + '\n')
    const [short, e] = [long(N / 4), long(N)]
    const letter = (x: typeof e) => { const at = x.find('得第 300 个'); const s = performance.now(); x.dispatch(x.state.tr.insertText('字', at)); return performance.now() - s }
    const best = [Infinity, Infinity]
    for (let k = 0; k < 25; k++) [short, e].forEach((x, i) => { best[i] = Math.min(best[i], letter(x)) })
    // Four times the length costs four times as much, or a little more. When every link was compared with every formula it was
    // sixteen times. How many milliseconds it takes depends on what else the computer does.
    expect(best[1] / best[0], best.join()).toBeLessThan(9)
    e.insert('$$\ny \\tag{1}\n$$', '由')
    expect(e.text()).toContain(`由[式 (${N + 1})](#eq-${N + 1}) 和[式 (1)](#eq-1) 得第 ${N - 1} 个`)
  }, 30_000)
  it('when a figure is put in or taken out before them, as part of the same step', () => {
    const e = open(TEXT)
    e.insert('![新新](n.svg)', '![甲甲]')
    const now = '![新新](n.svg)\n\n' + TEXT.replaceAll('图 2]', '图 3]').replace('图 1]', '图 2]')
    // The stars of the list are as its author wrote them.
    expect(e.text()).toBe(now)
    e.undo()
    expect(e.text()).toBe(TEXT)
    e.redo()
    expect(e.text()).toBe(now)
    e.remove('![新新]')
    expect(e.text()).toBe(TEXT)
    e.remove('![甲甲]')
    expect(e.text()).toContain('见[图 1](#乙乙)和[图 1](#甲甲)。')
    e.undo()
    expect(e.text()).toBe(TEXT)
  })
  it('when the caption is written anew, even if there is none in between', () => {
    const e = open(TEXT)
    e.change('乙乙', '')
    expect(e.text()).toContain('[图 2](#乙乙)')
    for (const c of ['丙', '丁']) { const at = e.find('](b.svg)'); e.dispatch(e.state.tr.insertText(c, at)) }
    expect(e.text()).toBe(TEXT.replaceAll('乙乙', '丙丁'))
    while (e.undo()) { /* all the way */ }
    expect(e.text()).toBe(TEXT)
    e.change('乙乙', '新的 说明')
    expect(e.text()).toBe(TEXT.replace('![乙乙]', '![新的 说明]').replaceAll('#乙乙', '#新的-说明'))
  })
  it('and typing a caption stays one step for undoing', () => {
    const e = open(TEXT)
    let time = 1000
    for (const c of ['一', '二', '三']) { const at = e.find('](b.svg)'); e.dispatch(e.state.tr.insertText(c, at).setTime(time += 50)) }
    expect(e.text()).toContain('[图 2](#乙乙一二三)')
    e.undo()
    expect(e.text()).toBe(TEXT)
  })
  it('when a figure goes to another place', () => {
    const e = open(TEXT)
    const $at = e.state.doc.resolve(e.find('![乙乙]'))
    const [from, to] = [$at.before(1), $at.after(1)]
    const node = e.state.doc.nodeAt(from)!
    e.dispatch(e.state.tr.delete(from, to))
    e.dispatch(e.state.tr.insert(0, node))
    expect(e.text()).toContain('见[图 1](#乙乙)和[图 2](#甲甲)。')
  })
  it('when one of two of the same name goes elsewhere', () => {
    const e = open(TEXT.replace('甲甲](a', '乙乙](a').replace('[图 1](#甲甲)', '[图 1](#乙乙)').replaceAll('[图 2](#乙乙)', '[图 2](#乙乙-1)'))
    const start = e.text()
    const $at = e.state.doc.resolve(e.find('(a.svg)'))
    const node = $at.parent
    // Cut out: the other one has the name now, but it is not what was meant, so nothing is said about it.
    e.dispatch(e.state.tr.delete($at.before(1), $at.after(1)))
    expect(e.text()).toContain('见[图 1](#乙乙)和[图 1](#乙乙)。')
    e.dispatch(e.state.tr.insert(e.state.doc.resolve(e.find('(b.svg)')).after(1), node))
    expect(e.text()).toContain('![乙乙](b.svg)\n\n![乙乙](a.svg)\n\n见[图 1](#乙乙)和[图 2](#乙乙-1)。')
    while (e.undo()) { /* all the way */ }
    expect(e.text()).toBe(start)
  })
  it('when another one of the same name comes before', () => {
    const e = open(TEXT)
    e.insert('![乙乙](n.svg)', '![甲甲]')
    expect(e.text()).toContain('见[图 3](#乙乙-1)和[图 2](#甲甲)。')
    e.insert('## 甲甲', '![乙乙]')
    expect(e.text()).toContain('和[图 2](#甲甲-1)。')
    e.undo(); e.undo()
    expect(e.text()).toBe(TEXT)
  })
  it('to a table with a number of its own', () => {
    const e = open('表 1 甲甲\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n见[表 1](#甲甲)。\n')
    e.change('表 1 甲甲', '表 4 甲甲')
    expect(e.text()).toContain('见[表 4](#甲甲)。')
    e.change('甲甲', '乙')
    expect(e.text()).toContain('见[表 4](#乙)。')
  })
  it('but not those that were wrong before, and not while one is written', () => {
    const e = open(TEXT.replace('见[图 2]', '见[图 9]'))
    e.insert('![新新](n.svg)', '![甲甲]')
    expect(e.text()).toContain('见[图 9](#乙乙)和[图 2](#甲甲)。')
    e.change('和[图 2]', '和[图 5]')
    expect(e.text()).toContain('和[图 5](#甲甲)')
    // Another address is another meaning.
    e.change('(#甲甲)', '(#乙乙)')
    expect(e.text()).toContain('和[图 5](#乙乙)')
    e.change('(#乙乙)和', '(#新新)和')
    expect(e.text()).toContain('见[图 9](#新新)')
  })
  it('and not in a text that comes from elsewhere', () => {
    const e = open(TEXT)
    mode = 'outside'
    e.insert('![新新](n.svg)', '![甲甲]')
    mode = 'user'
    expect(e.text()).toBe('![新新](n.svg)\n\n' + TEXT)
    e.change('二', '三')
    expect(e.text()).toBe('![新新](n.svg)\n\n' + TEXT.replace('二', '三'))
  })
  it('to what is put in together with them', () => {
    const e = open(TEXT)
    e.insert('![丙丙](c.svg)\n\n按[图 1](#丙丙)。', '* 列'.slice(2) + '表里')
    expect(e.text()).toContain('按[图 3](#丙丙)。')
  })

  const NUMBERS = '* 甲\n\n$$\na=b \\tag{1}\n$$\n\n$$\nc=d\n$$\n\n$$\ne=f \\tag{2}\n$$\n\n由[式 (1)](#eq-1) 和[式 (2)](#eq-2)、[(2)](#eq-2) 得。\n'
  it('to a formula, whose number makes room for others', () => {
    const e = open(NUMBERS)
    e.insert('$$\nx \\tag{1}\n$$', 'a=b')
    const now = '* 甲\n\n$$\nx \\tag{1}\n$$\n\n' + NUMBERS.slice(5).replace('e=f \\tag{2}', 'e=f \\tag{3}').replace('a=b \\tag{1}', 'a=b \\tag{2}').replaceAll('[式 (2)](#eq-2)', '[式 (3)](#eq-3)').replace('[(2)](#eq-2)', '[(3)](#eq-3)').replace('[式 (1)](#eq-1)', '[式 (2)](#eq-2)')
    expect(e.text()).toBe(now)
    e.undo()
    expect(e.text()).toBe(NUMBERS)
    // One that is referred to gets its number then.
    const { named, equations } = places(e.state.doc)
    const also = collectReferences(named, equations).find((x) => x.detail === 'c=d')!.also!
    e.dispatch(e.state.tr.setMeta(numberingKey, true).insertText(also.text, also.from))
    expect(e.text()).toBe(NUMBERS.replace('e=f \\tag{2}', 'e=f \\tag{3}').replace('c=d', 'c=d \\tag{2}').replaceAll('(2)](#eq-2)', '(3)](#eq-3)'))
    e.remove('a=b')
    expect(e.text()).toContain('$$\nc=d \\tag{1}\n$$\n\n$$\ne=f \\tag{2}\n$$\n\n由[式 (?)](#eq-?) 和[式 (2)](#eq-2)')
    while (e.undo()) { /* all the way */ }
    expect(e.text()).toBe(NUMBERS)
  })
  it('to a formula that goes elsewhere', () => {
    const e = open(NUMBERS)
    const $at = e.state.doc.resolve(e.find('a=b'))
    const node = $at.parent
    e.dispatch(e.state.tr.delete($at.before(1), $at.after(1)))
    expect(e.text()).toContain('e=f \\tag{1}')
    e.dispatch(e.state.tr.insert(e.state.doc.content.size, node))
    expect(e.text()).toContain('由[式 (2)](#eq-2) 和[式 (1)](#eq-1)、[(1)](#eq-1) 得。\n\n$$\na=b \\tag{2}\n$$')
  })
  it('but a number that somebody writes is theirs', () => {
    const e = open(NUMBERS)
    // Another one has it: that one makes room, but only when the caret has left.
    e.change('c=d', 'c=d \\tag{2}')
    expect(e.text()).toBe(NUMBERS.replace('c=d', 'c=d \\tag{2}'))
    e.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, e.find('得。'))))
    expect(e.text()).toContain('e=f \\tag{3}\n$$\n\n由[式 (1)](#eq-1) 和[式 (3)](#eq-3)、[(3)](#eq-3) 得。')
    e.undo()
    expect(e.text()).toBe(NUMBERS)
    for (const own of ['7', '2a', '2-1', '*']) {
      const f = open(NUMBERS)
      f.change('e=f \\tag{2}', `e=f \\tag{${own}}`)
      f.dispatch(f.state.tr.setSelection(TextSelection.create(f.state.doc, f.find('得。'))))
      expect(f.text()).toContain(`e=f \\tag{${own}}`)
      if (own === '*') continue
      f.insert('$$\nx \\tag{1}\n$$', 'a=b')
      expect(f.text(), own).toContain('a=b \\tag{1}')
    }
  })
  it('to a line of several', () => {
    const text = '$$\n\\begin{align}\na&=b \\\\\nc&=d\n\\end{align}\n$$\n\n见[式 (1)](#eq-1) 和[式 (2)](#eq-2)。\n'
    const e = open(text)
    e.change('c&=d', 'x&=y \\\\\nc&=d')
    expect(e.text()).toContain('见[式 (1)](#eq-1) 和[式 (3)](#eq-3)。')
    e.change('a&=b \\\\\n', '')
    expect(e.text()).toContain('和[式 (2)](#eq-2)。')
  })

  it('to a formula that is gone say so, and do not lead to the next one', () => {
    const LEFT = '由[式 (?)](#eq-?) 和[式 (1)](#eq-1)、[(1)](#eq-1) 得。'
    const e = open(NUMBERS)
    e.remove('a=b')
    expect(e.text()).toContain(LEFT)
    // Still so after more has been written, and in what is read from the file.
    e.change('* 甲'.slice(2), '甲乙')
    e.insert('$$\nz \\tag{1}\n$$', 'c=d')
    expect(e.text()).toContain('由[式 (?)](#eq-?) 和[式 (2)](#eq-2)')
    const again = places(read(e.text()))
    expect(figureAt('eq-?', again.headings, again.named)).toBeNull()
    while (e.undo()) { /* all the way */ }
    expect(e.text()).toBe(NUMBERS)
    e.redo()
    expect(e.text()).toContain(LEFT)
    // Another one written over it takes its place, as before.
    const f = open(NUMBERS)
    const $at = f.state.doc.resolve(f.find('a=b'))
    f.dispatch(f.state.tr.replaceWith($at.before(1), $at.after(1), read('$$\nq \\tag{1}\n$$').children))
    expect(f.text()).toContain('由[式 (1)](#eq-1) 和[式 (2)](#eq-2)')
  })
  it('to a line that is gone say so once the caret has left the formula', () => {
    const text = '$$\n\\begin{align}\na&=b \\tag{1}\\\\\nc&=d \\tag{2}\\\\\ne&=f \\tag{3}\n\\end{align}\n$$\n\n见[式 (2)](#eq-2) 和[式 (3)](#eq-3)。\n'
    const leave = (e: ReturnType<typeof open>) => e.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, e.find('见'))))
    const line = 'c&=d \\tag{2}\\\\\n'
    const e = open(text)
    e.change(line, '')
    expect(e.text()).not.toContain('?')
    leave(e)
    expect(e.text()).toContain('见[式 (?)](#eq-?) 和[式 (2)](#eq-2)。')
    // Written again before that, it is the same one.
    const f = open(text)
    f.change(line, '')
    f.change('e&=f', 'c&=d \\tag{2}\\\\\ne&=f')
    leave(f)
    expect(f.text()).toContain('见[式 (2)](#eq-2) 和[式 (3)](#eq-3)。')
  })

  const RUNS = Number(process.env.FUZZ_RUNS ?? 60)
  it('and formulas, whatever is done', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (k: number) => { seed = seed * 48271 % 2147483647; return seed % k }
    for (let run = 0; run < RUNS; run++) {
      const text = [1, 2, 3, 4].map((i) => `$$\nx_${i} \\tag{${i}}\n$$\n\n由[式 (${i})](#eq-${i})，*强* 和[式 (${5 - i})](#eq-${5 - i})。\n`).join('\n') + '\n$$\ny\n$$\n'
      const e = open(text)
      const log: string[] = []
      /** What each link means, by the formula. */
      const meant = () => { const { headings, named } = places(e.state.doc); return collectFigureLinks(e.state.doc, opts).map((x) => { const to = figureAt(x.id, headings, named); return { number: x.number, to: to?.number, at: to && e.state.doc.nodeAt(to.pos)!.textContent.split(' ')[0] } }) }
      const bare = (x: PMNode) => x.textContent.split(' ')[0]
      const there = () => { const all = new Set<string>(); e.state.doc.forEach((x) => { if (x.type.name === 'math_block') all.add(bare(x)) }); return all }
      const gone: PMNode[] = []
      const start = meant().map((x) => x.at)
      for (let k = 0; k < 8; k++) {
        const all: number[] = []
        e.state.doc.forEach((x, pos) => { if (x.type.name === 'math_block') all.push(pos) })
        const at = all[rnd(all.length)]
        const what = rnd(6)
        log.push(`${what}@${at}`)
        // Where nothing has a number, the first one that is put in keeps its own.
        const none = !places(e.state.doc).numbered.length
        if (what === 0) e.dispatch(e.state.tr.insert(at, read(`$$\nn_{${k}}${rnd(2) ? ` \\tag{${none ? 1 : 1 + rnd(3)}}` : ''}\n$$`).content))
        else if (what === 1) {
          const { named, equations } = places(e.state.doc)
          const free = collectReferences(named, equations).filter((x) => x.also)
          if (free.length) { const { also } = free[rnd(free.length)]; e.dispatch(e.state.tr.setMeta(numberingKey, true).insertText(also!.text, also!.from)) }
        } else if (what === 2) { const node = e.state.doc.nodeAt(at)!; const tr = e.state.tr.delete(at, at + node.nodeSize); e.dispatch(tr.insert(tr.mapping.map(all[rnd(all.length)], -1), node)) }
        // Some are taken out, and some of these put in again.
        else if (what === 3) { if (all.length > 1) { const node = e.state.doc.nodeAt(at)!; gone.push(node); e.dispatch(e.state.tr.delete(at, at + node.nodeSize)) } }
        else if (what === 4) { const node = gone.pop(); if (node && !none && !there().has(bare(node))) e.dispatch(e.state.tr.insert(at, node)) }
        else { e.undo(); if (rnd(2)) e.redo() }
        const now = meant()
        const say = `run ${run}: ${log.join(' ')}\n${e.text()}`
        const known = there()
        expect(now.map((x) => x.at ?? null), say).toEqual(start.map((x) => (known.has(x!) ? x : null)))
        expect(now.map((x) => x.number), say).toEqual(now.map((x) => x.to ?? '?'))
        expect(places(e.state.doc).numbered.map((x) => x.number), say).toEqual(places(e.state.doc).numbered.map((_x, i) => String(i + 1)))
      }
      while (e.undo()) { /* all of it */ }
      expect(e.text(), `run ${run}: ${log.join(' ')}`).toBe(text)
    }
  })
  it('whatever is done, and undoing all of it leads back', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (k: number) => { seed = seed * 48271 % 2147483647; return seed % k }
    for (let run = 0; run < RUNS; run++) {
      const words = ['甲甲', '乙乙', '丙丙', '丁丁']
      const text = words.map((w, i) => `![${w}](${i}.svg)\n\n见[图 ${i + 1}](#${w})，*强* 和[图 ${words.length - i}](#${words[words.length - 1 - i]})。\n`).join('\n')
      const e = open(text)
      const log: string[] = []
      for (let k = 0; k < 8; k++) {
        const pictures: number[] = []
        e.state.doc.forEach((x, pos) => { if (x.textContent.startsWith('![')) pictures.push(pos) })
        const at = pictures[rnd(pictures.length)]
        const what = rnd(4)
        log.push(`${what}@${at}`)
        if (what === 0) e.dispatch(e.state.tr.insert(at, read(`![${rnd(3) ? `新${run}${k}` : words[rnd(4)]}](n.svg)`).content))
        else if (what === 1) e.dispatch(e.state.tr.insertText(`变${k}`, at + 3))
        else if (what === 2) { const node = e.state.doc.nodeAt(at)!; const tr = e.state.tr.delete(at, at + node.nodeSize); e.dispatch(tr.insert(tr.mapping.map(pictures[rnd(pictures.length)], -1), node)) } else { e.undo(); if (rnd(2)) e.redo() }
        const { headings, named } = places(e.state.doc)
        for (const x of collectFigureLinks(e.state.doc, opts)) { const to = figureAt(x.id, headings, named); expect(to?.number, `run ${run}: ${log.join(' ')}\n${e.text()}`).toBe(x.number) }
      }
      while (e.undo()) { /* all of it */ }
      expect(e.text(), `run ${run}: ${log.join(' ')}`).toBe(text)
    }
  })
})

describe('the list after two brackets', () => {
  const places = [...Array.from({ length: 8 }, (_, i) => ({ kind: 'formula' as const, pos: i * 10, made: `式${i}` })), { kind: 'figure' as const, pos: 45, made: '图' }]
  const list = (...rest: [string, number, ('figure' | 'formula')?]) => grouped(['甲', '乙'], places, ...rest).map((x) => `${x.kind}${x.of ?? ''}: ${x.made.join(' ')}`)
  it('is sorted by kind, and shows the nearest of many', () => {
    expect(list('', 40)).toEqual(['figure: 图', 'formula8: 式2 式3 式4 式5 式6', 'doc: 甲 乙'])
    expect(list('x', 40)).toEqual(['doc: 甲 乙', 'figure: 图', 'formula: 式0 式1 式2 式3 式4 式5 式6 式7'])
    expect(list('式', 40, 'formula')).toEqual(['formula: 式0 式1 式2 式3 式4 式5 式6 式7', 'figure: 图', 'doc: 甲 乙'])
  })
})
