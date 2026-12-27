import type { Node as PMNode } from 'prosemirror-model'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { describe, expect, it, test } from 'vitest'
import { eachBlock } from '../../src/renderer/editor/block-decorations'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { schema } from '../../src/renderer/editor/schema'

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

describe('what lies inside a block', () => {
  type Asked = { forChild(offset: number, node: unknown): { find(): { from: number; to: number }[] } }
  const doc = schema.node('doc', null, Array.from({ length: 6000 }, (_, i) => schema.node('paragraph', null, [schema.text(`第 ${i} 段`)])))
  const blocks: [number, PMNode][] = []
  doc.forEach((x: PMNode, pos: number) => { blocks.push([pos, x]) })
  const whole = blocks.map(([pos, x]) => Decoration.node(pos, pos + x.nodeSize, { class: 'x' }))
  const inside = (set: DecorationSet, i: number) => (set as unknown as Asked).forChild(...blocks[i]).find().map((x) => [x.from, x.to])
  it('is the same with and without many blocks that have a look of their own', () => {
    const part = Decoration.inline(blocks[5][0] + 2, blocks[5][0] + 4, { class: 'y' })
    const set = DecorationSet.create(doc, [...whole, part])
    expect(inside(set, 5)).toEqual([[1, 3]])
    expect(inside(set, 6)).toEqual([])
    // One that reaches over several blocks belongs to each of them.
    const over = DecorationSet.create(doc, [...whole, Decoration.inline(blocks[7][0] + 2, blocks[9][0] + 3, { class: 'y' })])
    expect([7, 8, 9, 10].map((i) => inside(over, i).length)).toEqual([1, 1, 1, 0])
  })
  it('is found without looking through all of them for each block', () => {
    const set = DecorationSet.create(doc, whole.slice(0, 3000)) as unknown as Asked & { local: Decoration[] }
    let looks = 0
    set.local = new Proxy(set.local, { get: (all, k) => { looks++; return Reflect.get(all, k) } })
    for (const block of blocks) set.forChild(...block)
    // Once each, and the length for each block; the library does it 18 million times.
    expect(looks).toBeGreaterThan(3000)
    expect(looks).toBeLessThan(20_000)
  })
})
