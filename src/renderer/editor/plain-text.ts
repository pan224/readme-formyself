/** The text of a document as a reader sees it. Kept apart from the clipboard, which needs a browser. */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseInline, type InlineOptions } from './inline'
import { hasInline } from './schema'

/** The text of every textblock between two positions, with Markdown markers removed. */
export function plainParts(doc: PMNode, from: number, to: number, opts: InlineOptions): string[] {
  const out: string[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true
    const text = node.textContent.slice(Math.max(0, from - pos - 1), Math.min(node.content.size, to - pos - 1))
    out.push(hasInline(node) ? inlineText(text, parseInline(text, opts)) : text)
    return false
  })
  return out
}
/** Text between two positions with Markdown markers removed, one line per textblock. */
export const plainText = (doc: PMNode, from: number, to: number, opts: InlineOptions): string => plainParts(doc, from, to, opts).join('\n')
