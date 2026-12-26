import type { Node as PMNode } from 'prosemirror-model'

/**
 * Remembers which source text each top-level block came from. ProseMirror nodes are immutable, so
 * a block that is still the same object has not been edited and can be written back verbatim.
 */
export interface Origin {
  /** `sep` is the text between the previous block and this one (or the start of the file). */
  blocks: { node: PMNode; src: string; sep: string; /** Before links in it have followed what they lead to, for an undo. */ was?: { node: PMNode; src: string } }[]
  /** Text after the last block, normally a newline. */
  tail: string
  /** The whole text, returned as it is while no block has changed. */
  text: string
}

export const emptyOrigin = (): Origin => ({ blocks: [], tail: '\n', text: '' })
