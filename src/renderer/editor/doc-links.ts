/** The links in a document that may lead to other documents, each with its place and the words around it. */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseAttrs, parseInline, type InlineNode, type InlineOptions } from './inline'
import { basename } from './paths'
import { perBlock } from './per-block'
import { n } from './schema'

export interface DocLink {
  pos: number
  /** In source mode, where its line begins. */
  offset?: number
  address: string
  /** The sentence, with the words of the link at `[start, end)`. */
  text: string
  start: number
  end: number
}

/** Not a place in this document, and not on the web. */
const MAY_LEAD = /^(?!#|(?!file:)[a-z][a-z0-9+.-]+:)./i
/** Whether an address is that of a document, by its looks. */
export const leadsToDoc = (address: string): boolean => MAY_LEAD.test(address) && /^[^#?]*\.(?:md|markdown|mdown|mkdn?|mdwn|mdx|[rq]md|txt|text)(?:[#?]|$)/i.test(address)
const nameOf = (address: string): string => basename(address.replace(/[#?].*$/, ''))

const inBlock = perBlock((block, opts) => {
  const out: DocLink[] = []
  const add = (pos: number, address: string, text: string, start: number, end: number) => {
    if (start === end) { const name = nameOf(address); text = text.slice(0, start) + name + text.slice(end); end = start + name.length }
    const cut = Math.max(0, start - 24)
    const dots = cut ? '…' : ''
    out.push({ pos, address, text: (dots + text.slice(cut)).slice(0, 200), start: start - cut + dots.length, end: Math.min(200, end - cut + dots.length) })
  }
  /** `lead`: what begins the row of a table, by which one knows it. */
  const inText = (node: PMNode, at: number, lead: string) => {
    const raw = node.textContent
    if (!/\]|<a\s/i.test(raw)) return
    let text = lead
    const found: { pos: number; address: string; start: number; end: number }[] = []
    const walk = (list: InlineNode[], from: number, to: number) => {
      let pos = from
      for (const x of list) {
        text += raw.slice(pos, x.from)
        pos = x.to
        const start = text.length
        if (x.type === 'emoji' || x.type === 'entity') text += x.value
        else if (x.type === 'break') text += ' '
        else if (!/^(?:comment|htmltag|footnote|ref)$/.test(x.type)) walk(x.children, x.openEnd, x.closeStart)
        const address = x.type === 'link' ? x.href : x.type === 'html' && x.value === 'a' ? parseAttrs(x.attrs).href : ''
        if (address && MAY_LEAD.test(address)) found.push({ pos: at + 1 + x.from, address, start, end: text.length })
      }
      text += raw.slice(pos, to)
    }
    walk(parseInline(raw, opts), 0, raw.length)
    text = text.replaceAll('\n', ' ')
    for (const x of found) add(x.pos, x.address, text, x.start, x.end)
  }
  let row = ''
  const look = (node: PMNode, at: number, index: number) => {
    if (node.type === n.html_block) {
      const plain = (s: string) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')
      for (const m of node.textContent.matchAll(/<a(\s[^>]*)>([^]*?)<\/a>/gi)) { const { href } = parseAttrs(m[1]); const label = plain(m[2]).trim(); if (href && MAY_LEAD.test(href)) add(at, href, label, 0, label.length) }
    } else if (node.type.spec.tableRole === 'row') {
      const first = node.firstChild!.textContent
      row = inlineText(first, parseInline(first, opts)).trim()
    } else if (node.type.spec.tableRole) column = index
    else if (node.isTextblock && !node.type.spec.code) inText(node, at, node.type === n.cell_text && column && row ? row + ' | ' : '')
  }
  let column = 0
  look(block, 0, 0)
  if (!block.isTextblock) block.descendants((node, pos, _parent, i) => { look(node, pos + 1, i); return !node.isTextblock })
  return out
})

export function collectDocLinks(doc: PMNode, opts: InlineOptions): DocLink[] {
  const out: DocLink[] = []
  doc.forEach((block, pos) => { for (const x of inBlock(block, opts)) out.push({ ...x, pos: pos + x.pos }) })
  return out
}
