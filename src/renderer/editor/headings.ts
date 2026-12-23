/** The headings of a document. Kept apart from `html.ts`, which needs a browser. */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseInline, type InlineOptions } from './inline'
import { perBlock } from './per-block'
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

/** The headings in one top-level block; `at` counts from its start. */
const inBlock = perBlock((block, opts) => {
  const out: { level: number; text: string; base: string; at: number }[] = []
  const look = (node: PMNode, at: number) => {
    if (node.type !== n.heading) return
    const raw = node.textContent
    const text = inlineText(raw, parseInline(raw, opts))
    out.push({ level: node.attrs.level, text, base: slug(text), at })
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
  return out
})

export function collectHeadings(doc: PMNode, opts: InlineOptions): Heading[] {
  const out: Heading[] = []
  const seen = new Map<string, number>()
  doc.forEach((block, pos) => {
    for (const { level, text, base, at } of inBlock(block, opts)) {
      const count = seen.get(base) ?? 0
      seen.set(base, count + 1)
      out.push({ level, text, id: count ? `${base}-${count}` : base, pos: pos + at })
    }
  })
  return out
}
