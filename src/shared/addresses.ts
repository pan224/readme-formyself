/** Addresses of links and pictures in Markdown that is still text, to be changed without touching anything else. */
import { mapSrcset } from './sources'
import { vcdIn } from './vcd-name'

/** So many places that lead to a document are listed. */
export const MOST_LINKS = 5000

/** The same text, as long as before, with blanks in place of code and formulas: those show how a link is written, or look like one, and are none. */
export function withoutCode(text: string): string {
  const blank = (s: string) => s.replace(/[^\r\n]/g, ' ')
  const lines = text.split(/(?<=\n)/)
  let fence = ''
  let comment = false
  /** The line in which a formula ends, up to where there. */
  let formula: { line: number; at: number } | null = null
  /** No line further down ends a block with a formula. */
  let open = false
  /** Lines indented by four blanks are code, unless they belong to a list or a note. */
  let within = false
  let above: 'blank' | 'code' | 'text' = 'blank'
  return lines.map((line, i) => {
    let done = ''
    // Behind a backtick there may be none in the rest of the line, or it is code in a text.
    const f = /^\s*(?:[>*+-]\s+|\d+[.)]\s+)*(`{3,}(?![^\n]*`)|~{3,})/.exec(line)?.[1]
    if (fence) { if (f?.startsWith(fence) && !line.replace(/^[\s>]*[`~]+/, '').trim()) fence = ''; return blank(line) }
    if (comment) { comment = !line.includes('-->'); return line }
    if (formula) {
      if (i < formula.line) return blank(line)
      done = blank(line.slice(0, formula.at))
      line = line.slice(formula.at)
      formula = null
      above = 'text'
      if (!line.trim()) return done + line
    }
    if (/^ {0,3}<!--/.test(line)) { comment = !line.includes('-->'); above = 'text'; return line }
    if (f) { fence = f; above = 'text'; return blank(line) }
    if (!open && !done && /^[\s>]*\$\$(?!.*\$\$)/.test(line)) {
      let end = i + 1
      while (end < lines.length && !/\$\$\s*$/.test(lines[end])) end++
      open = end === lines.length
      if (!open) { formula = { line: end, at: lines[end].length }; return blank(line) }
    }
    if (!done && !line.trim()) { if (above === 'text') above = 'blank'; return line }
    if (done) { /* the line goes on after a formula */ } else if (/^ {0,3}(?:[*+-]\s|\d+[.)]\s|\[\^)/.test(line)) within = true
    else if (!/^\s/.test(line) && above !== 'text') within = false
    if (!done && !within && above !== 'text' && /^(?: {4}| {0,3}\t)/.test(line)) { above = 'code'; return blank(line) }
    above = 'text'
    if (line.includes('`')) line = line.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, blank)
    if (!line.includes('$')) return done + line
    line = line.replace(/(?<!\\)(?:\$\$[^$\n]+\$\$|\$(?![\s$])(?:[^$\\\n]|\\.)*?(?<!\s)\$(?!\d))/g, blank)
    // One that begins in the middle of a paragraph and goes on in its next lines.
    const from = line.lastIndexOf('$$')
    for (let k = i + 1; from >= 0 && k < lines.length && lines[k].trim(); k++) {
      const at = lines[k].indexOf('$$')
      if (at >= 0) { formula = { line: k, at: at + 2 }; line = line.slice(0, from) + blank(line.slice(from)); break }
    }
    return done + line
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

export interface AddressEdit { from: number; to: number; text: string }
export type NextAddress = (address: string, around: Around) => string | null | undefined

/** A path that is written as it is: elsewhere addresses have signs with a meaning. */
function pathEdit(path: string, at: number, next: NextAddress): AddressEdit | null {
  const put = next(path.replace(/[%#?]/g, encodeURIComponent), 'bare')
  if (!put) return null
  let to = put
  try { to = decodeURIComponent(put) } catch { /* it has a percent sign of its own */ }
  return to === path ? null : { from: at, to: at + path.length, text: to }
}
/** The file that the first line of a diagram names, `at` being where that line begins. */
export function waveEdit(line: string, at: number, next: NextAddress): AddressEdit | null {
  const file = vcdIn(line)
  return file && pathEdit(file.path, at + file.at, next)
}
/** The folder in which addresses with a `/` in front begin. The front matter names it as seen from the document, and begins at `at`. */
export function rootEdit(yaml: string, at: number, next: NextAddress): AddressEdit | null {
  const m = /^(typora-root-url:[ \t]*(["']?))(.+?)\2[ \t]*\r?$/m.exec(yaml)
  return m && pathEdit(m[3], at + m.index + m[1].length, next)
}
const FRONT = /^(---[ \t]*\r?\n)([^]*?\n)---[ \t]*(?:\r?\n|$)/

/** Changes the addresses for which `next` gives another one. It gets them without what is around them. */
export function mapAddresses(text: string, next: NextAddress): string {
  let out = text
  for (const e of addressEdits(text, next).reverse()) out = out.slice(0, e.from) + e.text + out.slice(e.to)
  return out
}
/** The same as changes at their places, in order. */
export function addressEdits(text: string, next: NextAddress): AddressEdit[] {
  const plain = withoutCode(text)
  const edits: AddressEdit[] = []
  for (const re of [LINK, NAMED]) for (const m of plain.matchAll(re)) {
    const i = m[1] === undefined ? 2 : 1
    const put = next(m[i], i === 1 ? 'brackets' : 'bare')
    if (put !== null && put !== undefined && put !== m[i]) edits.push({ from: m.indices![i]![0], to: m.indices![i]![1], text: put })
  }
  const inTag = (address: string) => next(address.replace(/&amp;/gi, '&'), 'attribute')?.replace(/&/g, '&amp;') ?? address
  for (const m of plain.matchAll(TAG)) for (const a of m[0].matchAll(ATTRIBUTE)) {
    if (!/^(?:href|src|poster|srcset)$/i.test(a[2])) continue
    const quoted = a[6] === undefined
    const old = a[4] ?? a[5] ?? a[6]
    const put = /t$/i.test(a[2]) ? mapSrcset(old, inTag) : inTag(old)
    if (put === old || /t$/i.test(a[2]) && put === mapSrcset(old, (x) => x)) continue
    const to = m.index + a.index + a[0].length - (quoted ? 1 : 0)
    edits.push({ from: to - old.length, to, text: quoted ? put : `"${put}"` })
  }
  const front = FRONT.exec(text)
  const root = front && rootEdit(front[2], front[1].length, next)
  if (root) edits.push(root)
  for (const m of text.matchAll(WAVE)) {
    const e = waveEdit(m[1], m.index + m[0].length - m[1].length, next)
    if (e) edits.push(e)
  }
  return edits.sort((a, b) => a.from - b.from)
}
