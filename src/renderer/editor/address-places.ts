/** Where the addresses of links and pictures stand in the text, for whoever changes words without seeing them. */
import type { Node as PMNode } from 'prosemirror-model'
import { slug } from '../../shared/outline'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'

interface AddressPlace { from: number; to: number; /** `#…`, the name of a heading or figure. */ name: boolean; /** Between `<` and `>`, where blanks may stand. */ angled: boolean }

const inBlock = perBlock((block, opts) => {
  const out: AddressPlace[] = []
  const look = (node: PMNode, at: number) => {
    const raw = node.textContent
    if (!node.isTextblock || node.type.spec.code || !raw.includes('](')) return
    const visit = (list: InlineNode[]) => {
      for (const x of list) {
        if (x.type === 'link' || x.type === 'image') {
          const m = /^\]\(\s*(<?)((?<=<)[^>]*|\S*?)(?=>|\s|\)$)/.exec(raw.slice(x.closeStart, x.to))
          if (m?.[2]) { const to = at + 1 + x.closeStart + m[0].length; out.push({ from: to - m[2].length, to, name: m[2][0] === '#', angled: !!m[1] }) }
        }
        visit(x.children)
      }
    }
    visit(parseInline(raw, opts))
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
  return out
})

/**
 * How a word has to be spelt that is put into the text at a place. Within `[…](#signal-path)` “data path” becomes `data-path`,
 * as the heading or caption will be called that gets the same word; in other addresses a blank would end the link.
 */
export function spelling(doc: PMNode, opts: InlineOptions): (from: number, to: number, word: string) => string {
  const all: AddressPlace[] = []
  doc.forEach((block, by) => { for (const x of inBlock(block, opts)) all.push({ ...x, from: x.from + by, to: x.to + by }) })
  all.sort((a, b) => a.from - b.from)
  return (from, to, word) => {
    let [low, high] = [0, all.length]
    while (low < high) { const mid = (low + high) >> 1; if (all[mid].to < to) low = mid + 1; else high = mid }
    const x = all[low]
    if (!x || from < x.from || to > x.to) return word
    return x.name && from > x.from ? slug(word) : x.angled ? word : word.replace(/\s/g, '%20')
  }
}
