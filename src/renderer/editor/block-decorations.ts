/** Decorations for a whole document, made one top-level block at a time. */
import type { Node as PMNode } from 'prosemirror-model'
import { DecorationSet, type Decoration } from 'prosemirror-view'

/**
 * The set that `DecorationSet.create` would make of the decorations of all top-level blocks. That function goes through
 * all decorations for every block, which takes a third of a second for a megabyte of text. `make` gets each block with
 * its position; the positions in its set count from the inside of the block. The constructor used here is not part of
 * the published interface: `tests/unit/block-decorations.test.ts` notices when it changes.
 */
export function eachBlock(doc: PMNode, make: (block: PMNode, offset: number) => DecorationSet): DecorationSet {
  const children: (number | DecorationSet)[] = []
  doc.forEach((block, offset) => {
    const set = make(block, offset)
    if (set !== DecorationSet.empty) children.push(offset, offset + block.nodeSize, set)
  })
  const Raw = DecorationSet as unknown as new (local: Decoration[], children: (number | DecorationSet)[]) => DecorationSet
  return children.length ? new Raw([], children) : DecorationSet.empty
}
