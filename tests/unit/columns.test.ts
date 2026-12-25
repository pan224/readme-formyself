import { describe, expect, it } from 'vitest'
import { cellWidth, columnStyles, decimalTails, textWidth } from '../../src/renderer/editor/columns'
import { parseInline } from '../../src/renderer/editor/inline'
import { parseMarkdown } from '../../src/renderer/editor/parse'

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() } as Parameters<typeof parseInline>[1]
const width = (s: string) => cellWidth(s, parseInline(s, opts)).line
const word = (s: string) => cellWidth(s, parseInline(s, opts)).word
const styles = (md: string) => columnStyles(parseMarkdown(md).doc.child(0), (c) => parseInline(c.textContent, opts))
/** Works out `--fill` for a table this wide, in em of 16 pixels. */
const level = (css: string, px: number) => new Function('calc', 'min', 'clamp', 'return ' + css.replaceAll('100cqw', String(px)).replace(/([\d.]+)px/g, '$1').replace(/([\d.]+)em/g, '($1*16)'))((x: number) => x, Math.min, (a: number, x: number, b: number) => Math.max(a, Math.min(x, b))) as number / 16
/** The widths that the columns are promised in a table this wide, in em, and what they take together with their edges, in pixels. */
const promised = (md: string, px: number, floor = 4) => {
  const { row, columns } = styles(md)
  const [words, fill] = /^--words:(.*);--fill:(.*)$/.exec(row)!.slice(1).map((x) => level(x, px))
  const widths = columns.map((c) => { const [w, word] = [...c.matchAll(/([\d.]+)em/g)].map((m) => +m[1]); return Math.min(w, Math.max(floor, Math.min(word, words), fill)) })
  return { widths, sum: widths.reduce((a, b) => a + b) * 16 + 27 * widths.length + 2 }
}

describe('width of cells', () => {
  it('counts what shows, not the markers', () => {
    expect(width('**核心**')).toBeCloseTo(2 * 1.07)
    expect(width('[现用](http://example.com/a/very/long/address)')).toBeCloseTo(2)
    expect(width('![图](a.png)')).toBe(0)
    expect(width('第一行<br>二')).toBeCloseTo(3)
    expect(width('')).toBe(0)
  })
  it('finds the longest word, which may go through several signs', () => {
    expect(word('一二三 ab abcd')).toBeCloseTo(4 * 0.58)
    expect(word('ab**cd**ef')).toBeCloseTo(4 * 0.58 + 2 * 0.58 * 1.07)
    expect(word('一二三四五')).toBe(0)
    expect(word('`ab.md`')).toBeCloseTo(5 * 0.57 + 0.8)
    expect(word('`ab 中文`')).toBeCloseTo(2 * 0.57 + 0.4)
    expect(word('well-known')).toBeLessThan(textWidth('known') + 0.6)
  })
  it('leaves room between scripts', () => {
    expect(textWidth('PC端')).toBeGreaterThan(textWidth('PC') + textWidth('端'))
  })
})

describe('width of columns', () => {
  it('promises short columns one line and shares the rest', () => {
    const table = `| 章 | 内容 | 何时读 |\n|---|---|---|\n| 附录 | ${'长'.repeat(80)} | 理解现用算法 |`
    expect(styles(table).columns).toEqual(['--w:2.2em;--word:2.2em', '--w:16em;--word:4em', '--w:6.2em;--word:4em'])
    // Wide enough for all: nobody is held back.
    expect(promised(table, 800).widths).toEqual([2.2, 16, 6.2])
    // Too narrow: the promises add up to the width of the table, and the short ones are kept in full.
    const { widths, sum } = promised(table, 400)
    expect([widths[0], widths[2]]).toEqual([2.2, 6.2])
    expect(sum).toBeCloseTo(400)
  })
  it('keeps words whole', () => {
    const { widths, sum } = promised(`| 名称 | 说明 | 备注 |\n|---|---|---|\n| \`settings.json\` | ${'长'.repeat(60)} | ${'长'.repeat(60)} |`, 400)
    expect(widths[0]).toBeGreaterThan(8)
    expect(widths[1]).toBeCloseTo(widths[2])
    expect(sum).toBeCloseTo(400)
  })
  it('breaks what is as long as a line', () => {
    const { widths, sum } = promised(`| 说明 | 出处 |\n|---|---|\n| ${'长'.repeat(60)} | \`projects\\notes\\a_very_long_name_of_a_file.md\` |`, 400)
    expect(widths[0]).toBeCloseTo(widths[1])
    expect(sum).toBeCloseTo(400)
  })
  it('uses all the room there is, and takes no more than that as long as every column can have the least', () => {
    let seed = 5
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }
    for (let i = 0; i < 300; i++) {
      const row = Array.from({ length: 1 + random(8) }, () => ['长'.repeat(1 + random(30)), 'w'.repeat(1 + random(9)), 'ab '.repeat(1 + random(12)), 'x_'.repeat(20)][random(4)])
      const table = `|${row.join('|')}|\n|${'---|'.repeat(row.length)}`
      const least = promised(table, 1).sum
      const full = promised(table, 9999).sum
      expect(least).toBeLessThanOrEqual(row.length * (4 * 16 + 27) + 2.1)
      for (const px of [300, 500, 900]) {
        const near = Math.abs(promised(table, px).sum - Math.max(least, Math.min(full, px)))
        expect(near).toBeLessThan(1)
        // Paper cannot scroll.
        expect(promised(table, px, 1).sum).toBeLessThan(Math.max(px, row.length * (16 + 27) + 2) + 1)
      }
    }
  })
  it('shares equally when all are long', () => {
    const { widths } = promised(`| a | b |\n|---|---|\n| ${'长'.repeat(40)} | ${'长'.repeat(90)} |`, 440)
    expect(widths.map((w) => Math.round(w * 16))).toEqual([192, 192])
  })
})

describe('numbers in a column', () => {
  const tails = (values: string[], align = '---:') => decimalTails(parseMarkdown(`| 值 |\n| ${align} |\n${values.map((v) => `| ${v} |\n`).join('')}`).doc.child(0), (c) => parseInline(c.textContent, opts))[0].map((x) => x ?? null)
  it('meet at the decimal point', () => {
    expect(tails(['0.0038', '2.1', '175', '1', '9.80665'])).toEqual(['0', '0000', '.00000', '.00000', ''])
    expect(tails(['−12.5', '**3**', '+1,024.25', '≈ 7.5'])).toEqual(['0', '.00', '', '0'])
    expect(tails(['12.5%', '8%', '—'])).toEqual(['', '.0', null])
    expect(tails(['¥12.50', '¥8', '', ''])).toEqual(['', '.00', null, null])
  })
  it('stay as they are where that would say nothing or be wrong', () => {
    for (const x of [['1', '22', '333'], ['1.5', '2.5'], ['1.5'], ['1.5 V', '20 mV'], ['1.5', '文字', '其他', '10'], ['$1.5$', '$10$'], ['`1.5`', '`10`'], ['2024.1.5', '1.25']]) expect(tails(x)).toEqual([])
    expect(tails(['1.5', '10'], ':--')).toEqual([])
    expect(tails(['1.5', '10'], ':-:')).toEqual([])
  })
  it('have room for what they lack', () => {
    const w = (values: string[]) => Number(/--w:([\d.]+)em/.exec(styles(`| 值 |\n| ---: |\n${values.map((v) => `| ${v} |\n`).join('')}`).columns[0])![1])
    expect(w(['0.0000038', '1234567'])).toBeGreaterThan(w(['0.0038', '1234567']) + 1.5)
  })
})
