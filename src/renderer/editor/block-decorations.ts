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

/**
 * When the view goes from a block to the next it asks each set for what lies inside, and the library looks through all
 * decorations of whole blocks for that, although only one of a part of a text can reach into a block. With a thousand
 * captions and numbers in a document that was a third of the time of every letter. Sets without such parts are
 * therefore asked by a copy that has only what lies inside.
 */
interface RawSet { local: { inline: boolean }[]; children: (number | DecorationSet)[]; forChild(offset: number, node: PMNode): unknown }
const setProto = DecorationSet.prototype as unknown as RawSet
const slowForChild = setProto.forChild
const insides = new WeakMap<RawSet, RawSet>()
setProto.forChild = function (this: RawSet, offset, node) {
  if (this.local.length < 8) return slowForChild.call(this, offset, node)
  let inside = insides.get(this)
  if (!inside) {
    const Raw = DecorationSet as unknown as new (local: Decoration[], children: (number | DecorationSet)[]) => RawSet
    insides.set(this, inside = this.local.some((x) => x.inline) ? this : new Raw([], this.children))
  }
  return slowForChild.call(inside, offset, node)
}
