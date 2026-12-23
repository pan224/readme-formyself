/** The headings of a document. Kept apart from `html.ts`, which needs a browser. */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseInline, type InlineOptions } from './inline'
import { n } from './schema'

export const slug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-')

export interface Heading {
  level: number
  text: string
  id: string
  pos: number
  /** Start of its line in the Markdown; known in source mode only. */
  offset?: number
}

export function collectHeadings(doc: PMNode, opts: InlineOptions): Heading[] {
  const out: Heading[] = []
  const seen = new Map<string, number>()
  doc.descendants((node, pos) => {
    if (node.type === n.heading) {
      const raw = node.textContent
      const text = inlineText(raw, parseInline(raw, opts))
      const base = slug(text)
      const count = seen.get(base) ?? 0
      seen.set(base, count + 1)
      out.push({ level: node.attrs.level, text, id: count ? `${base}-${count}` : base, pos })
    }
    return !node.isTextblock
  })
  return out
}
