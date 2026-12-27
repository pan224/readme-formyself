/**
 * Inline Markdown parser that keeps source positions.
 *
 * Textblocks in the document store *raw* Markdown, so the same tree drives both the editor
 * decorations (which markers to hide, what to style) and HTML export. Follows CommonMark's
 * delimiter algorithm, with the CJK-friendly flanking rule so that `**你好。**世界` is bold.
 */
import emojiData from 'markdown-it-emoji/lib/data/full.mjs'
import { decodeEntities, decodeEntity } from './entities'

export type InlineType =
  | 'strong' | 'em' | 'del' | 'mark' | 'sub' | 'sup'
  | 'code' | 'math' | 'link' | 'image' | 'autolink' | 'url' | 'footnote' | 'emoji'
  | 'ref' | 'escape' | 'entity' | 'html' | 'htmltag' | 'comment' | 'break'

export interface InlineNode {
  type: InlineType
  from: number
  to: number
  /** End of the opening marker; content is `[openEnd, closeStart)`. */
  openEnd: number
  closeStart: number
  children: InlineNode[]
  href?: string
  title?: string
  /** Where the address of an inline link or image stands, with its angle brackets. */
  hrefAt?: [number, number]
  /** Emoji character, decoded entity, footnote id, label of a formula, or HTML tag name, depending on `type`. */
  value?: string
  /** Raw attribute text of an HTML tag. */
  attrs?: string
  closing?: boolean
  /** A formula on a line of its own, or a reference in brackets. */
  display?: boolean
}

export interface LinkRef { href: string; title: string }

export interface InlineOptions {
  math: boolean
  sub: boolean
  sup: boolean
  highlight: boolean
  refs: ReadonlyMap<string, LinkRef>
  /** Labels of the notes there are: `[^0-9]` is text if there is none of that name. Without this, all count that look like one. */
  notes?: ReadonlySet<string>
}

export const emojiMap: Record<string, string> = emojiData

interface Delim {
  delim: string
  from: number
  to: number
  length: number
  canOpen: boolean
  canClose: boolean
}
interface Bracket { bracket: true; image: boolean; from: number; to: number; active: boolean }
type Part = InlineNode | Delim | Bracket

const isNode = (p: Part): p is InlineNode => 'type' in p
const isDelim = (p: Part): p is Delim => 'delim' in p

const PUNCT = /[\p{P}\p{S}]/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u
const ASCII_PUNCT = /[!-/:-@[-`{-~]/
const HTML_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*)\s*(\/?)>/
const AUTOLINK = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/
const EMAIL_LINK = /^<([\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)>/
const BARE_URL = /^(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>[\]\u2018-\u201d\u2026\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]+/i
// Ends in letters: `electron@38.1.0` is a package.
const BARE_EMAIL = /^[A-Za-z0-9][\w.+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/
const ENTITY = /^&(?:#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/i
const EMOJI = /^:([a-z0-9_+-]+):/i
/** To the number of a formula. Many write it as a formula, because other programs want it so. */
const REF = /^\\(eq)?ref\{([^{}\n]+)\}/
const REF_IN_MATH = /^\s*\\(eq)?ref\s*\{([^{}\n]+)\}\s*$/
const FOOTNOTE = /^\[\^([^\]\s]+)\]/
/** Tags that only change how their text looks. They are shown at work instead of as source. */
export const STYLE_TAGS = new Set(['u', 'b', 'i', 'em', 'strong', 's', 'del', 'ins', 'sub', 'sup', 'mark', 'small', 'big', 'span', 'font', 'kbd', 'q', 'cite', 'abbr', 'code', 'samp', 'var', 'center', 'a', 'label', 'bdo', 'ruby', 'rt', 'rp', 'strike', 'tt', 'dfn', 'time', 'acronym', 'nobr'])
const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'wbr', 'source', 'track', 'embed'])

export const normalizeLabel = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase()

const node = (type: InlineType, from: number, to: number, openEnd: number, closeStart: number, extra: Partial<InlineNode> = {}): InlineNode =>
  ({ type, from, to, openEnd, closeStart, children: [], ...extra })

function charBefore(text: string, pos: number): string {
  if (pos <= 0) return ' '
  const lo = text.charCodeAt(pos - 1)
  return lo >= 0xdc00 && lo <= 0xdfff && pos > 1 ? text.slice(pos - 2, pos) : text[pos - 1]
}
function charAfter(text: string, pos: number): string {
  return pos >= text.length ? ' ' : String.fromCodePoint(text.codePointAt(pos)!)
}

function flanking(text: string, from: number, to: number, ch: string): { canOpen: boolean; canClose: boolean } {
  const before = charBefore(text, from)
  const after = charAfter(text, to)
  const wsB = /\s/.test(before), wsA = /\s/.test(after)
  const puB = PUNCT.test(before), puA = PUNCT.test(after)
  const left = !wsA && (!puA || wsB || puB || CJK.test(before) || CJK.test(after))
  const right = !wsB && (!puB || wsA || puA || CJK.test(after) || CJK.test(before))
  if (ch !== '_') return { canOpen: left, canClose: right }
  return { canOpen: left && (!right || puB), canClose: right && (!left || puA) }
}

/** What ends an address. Other spaces, such as the wide one of Chinese, are part of it. */
const SPACE = /[\x00-\x20\x7f]/

const unescapeText = (s: string): string =>
  s.replace(/\\([!-/:-@[-`{-~])|&(?:#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/gi, (m, esc) => esc ?? decodeEntity(m) ?? m)

/** Parses `(dest "title")` starting at the opening paren. */
function parseTarget(text: string, pos: number, lenient: boolean): { end: number; href: string; title: string; hrefAt?: [number, number] } | null {
  let i = pos + 1
  const ws = () => { while (i < text.length && SPACE.test(text[i])) i++ }
  ws()
  let href = ''
  const begin = i
  if (text[i] === '<') {
    const m = /^<((?:[^<>\n\\]|\\.)*)>/.exec(text.slice(i))
    if (!m) return null
    href = m[1]
    i += m[0].length
  } else {
    let depth = 0
    const start = i
    for (; i < text.length; i++) {
      const c = text[i]
      if (c === '\\' && i + 1 < text.length && ASCII_PUNCT.test(text[i + 1])) { i++; continue }
      if (SPACE.test(c)) break
      if (c === '(') depth++
      else if (c === ')') { if (depth === 0) break; depth-- }
    }
    if (depth !== 0) return null
    href = text.slice(start, i)
  }
  const afterDest = i
  ws()
  let title = ''
  if (i > afterDest && /["'(]/.test(text[i] ?? '')) {
    const m = /^(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|\(((?:[^()\\]|\\[\s\S])*)\))/.exec(text.slice(i))
    if (m) {
      title = m[1] ?? m[2] ?? m[3] ?? ''
      i += m[0].length
      ws()
    }
  }
  if (text[i] === ')') return { end: i + 1, href: unescapeText(href), title: unescapeText(title), hrefAt: [begin, afterDest] }
  if (!lenient) return null
  // Images pasted from Explorer often carry unescaped spaces; accept them up to the closing paren.
  const m = /^\(([^()\n]+)\)/.exec(text.slice(pos))
  if (!m) return null
  const start = pos + 1 + m[1].length - m[1].trimStart().length
  return { end: pos + m[0].length, href: m[1].trim(), title: '', hrefAt: [start, start + m[1].trim().length] }
}

const DELIM_TYPES: Record<string, InlineType> = { '~2': 'del', '~1': 'sub', '=2': 'mark', '^1': 'sup' }

/** CommonMark "process emphasis" over a sibling list, then pairs up inline HTML tags. */
function resolve(parts: Part[], opts: InlineOptions): InlineNode[] {
  for (let c = 0; c < parts.length; c++) {
    const closer = parts[c]
    if (!isDelim(closer) || !closer.canClose) continue
    for (let o = c - 1; o >= 0; o--) {
      const opener = parts[o]
      if (!isDelim(opener) || opener.delim !== closer.delim || !opener.canOpen) continue
      const openLen = opener.to - opener.from
      const closeLen = closer.to - closer.from
      if (!openLen || !closeLen) continue
      let size: number
      let type: InlineType | undefined
      if (closer.delim === '*' || closer.delim === '_') {
        if ((opener.canClose || closer.canOpen) && (opener.length + closer.length) % 3 === 0 &&
          !(opener.length % 3 === 0 && closer.length % 3 === 0)) continue
        size = openLen >= 2 && closeLen >= 2 ? 2 : 1
        type = size === 2 ? 'strong' : 'em'
      } else {
        if (openLen !== closeLen) continue
        size = openLen
        type = DELIM_TYPES[closer.delim + size]
        if (!type || (type === 'sub' && !opts.sub) || (type === 'sup' && !opts.sup) || (type === 'mark' && !opts.highlight)) continue
      }
      const wrapped = node(type, opener.to - size, closer.from + size, opener.to, closer.from)
      wrapped.children = pairHtml(parts.slice(o + 1, c).filter(isNode))
      opener.to -= size
      closer.from += size
      parts.splice(o + 1, c - o - 1, wrapped)
      c = o + 2
      if (opener.to === opener.from) { parts.splice(o, 1); c-- }
      if (closer.to === closer.from) { parts.splice(c, 1); c-- } else c--
      break
    }
  }
  return pairHtml(parts.filter(isNode))
}

function pairHtml(nodes: InlineNode[]): InlineNode[] {
  if (!nodes.some((n) => n.type === 'htmltag' && n.closing)) return nodes
  const out: InlineNode[] = []
  for (const n of nodes) {
    if (n.type === 'htmltag' && n.closing) {
      let i = out.length - 1
      while (i >= 0 && !(out[i].type === 'htmltag' && !out[i].closing && out[i].value === n.value && !VOID_TAGS.has(n.value!))) i--
      if (i >= 0) {
        const open = out[i]
        const el = node('html', open.from, n.to, open.to, n.from, { value: open.value, attrs: open.attrs })
        el.children = out.splice(i + 1)
        out[i] = el
        continue
      }
    }
    out.push(n)
  }
  return out
}

/** Where the next `count` dollar signs are that could end a formula, or -1. Code comes first: `$PATH` in it ends none. */
export function dollars(text: string, from: number, count: 1 | 2): number {
  for (let j = from; j < text.length; j++) {
    if (text[j] === '\\' && count === 1) j++
    else if (text[j] === '$' && (count === 1 || text[j + 1] === '$')) return j
    else if (text[j] === '`') {
      const run = /`+/y
      run.lastIndex = j
      const n = run.exec(text)![0].length
      const end = new RegExp('(?<!`)`{' + n + '}(?!`)', 'g')
      end.lastIndex = j + n
      j = (end.exec(text)?.index ?? j) + n - 1
    }
  }
  return -1
}

export function parseInline(text: string, opts: InlineOptions): InlineNode[] {
  const parts: Part[] = []
  const len = text.length
  let i = 0
  const footnote = (at: number) => { const m = FOOTNOTE.exec(text.slice(at)); return m && (opts.notes?.has(m[1]) ?? true) ? m : null }

  while (i < len) {
    const ch = text[i]
    switch (ch) {
      case '\\': {
        const next = text[i + 1]
        if (next === '\n') { parts.push(node('break', i, i + 1, i + 1, i + 1)); i += 2; continue }
        const ref = next === 'e' || next === 'r' ? REF.exec(text.slice(i, i + 200)) : null
        if (ref) { const to = i + ref[0].length; parts.push(node('ref', i, to, to, to, { value: ref[2].trim(), display: !!ref[1] })); i = to; continue }
        if (next && ASCII_PUNCT.test(next)) { parts.push(node('escape', i, i + 2, i + 1, i + 2)); i += 2; continue }
        break
      }
      case '`': {
        let n = 1
        while (text[i + n] === '`') n++
        const re = new RegExp('(?<!`)`{' + n + '}(?!`)', 'g')
        re.lastIndex = i + n
        const m = re.exec(text)
        if (!m) { i += n; continue }
        let a = i + n, b = m.index
        const body = text.slice(a, b)
        if (/^[ \n]/.test(body) && /[ \n]$/.test(body) && /[^ \n]/.test(body)) { a++; b-- }
        parts.push(node('code', i, m.index + n, a, b))
        i = m.index + n
        continue
      }
      case '$': {
        if (!opts.math) break
        if (text[i + 1] === '$') {
          const end = dollars(text, i + 2, 2)
          if (end > i + 2) {
            parts.push(node('math', i, end + 2, i + 2, end, { display: true }))
            i = end + 2
            continue
          }
          i += 2
          continue
        }
        if (/\s/.test(text[i + 1] ?? ' ')) break
        const j = dollars(text, i + 1, 1)
        // A dollar sign behind a blank opens another formula. This one was a price.
        if (j > 0 && !/\s/.test(text[j - 1]) && !/[0-9]/.test(text[j + 1] ?? '')) {
          const ref = REF_IN_MATH.exec(text.slice(i + 1, j))
          parts.push(ref ? node('ref', i, j + 1, j + 1, j + 1, { value: ref[2].trim(), display: !!ref[1] }) : node('math', i, j + 1, i + 1, j))
          i = j + 1
          continue
        }
        break
      }
      case '<': {
        const rest = text.slice(i)
        let m = AUTOLINK.exec(rest)
        if (m) { parts.push(node('autolink', i, i + m[0].length, i + 1, i + m[0].length - 1, { href: m[1] })); i += m[0].length; continue }
        m = EMAIL_LINK.exec(rest)
        if (m) { parts.push(node('autolink', i, i + m[0].length, i + 1, i + m[0].length - 1, { href: 'mailto:' + m[1] })); i += m[0].length; continue }
        m = /^<!--[\s\S]*?-->/.exec(rest)
        if (m) { parts.push(node('comment', i, i + m[0].length, i, i + m[0].length)); i += m[0].length; continue }
        m = HTML_TAG.exec(rest)
        if (m) {
          const end = i + m[0].length
          parts.push(node('htmltag', i, end, end, end, { value: m[2].toLowerCase(), attrs: m[3], closing: m[1] === '/' }))
          i = end
          continue
        }
        break
      }
      case '&': {
        const m = ENTITY.exec(text.slice(i))
        const decoded = m && decodeEntity(m[0])
        if (m && decoded) { parts.push(node('entity', i, i + m[0].length, i, i + m[0].length, { value: decoded })); i += m[0].length; continue }
        break
      }
      case ':': {
        const m = EMOJI.exec(text.slice(i, i + 64))
        const key = m?.[1].toLowerCase() ?? ''
        const value = Object.hasOwn(emojiMap, key) ? emojiMap[key] : undefined
        if (m && value) { parts.push(node('emoji', i, i + m[0].length, i + 1, i + m[0].length - 1, { value })); i += m[0].length; continue }
        break
      }
      case '!':
        if (text[i + 1] === '[') {
          // `Really![^1]` has a note after it, `![^1](a.png)` is a picture.
          const note = footnote(i + 1)
          if (note && !/[[(]/.test(text[i + 1 + note[0].length] ?? '')) break
          parts.push({ bracket: true, image: true, from: i, to: i + 2, active: true })
          i += 2
          continue
        }
        break
      case '[': {
        const m = footnote(i)
        if (m) { parts.push(node('footnote', i, i + m[0].length, i + 2, i + m[0].length - 1, { value: m[1] })); i += m[0].length; continue }
        parts.push({ bracket: true, image: false, from: i, to: i + 1, active: true })
        i++
        continue
      }
      case ']': {
        let b = parts.length - 1
        while (b >= 0 && !('bracket' in parts[b])) b--
        if (b < 0) break
        const open = parts[b] as Bracket
        if (!open.active) { parts.splice(b, 1); break }
        let end = -1, href = '', title = '', hrefAt: [number, number] | undefined
        if (text[i + 1] === '(') {
          const t = parseTarget(text, i + 1, open.image)
          if (t) ({ end, href, title, hrefAt } = t)
        }
        if (end < 0) {
          const label = /^\[((?:[^[\]\\]|\\.)*)\]/.exec(text.slice(i + 1))
          const key = label?.[1] ? label[1] : text.slice(open.to, i)
          const ref = opts.refs.get(normalizeLabel(key))
          if (ref) { end = i + 1 + (label ? label[0].length : 0); href = ref.href; title = ref.title }
        }
        if (end < 0) { parts.splice(b, 1); break }
        const el = node(open.image ? 'image' : 'link', open.from, end, open.to, i, { href, title, hrefAt })
        el.children = resolve(parts.splice(b + 1), opts)
        parts[b] = el
        // Links cannot contain links: deactivate any earlier link opener.
        if (!open.image) for (const p of parts) if ('bracket' in p && !p.image) p.active = false
        i = end
        continue
      }
      case '*': case '_': case '~': case '=': case '^': {
        let n = 1
        while (text[i + n] === ch) n++
        const usable = ch === '*' || ch === '_' || (ch === '~' && n <= 2) || (ch === '=' && n === 2) || (ch === '^' && n === 1)
        if (usable) parts.push({ delim: ch, from: i, to: i + n, length: n, ...flanking(text, i, i + n, ch) })
        i += n
        continue
      }
      case ' ': {
        const m = /^ {2,}(?=\n)/.exec(text.slice(i, i + 32))
        if (m) { parts.push(node('break', i, i + m[0].length, i + m[0].length, i + m[0].length)); i += m[0].length + 1; continue }
        break
      }
      default:
        if (/[A-Za-z0-9]/.test(ch) && !/[A-Za-z0-9]/.test(text[i - 1] ?? ' ')) {
          const rest = text.slice(i)
          let m = BARE_URL.exec(rest)
          if (m) {
            let url = m[0]
            // One thing after the other: `(see **http://x.org**)`.
            for (let before = ''; before !== url;) {
              before = url
              url = url.replace(/(?:[?!.,:*_~'";]|&[a-z0-9]+;)+$/i, '')
              while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1)
            }
            const end = i + url.length
            parts.push(node('url', i, end, i, end, { href: /^www\./i.test(url) ? 'http://' + url : url }))
            i = end
            continue
          }
          m = BARE_EMAIL.exec(rest)
          if (m) {
            parts.push(node('url', i, i + m[0].length, i, i + m[0].length, { href: 'mailto:' + m[0] }))
            i += m[0].length
            continue
          }
        }
    }
    i++
  }
  return resolve(parts, opts)
}

/** Things that are content rather than formatting, or that would turn into formatting without their marker. */
const isObject = (n: InlineNode) => n.type === 'footnote' || n.type === 'ref' || n.type === 'comment' || n.type === 'image' || n.type === 'escape' || n.type === 'entity' || n.type === 'math' || (n.type === 'htmltag' && (n.value === 'img' || n.value === 'br'))
const EVERYTHING: InlineOptions = { math: true, sub: true, sup: true, highlight: true, refs: new Map() }
/** Code that would turn into markup, such as `<div>`. */
const needsCode = (text: string, n: InlineNode) => n.type === 'code' && parseInline(text.slice(n.openEnd, n.closeStart), EVERYTHING).length > 0

/** Plain text of a run, with markers dropped. Used for the outline, anchors and word counts. `keepObjects` leaves what is no formatting as it is written: images, notes, formulas, line breaks, escapes. */
export function inlineText(text: string, nodes: InlineNode[], from = 0, to = text.length, keepObjects = false): string {
  let out = ''
  let pos = from
  for (const n of nodes) {
    out += text.slice(pos, n.from)
    pos = n.to
    if (keepObjects && (isObject(n) || needsCode(text, n))) { out += text.slice(n.from, n.to); continue }
    switch (n.type) {
      case 'emoji': case 'entity': out += n.value; break
      case 'comment': case 'htmltag': case 'footnote': case 'ref': case 'break': break
      default: out += inlineText(text, n.children, n.openEnd, n.closeStart, keepObjects)
    }
  }
  return out + text.slice(pos, to)
}

/** Deepest-first path of nodes whose range touches `[from, to]`. */
export function nodesAt(nodes: InlineNode[], from: number, to = from): InlineNode[] {
  for (const n of nodes) {
    if (n.from <= from && n.to >= to) return [...nodesAt(n.children, from, to), n]
  }
  return []
}

/** Their content is no Markdown, so nothing can be put around a part of it. */
const SOLID = new Set<InlineType>(['code', 'math', 'ref', 'image', 'autolink', 'url', 'footnote', 'emoji', 'escape', 'entity', 'comment', 'break', 'htmltag'])
/** Widens a range so that putting something around it cuts no markup in two. */
export function wholeRange(nodes: InlineNode[], from: number, to: number): { from: number; to: number } {
  for (const x of nodes) {
    if (x.to <= from || x.from >= to || (from <= x.from && x.to <= to)) continue
    if (!SOLID.has(x.type) && x.openEnd <= from && to <= x.closeStart) return wholeRange(x.children, from, to)
    // Neighbours that were clear of the range may be cut now.
    return wholeRange(nodes, Math.min(from, x.from), Math.max(to, x.to))
  }
  return { from, to }
}

const EDGE = /[\s\p{P}\p{S}]/u
/**
 * The same for a tag. Beside a letter other programs do not take `**` for bold when a tag follows it (`字**<u>`), so
 * a tag around all of the bold text, or up to an edge that would be such a place, goes outside of it.
 */
export function rangeForTag(nodes: InlineNode[], text: string, a: number, b: number): { from: number; to: number } {
  const { from, to } = wholeRange(nodes, a, b)
  const x = nodesAt(nodes, from, to).find((y) => !SOLID.has(y.type) && y.openEnd <= from && to <= y.closeStart)
  if (!x || x.type === 'html' || x.type === 'link') return { from, to }
  const [starts, ends] = [from === x.openEnd, to === x.closeStart]
  const letter = (c: string | undefined) => !!c && !EDGE.test(c)
  return starts && ends || x.type === 'sub' || x.type === 'sup' || starts && letter(text[x.from - 1]) || ends && letter(text[x.to]) ? rangeForTag(nodes, text, x.from, x.to) : { from, to }
}

export const holdsMarkup = (x: InlineNode): boolean => !SOLID.has(x.type)

export function parseAttrs(raw = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of raw.matchAll(/([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    out[m[1].toLowerCase()] ??= decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}
