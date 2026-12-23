import { readFileSync } from 'node:fs'
import { TextSelection } from 'prosemirror-state'
import { expect, test } from 'vitest'
import { plainText } from '../../src/renderer/editor/plain-text'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { countText, docStats } from '../../src/renderer/ui/stats'

const opts = { math: true, sub: false, sup: false, highlight: true, refs: new Map() }

test('counting block by block gives what counting the whole text gives', () => {
  for (const md of ['', 'a', 'a\n\n\n\n\n\nb', '---', '> ---', '[toc]\n\n中文 **bold** x_y', '- a\n- [ ] b\n\n  c\n\n```\nx\n\ny\n```', readFileSync('tests/e2e/fixtures/showcase.md', 'utf8')]) {
    const { doc } = parseMarkdown(md)
    const { size } = doc.content
    const at = (from: number, to: number) => countText(plainText(doc, from, to, opts), 300)
    expect(docStats(doc, null, opts, 300)).toEqual({ all: at(0, size), selection: null })
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647) % (size + 1)
    for (let i = 0; i < 300; i++) {
      const s = TextSelection.between(doc.resolve(next()), doc.resolve(next()))
      if (!s.empty) expect(docStats(doc, s, opts, 300).selection).toEqual(at(s.from, s.to))
    }
  }
})
