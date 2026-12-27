import { closeHistory, history, redo, undo } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import { check } from '../../src/check/check'
import { chaptersFor, prefixAt, setStyle, styleOf } from '../../src/renderer/editor/chapters'
import { tableTitle } from '../../src/renderer/editor/commands'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
import { equationNumbers, equationsOf } from '../../src/renderer/editor/equation-numbers'
import { collectEquations, linesOf, tagsOf } from '../../src/renderer/editor/equations'
import { collectReferences, nameFigures } from '../../src/renderer/editor/figure-links'
import { figureNumbers, figuresIn, tablesIn } from '../../src/renderer/editor/figure-numbers'
import { figuresOf, firstNumber, lineFor, tablesOf, titleFor } from '../../src/renderer/editor/figures'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { docToHtml, type HtmlOptions } from '../../src/renderer/editor/html'
import { linkKeeper } from '../../src/renderer/editor/link-keeper'
import type { LiveContext } from '../../src/renderer/editor/live'
import { countKey } from '../../src/renderer/editor/live-key'
import { mentionKeeper, staleMentions } from '../../src/renderer/editor/mention-keeper'
import { collectNumbered } from '../../src/renderer/editor/mentions'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { serializeMarkdown } from '../../src/renderer/editor/serialize'
import { collectThings } from '../../src/renderer/editor/things'

// There is no page here to be cleaned.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (s: string) => s }) }))

const opts = { math: true, sub: false, sup: false, highlight: true, refs: new Map() } as never
const read = (text: string) => parseMarkdown(text).doc
const front = (style: string) => `---\nnumbering: ${style}\n---\n\n`
const drawing = (name: string) => '```mermaid\ngraph LR\n' + name + '-->x\n```'
const picture = (name: string) => `![${name}](${name}.svg)`
const table = (cell: string) => `| 列 |\n|---|\n| ${cell} |`
const formula = (tex: string) => `$$\n${tex}\n$$`

describe('Chapters', () => {
  /** What the numbers behind each heading begin with. */
  const names = (headings: string, style = '1-1') => { const doc = read(headings.split('|').map((x) => x.trim()).join('\n\n')); const c = chaptersFor(doc, style); const out: string[] = []; doc.forEach((x, pos) => { if (x.type.name === 'heading') out.push(prefixAt(c, pos)) }); return out.join(' ') }
  it('are the headings below the title, one after the other', () => {
    expect(names('# 题目|## 引言|## 方法|### 细节|## 结果')).toBe('1- 1- 2- 2- 3-')
    expect(names('## 引言|## 方法')).toBe('1- 2-')
    expect(names('# 甲|# 乙|## 丙|# 丁', '1.1')).toBe('1. 2. 2. 3.')
    expect(names('# 只有题目')).toBe('1-')
    expect(names('')).toBe('')
  })
  it('have the number that the heading begins with', () => {
    expect(names('# 题目|## 3 复位|## 4 读出')).toBe('3- 3- 4-')
    expect(names('# 题目|## 前言|## 1. 概述|## 2. 设计|## 参考文献')).toBe('1- 1- 1- 2- 2-')
    expect(names('# 题目|## 一、概述|## 二、设计|## 十二、别的')).toBe('1- 1- 2- 12-')
    expect(names('# 第三章 复位|## 3.1 读|## 3.2 写')).toBe('3- 3- 3-')
    expect(names('# 第 1 章 甲|# 第 2 章 乙')).toBe('1- 2-')
    expect(names('# Chapter 4 Reset|## Read')).toBe('4- 4-')
    expect(names('# 题目|## 3.1 读|## 3.2 写')).toBe('3- 3- 3-')
    expect(names('# 题目|## **2** 复位|## **3** 读出')).toBe('2- 2- 3-')
  })
  it('do not take every number for that of a chapter', () => {
    expect(names('# 题目|## 5 V 供电|## 复位')).toBe('1- 1- 2-')
    expect(names('# 3 种方案|## 甲|## 乙')).toBe('1- 1- 2-')
    expect(names('# 题目|## 概述|## 2026 年计划|## 100 问')).toBe('1- 1- 2- 3-')
    expect(names('# 题目|## 概述|## 12 V 的来历|## 3 个问题')).toBe('1- 1- 2- 3-')
  })
  it('leave out what has no number, and give letters to what is put behind', () => {
    expect(names('# 题目|## 摘要|## 引言|## 方法|## 参考文献|## 致谢|## 附录 A 数据|## 附录 B 程序')).toBe('1- 1- 1- 2- 2- 2- A- B-')
    expect(names('# 题目|## 引言|## 附录')).toBe('1- 1- A-')
  })
  it('go on from the first number', () => {
    expect(names('# 复位时序|## 读|## 写', '3-1')).toBe('3- 3- 3-')
    expect(names('## 读|## 写', '3-1')).toBe('3- 4-')
    expect(names('# 数据', 'B-1')).toBe('B-')
  })
  it('are asked for in the front matter', () => {
    expect(['1-1', '1.1', '"3-1"', "'A.1'", '1-1 # 按章'].map((x) => styleOf(read(front(x) + '甲')))).toEqual(['1-1', '1.1', '3-1', 'A.1', '1-1'])
    expect(['1', 'true', '1-2', '-1', '1_1', ''].map((x) => styleOf(read(front(x) + '甲')))).toEqual([null, null, null, null, null, null])
    expect(styleOf(read('甲\n\n' + front('1-1')))).toBe(null)
    const change = (text: string, style: string | null) => { const { doc } = setStyle(EditorState.create({ doc: read(text) }).tr, style); return doc.firstChild!.type.name === 'front_matter' ? doc.firstChild!.textContent : '' }
    expect(change('甲', '1-1')).toBe('numbering: 1-1')
    expect(change('---\ntitle: 甲\nauthor: 乙\n---\n\n丙', '1.1')).toBe('title: 甲\nauthor: 乙\nnumbering: 1.1')
    expect(change('---\ntitle: 甲\nnumbering: 1-1\nauthor: 乙\n---\n\n丙', '1.1')).toBe('title: 甲\nnumbering: 1.1\nauthor: 乙')
    expect(change('---\ntitle: 甲\nnumbering: 1-1\n---\n\n丙', null)).toBe('title: 甲')
    expect(change(front('1-1') + '丙', null)).toBe('')
    expect(change('---\ntitle: 甲\n---\n\n丙', null)).toBe('title: 甲')
    const other = 'numbering:\n  figure: true\n  table: false\ntitle: 甲'
    expect(change(`---\n${other}\n---\n\n丙`, null)).toBe(other)
    expect(change(`---\n${other}\n---\n\n丙`, '1-1')).toBe('numbering: 1-1\ntitle: 甲')
  })
})

const LONG = `# 题目

${picture('总图')}

## 引言

${drawing('a')}

图 2　复位

表 1　参数

${table('T1')}

${formula('a=b \\tag{1}')}

## 方法

${picture('装置')}

${formula('c=d \\tag{2}')}

${formula('e=f \\tag{3}')}

${drawing('b')}

图 4　读出

表 2　结果

${table('T2')}

见[图 4](#读出)、[图 3](#装置)、[表 2](#结果)和[式 (3)](#eq-3)。

如图 4 和图 1 所示，由式 (2) 和表 2 可知。

末尾`

function open(text: string) {
  const { doc, origin } = parseMarkdown(text)
  const ctx = { inline: () => opts, pictures: () => ({ captions: true }), src: (s: string) => s } as unknown as LiveContext
  const places = (state: EditorState) => {
    const headings = collectHeadings(state.doc, opts)
    const things = collectThings(state.doc, opts, { captions: true, diagrams: DIAGRAMS, equations: equationsOf(state), figures: figuresIn(state) })
    return { headings, named: nameFigures(things, collectNumbered(state.doc, opts, things, equationsOf(state), true), headings) }
  }
  let state = EditorState.create({ doc, plugins: [history(), figureNumbers(ctx), equationNumbers(() => false, () => {}), mentionKeeper(ctx, () => {}), linkKeeper(ctx, { places, links: () => 'user' })] })
  const e = {
    get state() { return state },
    dispatch: (tr: Transaction) => { state = state.applyTransaction(tr).state },
    text: () => serializeMarkdown(state.doc, origin).text.trim(),
    find: (words: string) => { let at = -1; state.doc.descendants((x, pos) => { if (at < 0 && x.isTextblock && x.textContent.includes(words)) at = pos; return at < 0 }); return at },
    go: (words: string) => { const at = e.find(words); e.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at + 1 + state.doc.nodeAt(at)!.textContent.indexOf(words) + words.length))) },
    type: (words: string) => { for (const c of words) e.dispatch(state.tr.insertText(c)) },
    back: (count: number) => { for (let i = 0; i < count; i++) e.dispatch(state.tr.delete(state.selection.from - 1, state.selection.from)) },
    undo: () => undo(state, e.dispatch), redo: () => redo(state, e.dispatch),
    put: (before: string, md: string) => { const $at = state.doc.resolve(e.find(before)); e.dispatch(closeHistory(state.tr).insert($at.pos, read(md).content)) },
    remove: (words: string) => { const at = e.find(words); e.dispatch(closeHistory(state.tr).delete(at, at + state.doc.nodeAt(at)!.nodeSize)) },
    countBy: (style: string | null) => { e.dispatch(setStyle(closeHistory(state.tr), style).setMeta(countKey, true)); e.dispatch(closeHistory(state.tr)) },
    /** All numbers that are seen, in the order of the document. */
    seen: () => {
      const { doc: now } = state
      const all = [
        ...figuresIn(state).list.map((x) => [x.pos, `图${x.line ? x.line.says!.number : x.number}`] as const), ...tablesIn(state).list.map((x) => [x.pos, `表${x.line!.says!.number}`] as const),
        ...linesOf(equationsOf(state)).filter((x) => x.shown).map((x) => [x.pos, x.shown] as const)
      ]
      expect(now).toBe(state.doc)
      return all.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(' ')
    },
    line: (words: string) => state.doc.nodeAt(e.find(words))!.textContent
  }
  return e
}

describe('Numbers by chapter', () => {
  it('take the place of those through the whole text, with all that speaks of them', () => {
    const e = open(LONG)
    expect(e.seen()).toBe('图1 图2 表1 (1) 图3 (2) (3) 图4 表2')
    e.countBy('1-1')
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图2-1 (2-1) (2-2) 图2-2 表2-1')
    expect(e.line('见[')).toBe('见[图 2-2](#读出)、[图 2-1](#装置)、[表 2-1](#结果)和[式 (2-2)](#eq-2-2)。')
    expect(staleMentions(e.state).map((x) => `${x.text}>${x.now}`)).toEqual(['图 4>2-2', '图 1>1-1', '表 2>2-1', '式 (2)>2-1'])
    e.countBy('1.1')
    expect(e.seen()).toBe('图1.1 图1.2 表1.1 (1.1) 图2.1 (2.1) (2.2) 图2.2 表2.1')
    expect(e.line('见[')).toBe('见[图 2.2](#读出)、[图 2.1](#装置)、[表 2.1](#结果)和[式 (2.2)](#eq-2-2)。')
    e.countBy(null)
    expect(e.text()).toBe(LONG)
    expect(staleMentions(e.state)).toEqual([])
    for (let i = 0; i < 3; i++) e.undo()
    expect(e.text()).toBe(LONG)
    e.redo()
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图2-1 (2-1) (2-2) 图2-2 表2-1')
  })
  it('go on counting when something is put in, and when a chapter is', () => {
    const e = open(LONG)
    e.countBy('1-1')
    const text = e.text()
    e.put('![装置]', `${picture('新的')}\n\n表 7　新表\n\n${table('T9')}\n\n${formula('x')}`)
    e.go('末尾')
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图2-1 表2-1 图2-2 (2-1) (2-2) 图2-3 表2-2')
    expect(e.line('见[')).toBe('见[图 2-3](#读出)、[图 2-2](#装置)、[表 2-2](#结果)和[式 (2-2)](#eq-2-2)。')
    e.undo()
    expect(e.text()).toBe(text)
    e.put('引言', '## 背景')
    expect(e.seen()).toBe('图1-1 图2-1 表2-1 (2-1) 图3-1 (3-1) (3-2) 图3-2 表3-1')
    expect(e.line('见[')).toBe('见[图 3-2](#读出)、[图 3-1](#装置)、[表 3-1](#结果)和[式 (3-2)](#eq-3-2)。')
    e.undo()
    expect(e.text()).toBe(text)
    e.remove('方法')
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图1-3 (1-2) (1-3) 图1-4 表1-2')
    e.undo()
    expect(e.text()).toBe(text)
    // The numbers that headings have themselves.
    e.go('引言')
    e.dispatch(e.state.tr.insertText('4 ', e.find('引言') + 1))
    e.dispatch(e.state.tr.insertText('5 ', e.find('方法') + 1))
    expect(e.seen()).toBe('图4-1 图4-2 表4-1 (4-1) 图5-1 (5-1) (5-2) 图5-2 表5-1')
  })
  it('follow when the line in the front matter is written by hand', () => {
    const e = open(`---\nauthor: 甲\n---\n\n${LONG}`)
    e.go('author: 甲')
    e.type('\nnumbering: 1-1')
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图2-1 (2-1) (2-2) 图2-2 表2-1')
    e.back(1)
    expect(e.seen()).toBe('图1 图2 表1 (1) 图3 (2) (3) 图4 表2')
  })
  it('put right what was out of order, if somebody has asked for it', () => {
    const wrong = LONG.replace('图 4　读出', '图 9　读出').replace('\\tag{3}', '\\tag{8}').replace('表 1　参数', '表 5　参数')
    const e = open(wrong)
    e.countBy('1-1')
    expect(e.seen()).toBe('图1-1 图1-2 表1-1 (1-1) 图2-1 (2-1) (2-2) 图2-2 表2-1')
    // Not by itself.
    const f = open(front('1-1') + wrong)
    f.put('![总图]', picture('新的'))
    expect(f.line('复位')).toBe('图 2　复位')
  })
  it('are left alone where they are written by hand and nothing says that they count', () => {
    const text = `# 题目\n\n## 甲\n\n${drawing('a')}\n\n图 1-1　复位\n\n${table('T1')}\n\n${drawing('b')}\n\n图 1-2　读出`
    const e = open(text)
    e.put('graph LR\na', `${drawing('c')}\n\n图 1-1　新的`)
    expect(e.line('复位')).toBe('图 1-1　复位')
    e.undo()
    e.countBy(firstNumber(e.state.doc, opts, '-'))
    expect(e.text()).toBe(front('1-1') + text)
    e.put('graph LR\na', picture('新的'))
    expect(e.seen()).toBe('图1-1 图1-2 图1-3')
    // One chapter of something, by the numbers that it has.
    expect(firstNumber(read(`# 复位\n\n## 读\n\n${drawing('a')}\n\n图 3-1　甲\n\n${formula('a \\tag{3-1}')}`), opts, '.')).toBe('3.1')
    expect(firstNumber(read(`# 第三章 复位\n\n${drawing('a')}\n\n图 3-1　甲`), opts, '-')).toBe('1-1')
    expect(firstNumber(read(`# 题\n\n## 甲\n\n${drawing('a')}\n\n图 1-1　甲\n\n## 乙\n\n${drawing('b')}\n\n图 2-1　乙`), opts, '-')).toBe('1-1')
  })
  it('give a new one the number of its place', () => {
    const { doc } = open(front('1-1') + LONG.replaceAll(/([图表]) (\d)　/g, (_m, w, d) => `${w} ${({ 图2: '1-2', 图4: '2-2', 表1: '1-1', 表2: '2-1' } as Record<string, string>)[w + d]}　`)).state
    const at = (words: string) => { let pos = -1; doc.descendants((x, p) => { if (pos < 0 && x.isTextblock && x.textContent.includes(words)) pos = p }); return pos }
    expect(figuresOf(doc, opts).inOrder && tablesOf(doc, opts).inOrder).toBe(true)
    expect([lineFor(doc, figuresOf(doc, opts), at('装置')), lineFor(doc, figuresOf(doc, opts), at('末尾')), titleFor(doc, tablesOf(doc, opts), at('末尾')), titleFor(doc, tablesOf(doc, opts), 0)]).toEqual(['图 2-1　', '图 2-3　', '表 2-2　', '表 1-1　'])
    const eqs = collectEquations(read(`${front('1-1')}# 题\n\n## 甲\n\n${formula('a \\tag{1-1}')}\n\n## 乙\n\n${formula('b')}\n\n${formula('c \\tag{2-1}')}`), false)
    expect(tagsOf(eqs).inOrder).toBe(true)
    expect(collectReferences([], eqs).filter((x) => x.also).map((x) => x.also!.text)).toEqual([' \\tag{2-1}'])
  })
  it('are counted for labels and environments of LaTeX as well', () => {
    const doc = read(`${front('1.1')}# 题\n\n## 甲\n\n${formula('a \\label{a}')}\n\n## 乙\n\n${formula('\\begin{align}\nb\\\\\nc \\label{c}\n\\end{align}')}`)
    const eqs = collectEquations(doc, false)
    expect(linesOf(eqs).map((x) => x.shown)).toEqual(['(1.1)', '(2.1)', '(2.2)'])
    expect([...eqs.labels].map(([l, t]) => `${l} ${t.shown}`)).toEqual(['a (1.1)', 'c (2.2)'])
  })
  it('come out the same in exports', async () => {
    const o = { inline: opts, src: (s: string) => s, diagrams: new Set(), standalone: true, pictures: { captions: true, numbers: true } } as unknown as HtmlOptions
    const doc = read(`${front('1-1')}# 题\n\n## 甲\n\n${picture('甲甲')}\n\n## 乙\n\n${picture('乙乙')}\n\n${drawing('a')}\n\n图 2-2　复位\n\n${formula('a \\label{a}')}\n\n${formula('b \\tag{2-2}')}`)
    const word = await docToHtml(doc, { ...o, convert: true })
    expect(word.match(/<figcaption>.*?<\/figcaption>/g)).toEqual(['<figcaption>图 1-1　甲甲</figcaption>', '<figcaption>图 2-1　乙乙</figcaption>', '<figcaption>图 2-2　复位</figcaption>'])
    expect(word).toContain('\\text{(2-1)}')
    const latex = await docToHtml(doc, { ...o, convert: true, latex: true, pictures: { captions: true, numbers: false } })
    expect(latex.match(/thefigure\}\{[^}]*\}/g)).toEqual(['thefigure}{1-1}', 'thefigure}{2-1}', 'thefigure}{2-2}'])
    expect(latex).toMatch(/\\begin\{equation\}\s*a \\label\{a\}\s*\\tag\{2-1\}\s*\\end\{equation\}/)
  })
  it('are looked at by the checker', () => {
    const said = (text: string) => check(text, { exists: () => true } as never).filter((x) => x.level !== 'hint').map((x) => x.text)
    const good = `${front('1-1')}# 题\n\n## 甲\n\n${drawing('a')}\n\n图 1-1　复位\n\n表 1-1　参数\n\n${table('T1')}\n\n## 乙\n\n${formula('a \\tag{2-1}')}\n\n见图 1-1、表 1-1 和式 (2-1)。`
    expect(said(good)).toEqual([])
    expect(said(good.replace('图 1-1　', '图 1　'))).toEqual([expect.stringContaining('按章数过来，这是图 1-1')])
    expect(said(good.replace('表 1-1　', '表 1-2　'))).toEqual([expect.stringContaining('按章数过来，这是表 1-1')])
    expect(said(good.replace('\\tag{2-1}', '\\tag{1}')).join()).toContain('按章数过来应该是 \\tag{2-1}')
    expect(said(`# 题\n\n${picture('甲甲')}\n\n${drawing('a')}\n\n图 1-1　复位`)).toEqual([expect.stringContaining('numbering: 1-1')])
  })
})

describe('Titles of tables', () => {
  const two = `表 1　甲甲\n\n${table('T1')}\n\n表 2　乙乙\n\n${table('T2')}\n\n见[表 2](#乙乙)，也见表 1。\n\n末尾`
  it('count as those of figures do', () => {
    const e = open(two)
    e.go('末尾')
    e.put('甲甲', `表 1　新的\n\n${table('T0')}`)
    expect(e.seen()).toBe('表1 表2 表3')
    expect(e.line('见[')).toBe('见[表 3](#乙乙)，也见表 1。')
    expect(staleMentions(e.state).map((x) => `${x.text}>${x.now}`)).toEqual(['表 1>2'])
    e.undo()
    expect(e.text()).toBe(two)
  })
  it('stay what they are while one is written', () => {
    const e = open(`下面\n\n${table('T0')}\n\n${two}`)
    e.go('下面')
    e.back(2)
    for (const c of '表 1 列出了参数') { e.type(c); expect(e.line('甲甲')).toBe('表 1　甲甲') }
    e.back(8)
    e.type(' 5 新的')
    expect(e.line('甲甲')).toBe('表 1　甲甲')
    e.go('末尾')
    expect(e.seen()).toBe('表1 表2 表3')
  })
  it('are left alone where one stands elsewhere, or may be a sentence', () => {
    for (const other of [`${table('T0')}\n\n表 3　下面的`, `表 3 与实测的比较\n\n${table('T0')}`, `<table><caption>表 3 别的</caption></table>`]) {
      const e = open(`${two}\n\n${other}`)
      e.put('甲甲', `表 1　新的\n\n${table('T0')}`)
      expect(e.line('甲甲')).toBe('表 1　甲甲')
    }
  })
  it('are put above a table by a command', () => {
    const e = open(two)
    const add = (words: string) => { e.go(words); return tableTitle()(e.state, e.dispatch) }
    e.put('甲甲', table('T0'))
    expect(add('T0')).toBe(true)
    e.type('新的')
    e.go('末尾')
    expect(e.line('新的')).toBe('表 1　新的')
    expect(e.seen()).toBe('表1 表2 表3')
    // It has one, so that is where the caret goes.
    expect(add('T1')).toBe(true)
    expect(e.state.selection.$head.parent.textContent).toBe('表 2　甲甲')
    e.go('末尾')
    expect(tableTitle()(e.state)).toBe(false)
  })
})

describe('Numbers by chapter, whatever is done', () => {
  it('are those by counting, and undoing all of it leads back', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (k: number) => { seed = seed * 48271 % 2147483647; return seed % k }
    for (let run = 0; run < Number(process.env.FUZZ_RUNS ?? 40); run++) {
      const e = open(LONG)
      const log: string[] = []
      for (let k = 0; k < 10; k++) {
        const { doc } = e.state
        const start = (i: number) => { let at = 0; for (let j = 0; j < i; j++) at += doc.child(j).nodeSize; return at }
        const first = doc.child(0).type.name === 'front_matter' ? 1 : 0
        const i = first + rnd(doc.childCount - 1 - first)
        const what = rnd(7)
        log.push(`${what}@${i}`)
        const block = (): PMNode[] => [...read([picture(`新${k}`), `${drawing('n' + k)}\n\n图 ${1 + rnd(9)}　新${k}`, `表 ${1 + rnd(9)}　新${k}\n\n${table('N' + k)}`, `## 新${k}`, `## ${1 + rnd(4)} 新${k}`][rnd(5)]).children]
        if (what < 2) e.dispatch(closeHistory(e.state.tr).insert(start(i), block()))
        else if (what === 2) e.dispatch(closeHistory(e.state.tr).delete(start(i), start(Math.min(doc.childCount - 1, i + 1 + rnd(3)))))
        else if (what === 3) { const [a, b] = [start(i), start(Math.min(doc.childCount - 1, i + 2))]; const part = doc.slice(a, b).content; const tr = closeHistory(e.state.tr).delete(a, b); e.dispatch(tr.insert(tr.mapping.map(start(first + rnd(doc.childCount - first))), part)) }
        else if (what === 4) { e.undo(); if (rnd(2)) e.redo() }
        else e.countBy([null, '1-1', '1.1', '3-1'][rnd(4)])
        e.go('末尾')
        const say = `run ${run}: ${log.join(' ')}\n${e.text()}`
        const { state } = e
        if (figuresIn(state).plain) expect(figuresIn(state), say).toEqual(figuresOf(state.doc, opts, null, { base: figuresIn(state).base, first: null }))
        if (tablesIn(state).plain) expect(tablesIn(state), say).toEqual(tablesOf(state.doc, opts, null, { base: tablesIn(state).base, first: null }))
        for (const x of [figuresIn(state), tablesIn(state), tagsOf(equationsOf(state))]) if (x.plain) expect(x.inOrder, say).toBe(true)
        const named = new Map(places(state).map((x) => [x.name, x.number]))
        for (const m of e.text().matchAll(/\[[图表式] \(?([^\])]*)\)?\]\(#([^)]*)\)/g)) if (named.has(m[2])) expect(named.get(m[2]), `${say}\n${m[0]}`).toBe(m[1])
      }
      while (e.undo()) { /* all of it */ }
      expect(e.text(), `run ${run}: ${log.join(' ')}`).toBe(LONG)
    }
  })
  const places = (state: EditorState) => {
    const headings = collectHeadings(state.doc, opts)
    const things = collectThings(state.doc, opts, { captions: true, diagrams: DIAGRAMS, equations: equationsOf(state), figures: figuresIn(state) })
    return nameFigures(things, collectNumbered(state.doc, opts, things, equationsOf(state), true), headings)
  }
})
