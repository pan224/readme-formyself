import { describe, expect, it } from 'vitest'
import { cellWidth, columnStyles, textWidth } from '../../src/renderer/editor/columns'
import { parseInline } from '../../src/renderer/editor/inline'
import { parseMarkdown } from '../../src/renderer/editor/parse'

const opts = { math: true, sub: true, sup: true, highlight: true, refs: new Map() } as Parameters<typeof parseInline>[1]
const width = (s: string) => cellWidth(s, parseInline(s, opts))
const styles = (md: string) => columnStyles(parseMarkdown(md).doc.child(0), (c) => parseInline(c.textContent, opts))
/** Works out `--fill` for a table this wide, in em of 16 pixels. */
const level = (fill: string, px: number) => new Function('return ' + fill.replace('max', 'Math.max').replaceAll('100cqw', String(px)).replace(/([\d.]+)px/g, '$1').replace(/([\d.]+)em/g, '($1*16)'))() as number / 16

describe('width of cells', () => {
  it('counts what shows, not the markers', () => {
    expect(width('**核心**')).toBeCloseTo(2 * 1.07)
    expect(width('[现用](http://example.com/a/very/long/address)')).toBeCloseTo(2)
    expect(width('![图](a.png)')).toBe(0)
    expect(width('第一行<br>二')).toBeCloseTo(3)
    expect(width('')).toBe(0)
  })
  it('leaves room between scripts', () => {
    expect(textWidth('PC端')).toBeGreaterThan(textWidth('PC') + textWidth('端'))
  })
})

describe('width of columns', () => {
  it('promises short columns one line and shares the rest', () => {
    const { widths, fill } = styles(`| 章 | 内容 | 何时读 |\n|---|---|---|\n| 附录 | ${'长'.repeat(80)} | 理解现用算法 |`)
    expect(widths).toEqual(['2.2em', '16em', '6.2em'])
    // Wide enough for all: nobody is held back.
    expect(level(fill, 800)).toBeGreaterThan(16)
    // Too narrow: the promises add up to the width of the table, and the short ones are kept in full.
    const l = level(fill, 400)
    expect(l).toBeGreaterThan(6.2)
    expect((2.2 + 6.2 + l) * 16 + 27 * 3 + 2).toBeCloseTo(400)
  })
  it('shares equally when all are long', () => {
    const { fill } = styles(`| a | b |\n|---|---|\n| ${'长'.repeat(40)} | ${'长'.repeat(90)} |`)
    expect(level(fill, 440) * 16).toBeCloseTo((440 - 56) / 2)
  })
})
