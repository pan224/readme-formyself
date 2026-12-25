/** Addresses of links and pictures in Markdown that is still text, to be changed without touching anything else. */
import { mapSrcset } from './sources'
import { vcdIn } from './vcd-name'

/** The same text, as long as before, with blanks in place of code: that shows how a link is written, and is none. */
export function withoutCode(text: string): string {
  const blank = (s: string) => s.replace(/[^\r\n]/g, ' ')
  let fence = ''
  return text.split(/(?<=\n)/).map((line) => {
    const f = /^\s*(?:[>*+-]\s+|\d+[.)]\s+)*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) { if (f?.startsWith(fence) && !line.replace(/^[\s>]*[`~]+/, '').trim()) fence = ''; return blank(line) }
    if (f) { fence = f; return blank(line) }
    return line.includes('`') ? line.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, blank) : line
  }).join('')
}

const LINK = /(?<!\\)\]\(\s*(?:<([^<>\n]*)>|((?:[^\s()<>]|\([^\s()]*\)){1,2000}))(?=\s*\)|\s+["'(])/dg
const NAMED = /^(?: {0,3}>)* {0,3}\[(?!\^)[^\]\n]{1,999}\]:\s*(?:<([^<>\n]*)>|(\S+))/dgm
const TAG = /<(?:a|img|video|audio|source)\b(?:"[^"]{0,2000}"|'[^']{0,2000}'|[^'">]){0,1000}>/gi
const ATTRIBUTE = /(\s)([\w:-]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

/** The first line of a diagram, which names the file it was made from. */
const WAVE = /^[^\S\n]*(?:(?:>|[*+-]|\d+[.)])[^\S\n]*)*(?:`{3,}|~{3,})[^\S\n]*wavedrom\b[^\n]*\n[ \t>]*([^\n]*)/gim

/** How an address is written, which decides what has to be escaped in it: in angle brackets, bare, or in an attribute. */
export type Around = 'brackets' | 'bare' | 'attribute'

/** The same address can need different signs in another place, so new ones are looked up by both. */
export const addressKey = (address: string, around: Around): string => `${around} ${address}`

/** Changes the addresses for which `next` gives another one. It gets them without what is around them. */
export function mapAddresses(text: string, next: (address: string, around: Around) => string | null | undefined): string {
  const plain = withoutCode(text)
  const edits: { from: number; to: number; text: string }[] = []
  for (const re of [LINK, NAMED]) for (const m of plain.matchAll(re)) {
    const i = m[1] === undefined ? 2 : 1
    const put = next(m[i], i === 1 ? 'brackets' : 'bare')
    if (put !== null && put !== undefined && put !== m[i]) edits.push({ from: m.indices![i]![0], to: m.indices![i]![1], text: put })
  }
  const inTag = (address: string) => next(address.replace(/&amp;/gi, '&'), 'attribute')?.replace(/&/g, '&amp;') ?? address
  for (const m of plain.matchAll(TAG)) {
    const tag = m[0].replace(ATTRIBUTE, (all, space, name, is, a, b, c) =>
      /^(?:href|src|poster|srcset)$/i.test(name) ? `${space}${name}${is}"${/t$/i.test(name) ? mapSrcset(a ?? b ?? c, inTag) : inTag(a ?? b ?? c)}"` : all)
    // Quotes alone are no reason to write it anew.
    if (tag.replace(/["']/g, '') !== m[0].replace(/["']/g, '')) edits.push({ from: m.index, to: m.index + m[0].length, text: tag })
  }
  for (const m of text.matchAll(WAVE)) {
    const file = vcdIn(m[1])
    // It is written as it is there; elsewhere addresses have signs with a meaning.
    const put = file && next(file.path.replace(/[%#?]/g, encodeURIComponent), 'bare')
    if (!put) continue
    const from = m.index + m[0].length - m[1].length + file.at
    let to = put
    try { to = decodeURIComponent(put) } catch { /* it has a percent sign of its own */ }
    if (to !== file.path) edits.push({ from, to: from + file.path.length, text: to })
  }
  let out = text
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}
