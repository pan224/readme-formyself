import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { describe, expect, it, vi } from 'vitest'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
import { equationNumbers, equationsOf } from '../../src/renderer/editor/equation-numbers'
import { collectEquations } from '../../src/renderer/editor/equations'
import { collectFigureLinks, collectReferences, figureAt, leadTo, linkIssues, linkMentions, nameFigures } from '../../src/renderer/editor/figure-links'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { followed, linkKeeper, originFollowed } from '../../src/renderer/editor/link-keeper'
import { figureNumbers, type LiveContext } from '../../src/renderer/editor/live'
import { collectNumbered } from '../../src/renderer/editor/mentions'
import type { Origin } from '../../src/renderer/editor/origin'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { serializeMarkdown } from '../../src/renderer/editor/serialize'
import { collectThings } from '../../src/renderer/editor/things'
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
    expect(list.map((x) => [x.label, x.detail, x.text])).toEqual([
      ['图 1', '通路[1]', '[图 1](#通路1)'], ['式 (1)', 'a=b', '式 \\eqref{x}'], ['式', 'c=d', '式 \\eqref{eq:1}'], ['式 (2)', 'e&=f', '式 \\eqref{eq:1}'], ['式 (3)', 'g&=h % 说明', '式 \\eqref{eq:1}']
    ])
    // The label goes where it belongs to that line, and a remark does not swallow it.
    for (const x of list.filter((y) => y.also)) {
      const { tr } = EditorState.create({ doc })
      tr.insertText(x.also!.text, x.also!.from)
      const to = collectEquations(tr.doc, false).labels.get('eq:1')!
      expect(to.pos, x.detail).toBe(x.pos)
      if (x.label !== '式') expect('式 ' + to.shown).toBe(x.label)
    }
  })
})

const linked = (text: string) => {
  const doc = read(text)
  const { named, numbered, equations } = places(doc)
  const { edits, count, left } = linkMentions(doc, opts, named, numbered, equations)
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
  it('of formulas become references, with a label if there was none', () => {
    expect(linked('$$\na=b \\label{x}\n$$\n\n$$\nc=d \\tag{7}\n$$\n\n由式 (1) 和公式（7）得，式 (7) 也一样。\n')).toEqual({
      count: 3, left: 0, text: '$$\na=b \\label{x}\n$$\n\n$$\nc=d \\tag{7} \\label{eq:1}\n$$\n\n由式 \\eqref{x} 和公式\\eqref{eq:1}得，式 \\eqref{eq:1} 也一样。\n'
    })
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

  const RUNS = Number(process.env.FUZZ_RUNS ?? 60)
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
