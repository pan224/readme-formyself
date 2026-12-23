import { Decoration, DecorationSet } from 'prosemirror-view'
import { expect, test } from 'vitest'
import { eachBlock } from '../../src/renderer/editor/block-decorations'
import { parseMarkdown } from '../../src/renderer/editor/parse'

test('a set made block by block is the one the library would make', () => {
  const { doc } = parseMarkdown('# one\n\ntwo **three**\n\n- a\n- b\n  - c\n\n---\n\n| x | y |\n| --- | --- |\n| 1 | 2 |\n\n> q\n>\n> r\n\nlast')
  const all: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    all.push(Decoration.inline(pos + 1, pos + 1 + node.content.size, { class: 'x' }), Decoration.inline(pos + 1, pos + 2, { nodeName: 'b' }))
    return false
  })
  const whole = DecorationSet.create(doc, all.slice())
  const parts = eachBlock(doc, (block, offset) => DecorationSet.create(block, all.filter((d) => d.from > offset && d.to < offset + block.nodeSize).map((d) => {
    const { attrs } = (d as unknown as { type: { attrs: Record<string, string> } }).type
    return Decoration.inline(d.from - offset - 1, d.to - offset - 1, attrs)
  })))
  expect((parts as unknown as { eq(x: DecorationSet): boolean }).eq(whole)).toBe(true)
  expect(parts.find().map((d) => [d.from, d.to])).toEqual(whole.find().map((d) => [d.from, d.to]))
  expect(eachBlock(doc, () => DecorationSet.empty)).toBe(DecorationSet.empty)
})
