import { closeHistory, history, redo, undo } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import { check } from '../../src/check/check'
import { DIAGRAMS } from '../../src/renderer/editor/diagrams'
import { equationNumbers, equationsOf } from '../../src/renderer/editor/equation-numbers'
import { figureNumbers, figuresIn } from '../../src/renderer/editor/figure-numbers'
import { nameFigures } from '../../src/renderer/editor/figure-links'
import { captionLine, figuresOf, lineFor } from '../../src/renderer/editor/figures'
import { collectHeadings } from '../../src/renderer/editor/headings'
import { docToHtml, type HtmlOptions } from '../../src/renderer/editor/html'
import { linkKeeper } from '../../src/renderer/editor/link-keeper'
import type { LiveContext } from '../../src/renderer/editor/live'
import { mentionKeeper, staleMentions } from '../../src/renderer/editor/mention-keeper'
import { captionIssues, collectNumbered, mentionIssues } from '../../src/renderer/editor/mentions'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { serializeMarkdown } from '../../src/renderer/editor/serialize'
import { collectThings } from '../../src/renderer/editor/things'

// There is no page here to be cleaned.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (s: string) => s }) }))

const opts = { math: true, sub: false, sup: false, highlight: true, refs: new Map() } as never
const read = (text: string) => parseMarkdown(text).doc
const drawing = (name: string) => '```mermaid\ngraph LR\n' + name + '-->x\n```'
/** Each figure by its number, those that have it in the text in brackets. */
const counted = (text: string) => { const f = figuresOf(read(text), opts); return f.list.map((x) => (x.line ? `[${x.number ?? x.line.says!.number}]` : String(x.number))).join(' ') + (f.plain ? f.inOrder ? '' : ' wrong' : ' mixed') }

describe('Figures', () => {
  it('are counted together, pictures and diagrams with a line below', () => {
    const d = drawing('a')
    expect(counted(`![甲甲](a.svg)\n\n${d}\n\n图 2　复位\n\n![乙乙](b.svg)`)).toBe('1 [2] 3')
    expect(counted(`![甲甲](a.svg)\n\n${d}\n\n图 1 复位\n\n![乙乙](b.svg)`)).toBe('1 [2] 3 wrong')
    // Without a caption nothing is counted.
    expect(counted(`${d}\n\n如下。\n\n![甲甲](a.svg)\n\n![](b.svg)\n\n![乙乙](c.svg)`)).toBe('1 2')
    // In a quote, a list and with alignment around either.
    expect(counted(`> ${d.replaceAll('\n', '\n> ')}\n>\n> **图 1**：复位\n\n- 一\n\n  ${d.replaceAll('\n', '\n  ')}\n\n  图 2 复位\n\n${d}\n\n<div align="center">\n\n图 3 复位\n\n</div>`)).toBe('[1] [2] [3]')
    // A picture without a description may have a line as well, and not a second one if it has one.
    expect(counted('![](a.svg)\n\n图 1 甲\n\n![乙乙](b.svg)\n\n图 2 乙乙')).toBe('[1] 2 mixed')
  })
  it('go on from another number if the text is a part of a longer one', () => {
    const d = drawing('a')
    expect(counted(`${d}\n\n图 5 甲\n\n${d}\n\n图 6 乙`)).toBe('[5] [6]')
    expect(counted(`${d}\n\n图 5 甲\n\n${d}\n\n图 5 乙`)).toBe('[5] [6] wrong')
    expect(counted(`${d}\n\n图 5 甲\n\n![乙乙](b.svg)`)).toBe('[1] 2 wrong')
  })
  it('are left to those who count in another way', () => {
    const d = drawing('a')
    expect(counted(`${d}\n\n图 3-1 甲\n\n![乙乙](b.svg)\n\n${d}\n\n图 3-2 丙`)).toBe('[3-1] 1 [3-2] mixed')
    expect(counted(`![图 1 甲甲](a.svg)\n\n${d}\n\n图 2 乙`)).toBe('[2] mixed')
    expect(captionIssues(read(`![图 1 甲甲](a.svg)\n\n${d}\n\n图 2 乙`), opts)).toEqual([])
  })
  it('have a line that reads like a caption', () => {
    const says = (s: string) => { const x = captionLine(read(s).child(0), opts); return x && `${x.written}|${x.text}|${s.slice(...x.digits)}|${x.plain}` }
    expect(['图 2　复位时序', '**图 2** 复位', '*Figure 12. Reset*', '图2：复位', '图 2', '附图 2 复位', '图 2(a) 复位'].map(says)).toEqual(['图 2|复位时序|2|true', '图 2|复位|2|true', 'Figure 12|Reset|12|true', '图 2|复位|2|true', '图 2||2|true', '附图 2|复位|2|false', '图 2|(a) 复位|2|false'].map((x) => (x.includes('(a)') ? '图 2|复位|2|false' : x)))
    expect(['图 2 的复位早了一拍。', '图 2 复位以后才开始计数。', '[图 2](#复位) 复位', '如图 2', '表 2 参数', '图 2 复位\n接着说', '图 2 说明了一切'].map(says)).toEqual(Array(7).fill(null))
  })
  it('say what is wrong with a number, and what it should be', () => {
    const doc = read(`![甲甲](a.svg)\n\n${drawing('a')}\n\n**图 1** 复位时序\n`)
    expect(captionIssues(doc, opts).map((x) => [x.text, x.now, x.edits.map((e) => doc.textBetween(e.from, e.to) + '>' + e.text), x.after])).toEqual([['图 1', '图 2', ['1>2'], ' 复位时序']])
    const said = check(`# 题\n\n![甲甲](a.svg)\n\n${drawing('a')}\n\n图 1 复位时序\n`, { exists: () => true } as never)
    expect(JSON.stringify(said)).toContain('从头数过来，这是第 2 张图')
  })
  it('are named by their line, in the outline and for links', () => {
    const doc = read(`![甲甲](a.svg)\n\n${drawing('a')}\n\n图 2　复位时序\n\n![乙乙](b.svg)\n\n见图 2。`)
    const equations = { all: false, list: [], labels: new Map(), key: '' }
    const things = collectThings(doc, opts, { captions: true, diagrams: DIAGRAMS, equations })
    expect(things.map((x) => `${x.number}|${x.text}`)).toEqual(['图 1|甲甲', '图 2|复位时序', '图 3|乙乙'])
    for (const every of [false, true]) expect(nameFigures(things, collectNumbered(doc, opts, things, equations, every), []).map((x) => `${x.written}|${x.name}|${doc.nodeAt(x.pos)!.type.name}`)).toEqual(['图 1|甲甲|paragraph', '图 2|复位时序|fence', '图 3|乙乙|paragraph'])
    expect(mentionIssues(doc, opts, collectNumbered(doc, opts, things, equations))).toEqual([])
  })
  it('come out with their line in exports', async () => {
    const o: HtmlOptions = { inline: opts, src: (s: string) => s, diagrams: new Set(), equations: { all: false, list: [], labels: new Map(), key: '' }, standalone: true, pictures: { captions: true, numbers: true } } as never
    const doc = read(`![甲甲](a.svg)\n\n${drawing('a')}\n\n图 2　**复位**\n\n![乙乙](b.svg)\n\n见[图 2](#复位)。`)
    expect(await docToHtml(read(`${drawing('a')}\n\n图 2　**复位**`), o)).toContain('<p class="md-figcaption">图 2　<strong>复位</strong></p>')
    const word = await docToHtml(doc, { ...o, convert: true })
    expect(word).toMatch(/<div id="复位"><figure><pre class="mermaid">[^]*<\/pre>\s*<figcaption>图 2　<strong>复位<\/strong><\/figcaption><\/figure>/)
    expect(word).toContain('<figcaption>图 3　乙乙</figcaption>')
    const latex = await docToHtml(doc, { ...o, convert: true, latex: true, pictures: { captions: true, numbers: false } })
    expect(latex).toContain('<figcaption><strong>复位</strong></figcaption>')
    expect(latex).not.toContain('thefigure')
    // Its author counts otherwise than LaTeX would, and from there on it has to be told.
    const own = await docToHtml(read(`${drawing('a')}\n\n图 1　甲\n\n${drawing('b')}\n\n**图 3-2　乙 $x$**\n\n${drawing('c')}\n\n图 3-3　丙`), { ...o, convert: true, latex: true, pictures: { captions: true, numbers: false } })
    expect([...own.matchAll(/thefigure\}\{([^}]*)\}|<figcaption>(.*?)<\/figcaption>/g)].map((m) => m[1] ?? m[2].replace(/<[^>]*>/g, ''))).toEqual(['甲', '3-2', expect.stringMatching(/^乙 .*x/), '3-3', '丙'])
  })
  it('and titles of tables come out with their table', async () => {
    const o: HtmlOptions = { inline: opts, src: (s: string) => s, diagrams: new Set(), equations: { all: false, list: [], labels: new Map(), key: '' }, standalone: true, pictures: { captions: true, numbers: true } } as never
    const table = '| 列 |\n|---|\n| 1 |'
    const doc = read(`表 1　**参数**\n\n${table}\n\n${table}\n\n表 2：结果\n\n${table}\n\n文字\n\n${table}\n\n见[表 1](#参数)和[表 2](#结果)。`)
    const page = await docToHtml(doc, o)
    expect(page.match(/<p[^>]*md-tabcaption.*|<figure[^>]*>/g)).toEqual(['<p id="参数" class="md-tabcaption">表 1　<strong>参数</strong></p>', '<figure class="md-table-fig md-titled">', '<figure class="md-table-fig">', '<p id="结果" class="md-tabcaption">表 2：结果</p>', '<figure class="md-table-fig md-titled">', '<figure class="md-table-fig">'])
    const word = await docToHtml(doc, { ...o, convert: true })
    expect(word.match(/<table[^>]*>\n<caption>.*?<\/caption>/g)).toEqual(['<table id="参数">\n<caption>表 1　<strong>参数</strong></caption>', '<table id="结果">\n<caption>表 2：结果</caption>'])
    expect(word).not.toMatch(/<p[^>]*>表 \d/)
    const latex = await docToHtml(doc, { ...o, convert: true, latex: true, pictures: { captions: true, numbers: false } })
    expect([...latex.matchAll(/thetable\}\{([^}]*)\}|<caption>(.*?)<\/caption>/g)].map((m) => m[1] ?? m[2])).toEqual(['1', '<strong>参数</strong>', '2', '结果'])
    // What is copied stays as it is written.
    expect(await docToHtml(doc, { ...o, standalone: false })).not.toMatch(/tabcaption|titled/)
  })
})

function open(text: string) {
  const { doc, origin } = parseMarkdown(text)
  let mode: 'user' | 'outside' = 'user'
  let told = 0
  const ctx = { inline: () => opts, pictures: () => ({ captions: true }), src: (s: string) => s } as unknown as LiveContext
  const places = (state: EditorState) => {
    const headings = collectHeadings(state.doc, opts)
    const things = collectThings(state.doc, opts, { captions: true, diagrams: DIAGRAMS, equations: equationsOf(state), figures: figuresIn(state) })
    return { headings, named: nameFigures(things, collectNumbered(state.doc, opts, things, equationsOf(state), true), headings) }
  }
  let state = EditorState.create({ doc, plugins: [history(), figureNumbers(ctx), equationNumbers(() => false, () => {}), mentionKeeper(ctx, () => told++), linkKeeper(ctx, { places, links: () => mode })] })
  const e = {
    get state() { return state },
    dispatch: (tr: Transaction) => { state = state.applyTransaction(tr).state },
    text: () => serializeMarkdown(state.doc, origin).text.trim(),
    find: (words: string) => { let at = -1; state.doc.descendants((x, pos) => { if (at < 0 && x.isTextblock && x.textContent.includes(words)) at = pos; return at < 0 }); return at },
    /** Puts the caret behind some words. */
    go: (words: string) => { const at = e.find(words); e.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at + 1 + state.doc.nodeAt(at)!.textContent.indexOf(words) + words.length))) },
    type: (words: string) => { for (const c of words) e.dispatch(state.tr.insertText(c)) },
    back: (count: number) => { for (let i = 0; i < count; i++) e.dispatch(state.tr.delete(state.selection.from - 1, state.selection.from)) },
    undo: () => undo(state, e.dispatch), redo: () => redo(state, e.dispatch),
    paste: (at: number, md: string) => e.dispatch(closeHistory(state.tr).insert(at, read(md).content)),
    outside: (md: string) => { mode = 'outside'; e.dispatch(state.tr.replaceWith(0, state.doc.content.size, read(md).content)); mode = 'user' },
    lines: () => { const out: string[] = []; state.doc.forEach((x) => { if (x.type.name === 'paragraph') out.push(x.textContent) }); return out }
  }
  return e
}
const block = (node: PMNode) => node.nodeSize

describe('Numbers below diagrams', () => {
  const two = `![甲甲](a.svg)\n\n${drawing('a')}\n\n图 2　复位\n\n${drawing('b')}\n\n图 3　读出\n\n见[图 3](#读出)，也见图 2。\n\n末尾`
  it('go on counting when a picture is put in before them, in the same step', () => {
    const e = open(two)
    e.paste(0, '![新的](n.svg)')
    expect(e.lines()).toEqual(['![新的](n.svg)', '![甲甲](a.svg)', '图 3　复位', '图 4　读出', '见[图 4](#读出)，也见图 2。', '末尾'])
    // What is written by hand is not changed, but asked about.
    expect(staleMentions(e.state).map((x) => [x.text, x.now])).toEqual([['图 2', '3']])
    e.undo()
    expect(e.text()).toBe(two)
    expect(staleMentions(e.state)).toEqual([])
    const remove = (words: string) => { const at = e.find(words); e.dispatch(closeHistory(e.state.tr).delete(at, at + block(e.state.doc.nodeAt(at)!))) }
    // As long as the line of a diagram that is gone stands there, nobody knows what is to become of it.
    remove('graph LR\na')
    expect(e.lines().slice(1, 3)).toEqual(['图 2　复位', '图 3　读出'])
    remove('复位')
    expect(e.lines()).toEqual(['![甲甲](a.svg)', '图 2　读出', '见[图 2](#读出)，也见图 2。', '末尾'])
    e.undo()
    remove('复位')
    expect(e.lines()[1]).toBe('图 2　读出')
  })
  it('are right once a new line is written, whatever number it had', () => {
    const e = open(`![甲甲](a.svg)\n\n${drawing('a')}\n\n下面\n\n![乙乙](b.svg)\n\n${drawing('b')}\n\n图 3　读出\n\n末尾`)
    const looks = () => figuresIn(e.state).list.map((x) => x.number).join()
    e.go('下面')
    e.back(2)
    e.type('图 7 复位')
    // Nothing moves while it may still become a sentence.
    expect([looks(), e.lines()[1], e.lines()[3]]).toEqual(['1,2,3', '图 7 复位', '图 3　读出'])
    e.go('末尾')
    expect([looks(), e.lines()[1], e.lines()[3]]).toEqual(['1,2,3,4', '图 2 复位', '图 4　读出'])
    e.undo()
    expect(e.lines()[3]).toBe('图 3　读出')
  })
  it('stay quiet while a sentence about the diagram is written below it', () => {
    const e = open(`${drawing('a')}\n\n下面\n\n![乙乙](b.svg)\n\n${drawing('b')}\n\n图 2　读出\n\n末尾`)
    e.go('下面')
    e.back(2)
    for (const c of '图 1 里的复位早了一拍。') { e.type(c); expect(e.lines()[2]).toBe('图 2　读出') }
    e.go('末尾')
    expect(e.lines()[2]).toBe('图 2　读出')
  })
  it('and while the number itself is written anew', () => {
    const e = open(two)
    e.go('图 2')
    for (const step of [() => e.back(1), () => e.type('9'), () => e.back(2)]) { step(); expect(e.lines()[2]).toBe('图 3　读出') }
    e.type(' 5')
    e.go('末尾')
    expect(e.lines().slice(1, 3)).toEqual(['图 2　复位', '图 3　读出'])
    // Somebody who takes the line away has one figure less.
    const at = e.find('图 2　复位')
    e.dispatch(e.state.tr.delete(at, at + block(e.state.doc.nodeAt(at)!)))
    expect(e.lines()[1]).toBe('图 2　读出')
  })
  it('begin where the author lets them begin', () => {
    const e = open(`${drawing('a')}\n\n图 5　甲\n\n${drawing('b')}\n\n图 6　乙\n\n末尾`)
    e.paste(0, `${drawing('c')}\n\n图 1　丙`)
    expect(e.lines()).toEqual(['图 5　丙', '图 6　甲', '图 7　乙', '末尾'])
    e.undo()
    e.go('图 5')
    e.back(1)
    e.type('1')
    e.go('末尾')
    expect(e.lines()).toEqual(['图 1　甲', '图 2　乙', '末尾'])
  })
  it('are left alone where they are wrong already, in a text from elsewhere, and where somebody counts by chapter', () => {
    const wrong = open(two.replace('图 3　读出', '图 7　读出'))
    wrong.paste(0, '![新的](n.svg)')
    expect(wrong.lines().slice(2, 4)).toEqual(['图 2　复位', '图 7　读出'])
    const e = open('甲')
    e.outside(two.replace('图 2　复位', '图 4　复位'))
    expect(e.lines()[1]).toBe('图 4　复位')
    const chapters = open(`${drawing('a')}\n\n图 3-1　甲\n\n${drawing('b')}\n\n图 3-2　乙`)
    const text = chapters.text()
    chapters.paste(0, '![新的](n.svg)')
    expect(chapters.text()).toBe('![新的](n.svg)\n\n' + text)
    expect(lineFor(chapters.state.doc, figuresIn(chapters.state), chapters.state.doc.content.size)).toBe('图 3-3　')
  })
  it('give a new one the number of its place', () => {
    const e = open(two)
    expect([0, e.find('graph LR\nb'), e.state.doc.content.size].map((x) => lineFor(e.state.doc, figuresIn(e.state), x))).toEqual(['图 1　', '图 3　', '图 4　'])
    expect(lineFor(read(drawing('a')), figuresOf(read(drawing('a')), opts), 0)).toBe('图 1　')
  })
  it('are 1, 2, 3 whatever is done, and undoing all of it leads back', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 1)
    const rnd = (k: number) => { seed = seed * 48271 % 2147483647; return seed % k }
    for (let run = 0; run < Number(process.env.FUZZ_RUNS ?? 60); run++) {
      const text = ['甲', '乙', '丙', '丁'].map((w, i) => ((i + run) % 2 ? `![${w}${w}](${i}.svg)` : `${drawing(w)}\n\n图 ${i + 1}　${w}${w}`) + `\n\n见[图 ${4 - i}](#${'丁丙乙甲'[i].repeat(2)})。`).join('\n\n') + '\n\n末尾'
      const e = open(text)
      const log: string[] = []
      for (let k = 0; k < 10; k++) {
        const { doc } = e.state
        const start = (i: number) => { let at = 0; for (let j = 0; j < i; j++) at += doc.child(j).nodeSize; return at }
        const i = rnd(doc.childCount - 1)
        const what = rnd(7)
        log.push(`${what}@${i}`)
        if (what === 0) e.paste(start(i), rnd(2) ? `![新${k}](n.svg)` : `${drawing('n' + k)}\n\n图 ${1 + rnd(9)}　新${k}`)
        else if (what === 1) { const n = 1 + rnd(3); e.dispatch(closeHistory(e.state.tr).delete(start(i), start(Math.min(doc.childCount - 1, i + n)))) }
        else if (what === 2) { const [a, b] = [start(i), start(Math.min(doc.childCount - 1, i + 2))]; const part = doc.slice(a, b).content; const tr = closeHistory(e.state.tr).delete(a, b); e.dispatch(tr.insert(tr.mapping.map(start(rnd(doc.childCount))), part)) }
        else if (what === 3) { const at = e.find('图 '); if (at >= 0) { e.go(e.state.doc.nodeAt(at)!.textContent); e.dispatch(closeHistory(e.state.tr)); e.type('改') } }
        else if (what === 4) { e.undo(); if (rnd(2)) e.redo() }
        else if (what === 5) { const f = figuresIn(e.state).list.find((x) => x.line); if (f) { e.dispatch(closeHistory(e.state.tr).setSelection(TextSelection.create(e.state.doc, f.line!.to))); e.back(1); if (rnd(3)) e.type(String(rnd(10))) } }
        else { const f = figuresOf(e.state.doc, opts); const pos = e.state.doc.child(0).type.name === 'fence' ? 0 : -1; if (pos === 0 && !f.list.some((x) => x.pos === 0) && f.inOrder) e.paste(e.state.doc.child(0).nodeSize, lineFor(e.state.doc, f, 0) + '新') }
        e.go('末尾')
        const figures = figuresIn(e.state)
        const say = `run ${run}: ${log.join(' ')}\n${e.text()}`
        expect(figures, say).toEqual(figuresOf(e.state.doc, opts, null, { base: figures.base, first: null }))
        if (figures.plain) expect(figures.list.map((x) => x.line?.says?.number ?? String(x.number)), say).toEqual(figures.list.map((_x, j) => String(j + 1 + figures.base)))
      }
      while (e.undo()) { /* all of it */ }
      expect(e.text(), `run ${run}: ${log.join(' ')}`).toBe(text)
    }
  })
})
