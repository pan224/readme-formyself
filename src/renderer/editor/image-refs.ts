/** Finds the image addresses in a document and the chapters they stand in. */
import type { Node as PMNode } from 'prosemirror-model'
import { chapterName } from '../../shared/image-names'
import type { Around } from '../../shared/addresses'
import { vcdIn } from '../../shared/vcd-name'
import { collectHeadings } from './headings'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'
import { hasInline, n } from './schema'

export interface ImageRef {
  /** Range of the address in the document, with its angle brackets if it has any. */
  from: number
  to: number
  src: string
  /** The address as it is written, without what is around it, and what that is: for `addressKey`. */
  written: string
  around: Around
  /** `wave`: the file of a simulator that a diagram was made from, which goes along with the document and is no picture. */
  kind: 'image' | 'html' | 'link' | 'wave'
}
export const isPicture = (r: ImageRef): boolean => r.kind === 'image' || r.kind === 'html'

const IMG_SRC = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

/** Every image of the document in reading order, in Markdown or HTML, links, which may lead to an image file, and files of diagrams. Reference-style ones are left out: their address stands elsewhere. */
export function imageRefs(doc: PMNode, opts: InlineOptions): ImageRef[] {
  const out: ImageRef[] = []
  const html = (text: string, start: number) => {
    for (const m of text.matchAll(IMG_SRC)) {
      const own = m[1] ?? m[2]
      const to = start + m.index + m[0].length - 1
      const src = own.replace(/&amp;/gi, '&')
      if (src) out.push({ from: to - own.length, to, src, written: src, around: 'attribute', kind: 'html' })
    }
  }
  doc.descendants((node, pos) => {
    if (node.type === n.html_block) html(node.textContent, pos + 1)
    if (node.type === n.fence && node.attrs.lang === 'wavedrom') {
      const from = vcdIn(node.textContent)
      // It is written as it is there; elsewhere addresses have signs with a meaning.
      const src = from?.path.replace(/[%#?]/g, encodeURIComponent)
      if (from && src) out.push({ from: pos + 1 + from.at, to: pos + 1 + from.at + from.path.length, src, written: src, around: 'bare', kind: 'wave' })
    }
    if (!hasInline(node)) return !node.isTextblock
    const text = node.textContent
    if (!/\]\(|<img/i.test(text)) return false
    const visit = (list: InlineNode[]) => {
      for (const x of list) {
        if ((x.type === 'image' || x.type === 'link') && x.hrefAt && x.href) {
          const own = text.slice(...x.hrefAt)
          const brackets = /^<.*>$/.test(own)
          out.push({ from: pos + 1 + x.hrefAt[0], to: pos + 1 + x.hrefAt[1], src: x.href, written: brackets ? own.slice(1, -1) : own, around: brackets ? 'brackets' : 'bare', kind: x.type })
        }
        if (x.type === 'htmltag' && x.value === 'img') html(text.slice(x.from, x.to), pos + 1 + x.from)
        visit(x.children)
      }
    }
    visit(parseInline(text, opts))
    return false
  })
  return out.sort((a, b) => a.from - b.from)
}

/** Addresses of what a document shows and does not only link to. Asked after every edit, so each block is read once. */
export function shownFiles(doc: PMNode, opts: InlineOptions): string[] {
  const out: string[] = []
  doc.forEach((block) => { out.push(...shownIn(block, opts)) })
  return out
}
const shownIn = perBlock((block, opts) => imageRefs(block.type.schema.topNodeType.create(null, block), opts).filter((r) => r.kind !== 'link').map((r) => r.src))

/** Section numbers such as 2.1. A single first-level heading at the top is the title and does not count. */
export function sectionNumbers(levels: number[]): string[] {
  const title = levels[0] === 1 && levels.indexOf(1, 1) < 0
  const rest = title ? levels.slice(1) : levels
  const base = Math.min(...rest)
  const counts: number[] = []
  const numbers = rest.map((level) => {
    const depth = level - base
    counts.length = Math.min(counts.length, depth + 1)
    while (counts.length <= depth) counts.push(0)
    counts[depth]++
    return counts.join('.')
  })
  return title ? ['0', ...numbers] : numbers
}

/** The chapter at a position, as it goes into file names. Text above the first heading belongs to the document itself. */
export function chapterFinder(doc: PMNode, opts: InlineOptions, by: 'chapter' | 'number', docStem: string): (pos: number) => string {
  const headings = collectHeadings(doc, opts)
  const own = chapterName(docStem) || 'image'
  const names = by === 'number' ? sectionNumbers(headings.map((h) => h.level)) : headings.map((h) => chapterName(h.text) || own)
  return (pos) => names[headings.findLastIndex((h) => h.pos <= pos)] ?? (by === 'number' ? '0' : own)
}
