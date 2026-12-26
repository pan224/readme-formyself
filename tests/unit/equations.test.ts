import { describe, expect, it } from 'vitest'
import { collectEquations, equationAt, linesOf, onlyLine, planOf, texOf, withNumbers, withRefs } from '../../src/renderer/editor/equations'
import { inlineText, parseInline } from '../../src/renderer/editor/inline'
import { parseMarkdown } from '../../src/renderer/editor/parse'

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const tex = (s: string, start = 1, all = false) => flat(withNumbers(planOf(s), start, all))
const labels = (md: string, all = false) => [...collectEquations(parseMarkdown(md).doc, all).labels].map(([l, t]) => `${l} ${t.shown}`)

describe('numbers of formulas', () => {
  it('go to those with a label, or to all', () => {
    expect(tex('a=b \\label{eq:x}', 3)).toBe('a=b \\tag{3}')
    expect(tex('a=b')).toBe('a=b')
    expect(tex('a=b', 2, true)).toBe('a=b \\tag{2}')
    expect(tex('a=b \\notag', 2, true)).toBe('a=b \\notag')
    expect(tex('a=b \\tag{甲}', 2, true)).toBe('a=b \\tag{甲}')
    expect(tex('\\begin{aligned}a&=b\\\\c&=d\\label{x}\\end{aligned}')).toBe('\\begin{aligned}a&=b\\\\c&=d\\end{aligned} \\tag{1}')
    // Behind a comment the number would be one as well.
    expect(withNumbers(planOf('a % \\label{no}'), 1, true)).toBe('a % \\label{no}\n\\tag{1}')
  })
  it('go to every line of the environments that number', () => {
    expect(tex('\\begin{align}a&=b\\\\c&=d\\label{x}\\\\e&=f\\nonumber\\\\g\\tag{*}\\end{align}', 4)).toBe('\\begin{align}a&=b \\tag{4}\\\\c&=d \\tag{5}\\\\e&=f\\nonumber\\\\g\\tag{*}\\end{align}')
    expect(tex('\\begin{align}a\\\\b\\\\\n\\end{align}')).toBe('\\begin{align}a \\tag{1}\\\\b \\tag{2}\\\\ \\end{align}')
    expect(tex('\\begin{align*}a\\\\b\\label{x}\\end{align*}', 1, true)).toBe('\\begin{align*}a\\\\b \\tag{1}\\end{align*}')
    // The lines of what is inside are not lines of its own.
    expect(tex('\\begin{gather}\\begin{cases}1\\\\2\\end{cases}\\\\{x\\\\y}\\end{gather}')).toBe('\\begin{gather}\\begin{cases}1\\\\2\\end{cases} \\tag{1}\\\\{x\\\\y} \\tag{2}\\end{gather}')
    expect(tex('\\begin{equation}\\begin{split}a\\\\b\\end{split}\\end{equation}')).toBe('\\begin{equation}\\begin{split}a\\\\b\\end{split} \\tag{1}\\end{equation}')
  })
  it('are counted through the document, and the first of two equal labels counts', () => {
    const md = '$$\na\\label{a}\n$$\n\n> $$x$$\n>\n> $$\n> b\\label{b}\n> $$\n\n- $$\n  \\begin{align}c\\label{c}\\\\d\\label{d}\\end{align}\n  $$\n\n$$e\\tag{甲}\\label{e}$$\n\n$$f\\label{a}$$\n\n$$g\\label{g}\\tag*{B-1}$$\n'
    expect(labels(md)).toEqual(['a (1)', 'b (2)', 'c (3)', 'd (4)', 'e (甲)', 'g B-1'])
    expect(labels(md, true)).toEqual(['a (1)', 'b (3)', 'c (4)', 'd (5)', 'e (甲)', 'g B-1'])
    const eqs = collectEquations(parseMarkdown(md).doc, false)
    expect(flat(texOf(eqs, equationAt(eqs, eqs.list[2].pos), eqs.list[2].node.textContent))).toBe('b \\tag{2}')
    expect(equationAt(eqs, eqs.list[2].pos + 1)).toBe(undefined)
    expect(labels('文字\n\n```\n$$a\\label{x}$$\n```\n')).toEqual([])
  })
  it('stand in formulas that mention them', () => {
    const { labels: to } = collectEquations(parseMarkdown('$$a\\label{a}$$\n').doc, false)
    expect(withRefs('x \\overset{\\eqref{a}}{=} y, \\ref{ a }, \\eqref{b}\\label{q}', to)).toBe('x \\overset{\\text{(1)}}{=} y, \\text{1}, \\text{??}')
  })
  it('do not take long with strange text', () => {
    const began = performance.now()
    planOf('\\begin{align}' + '{'.repeat(30_000) + '\\\\'.repeat(30_000) + '\\label{'.repeat(20_000))
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

describe('references to formulas', () => {
  const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() }
  const refs = (text: string) => parseInline(text, opts).filter((x) => x.type === 'ref').map((x) => `${text.slice(x.from, x.to)} ${x.value} ${x.display}`)
  it('are read in the text and as a formula of their own', () => {
    expect(refs('由 \\eqref{eq:a} 和$\\eqref{eq:b}$，$ x $，式 \\ref{c d}。')).toEqual(['\\eqref{eq:a} eq:a true', '$\\eqref{eq:b}$ eq:b true', '\\ref{c d} c d false'])
    expect(refs('\\\\eqref{a} `\\eqref{b}` \\eqref{} \\eqrefs{a} \\ref{a{b}} $x+\\eqref{a}$')).toEqual([])
    const text = '**见 \\eqref{a}** 后'
    expect(inlineText(text, parseInline(text, opts))).toBe('见  后')
  })
})

describe('one line of several', () => {
  const lines = (tex: string) => linesOf(collectEquations(parseMarkdown(`$$\n${tex}\n$$\n`).doc, false)).map((x) => onlyLine(x).replace(/\s+/g, ' '))
  it('stands by itself, with its number', () => {
    expect(lines('\\begin{align}\na &= b \\tag{3} \\\\\nc &= d \\label{x} \\\\ e \\notag\n\\end{align}')).toEqual([
      '\\begin{aligned} a &= b \\end{aligned}\\tag*{(3)}', '\\begin{aligned} c &= d \\end{aligned}\\tag*{(1)}', '\\begin{aligned} e \\end{aligned}'])
    expect(lines('\\begin{alignat}{2} a &= b \\\\ {2} &= d \\end{alignat}')).toEqual(['\\begin{aligned} a &= b \\end{aligned}\\tag*{(1)}', '\\begin{aligned} {2} &= d \\end{aligned}\\tag*{(2)}'])
    expect(lines('x \\tag{1}')).toEqual(['x \\tag{1}'])
  })
})
