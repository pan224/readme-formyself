/** Work on a document that is done once for each of its top-level blocks. */
import type { Node as PMNode } from 'prosemirror-model'
import type { InlineOptions } from './inline'

/** Remembers what `work` made of a block. Blocks never change, an edited one is another object; and those that are gone are forgotten. */
export function perBlock<T>(work: (block: PMNode, opts: InlineOptions) => T): (block: PMNode, opts: InlineOptions) => T {
  const known = new WeakMap<PMNode, { opts: InlineOptions; made: T }>()
  return (block, opts) => {
    const hit = known.get(block)
    if (hit && hit.opts.refs === opts.refs && hit.opts.math === opts.math && hit.opts.sub === opts.sub && hit.opts.sup === opts.sup && hit.opts.highlight === opts.highlight) return hit.made
    const made = work(block, opts)
    known.set(block, { opts, made })
    return made
  }
}
