/** Reading and changing single HTML tags in the text, leaving what is not meant exactly as the author wrote it. */
import { parseInline, STYLE_TAGS, type InlineNode, type InlineOptions } from './inline'
import { decodeEntities } from './entities'
import { TAG_REST } from '../../shared/sources'

export type Align = 'left' | 'center' | 'right'
const ALIGNS = new Set(['left', 'center', 'right'])

const ATTR = /\s+([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** The attributes of a start tag as they are written, with entities in them. */
export function rawAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.replace(/^<[\w-]+/, '').matchAll(ATTR)) out[m[1].toLowerCase()] ??= m[2] ?? m[3] ?? m[4] ?? ''
  return out
}

/** One tag as a pattern, with whatever its attributes say: there may be a `>` in quotes. */
const LONE_TAG = new RegExp(`^[ \\t]*(?:<[a-z][\\w-]*(?:\\s${TAG_REST})?/?>|</[a-z][\\w-]*\\s*>)[ \\t]*(?=\\n|$)`, 'i')
/** The first line of a text if it is a tag and nothing else. In Markdown it begins an HTML block then, which goes on to the next blank line. */
export const loneTag = (text: string): string | null => LONE_TAG.exec(text)?.[0] ?? null

/** A start tag with some attributes changed: text sets one, null takes it out. */
export function withAttrs(tag: string, changes: Record<string, string | null>): string {
  const [, name, rest, end] = /^(<[\w-]+)([^]*?)(\s*\/?>)$/.exec(tag)!
  const left = { ...changes }
  const put = (k: string, v: string) => ` ${k}="${v.replace(/"/g, '&quot;')}"`
  const kept = rest.replace(ATTR, (all, key: string) => {
    const k = key.toLowerCase()
    if (!(k in changes)) return all
    const v = left[k] ?? null
    left[k] = null
    return v === null ? '' : put(k, v)
  })
  return name + kept + Object.entries(left).map(([k, v]) => (v === null ? '' : put(k, v))).join('') + end
}

/** Semicolons in quotes and brackets, as in the address of a picture, end no rule. */
const rulesOf = (style: string): [string, string][] => (style.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;])+/g) ?? []).flatMap((r) => {
  const at = r.indexOf(':')
  return at > 0 ? [[r.slice(0, at).trim().toLowerCase(), r.slice(at + 1).trim()]] : []
})

/** A start tag with some properties of its `style` changed, in the same way. */
export function withStyle(tag: string, changes: Record<string, string | null>): string {
  const rules = rulesOf(rawAttrs(tag).style?.replace(/&quot;/g, '\'') ?? '')
  const old = rules.length
  const next = rules.filter(([k]) => !(k in changes))
  const added = Object.entries(changes).filter((x): x is [string, string] => x[1] !== null)
  if (next.length === old && !added.length) return tag
  const all = [...next, ...added]
  return withAttrs(tag, { style: all.length ? all.map(([k, v]) => `${k}:${v}`).join('; ') + (all.length > 1 ? ';' : '') : null })
}

/** What a tag says about one property of its text, or null. `<font>` has attributes for it. */
export function styleOf(tag: string, prop: 'color' | 'font-size'): string | null {
  const a = rawAttrs(tag)
  const own = rulesOf(a.style ?? '').findLast(([k]) => k === prop)?.[1]
  return own ?? (/^<font\b/i.test(tag) ? a[prop === 'color' ? 'color' : 'size'] ?? null : null)
}
export const withoutStyle = (tag: string, prop: 'color' | 'font-size'): string => {
  const plain = withStyle(tag, { [prop]: null })
  return /^<font\b/i.test(tag) ? withAttrs(plain, { [prop === 'color' ? 'color' : 'size']: null }) : plain
}

// Aligned blocks --------------------------------------------------------------------------------

/** A tag that does nothing but align what is in it, at the start of some HTML. */
export function alignTag(html: string): { open: string; tag: string; align: Align; rest: string } | null {
  const m = /^<(center|div|p)\b([^>]*)>/i.exec(html)
  if (!m) return null
  const tag = m[1].toLowerCase()
  const attrs = Object.entries(rawAttrs(m[0]))
  let align: string | undefined
  if (tag === 'center') { if (!m[2].trim()) align = 'center' } else if (attrs.length === 1) {
    const [k, v] = attrs[0]
    align = k === 'align' ? v.trim().toLowerCase() : k === 'style' ? /^\s*text-align\s*:\s*(\w+)\s*;?\s*$/i.exec(v)?.[1].toLowerCase() : undefined
  }
  return align && ALIGNS.has(align) ? { open: m[0], tag, align: align as Align, rest: html.slice(m[0].length) } : null
}

const EVERYTHING: InlineOptions = { math: true, sub: true, sup: true, highlight: true, refs: new Map() }
const htmlOnly = (nodes: InlineNode[]): boolean => nodes.every((x) =>
  x.type === 'entity' || x.type === 'comment' || (x.type === 'html' && STYLE_TAGS.has(x.value!) && htmlOnly(x.children)) || (x.type === 'htmltag' && !x.closing && (x.value === 'img' || x.value === 'br')))
/** Characters that a browser would take for the start of a tag or an entity, though they are none in Markdown. */
const LIKE_HTML = /<[a-z/!?]|&(?:#|(?:amp|lt|gt|quot|nbsp|copy|reg|deg|times|divide|not|sect|para|yen|cent|pound|curren|middot|shy|macr|uml|acute|cedil|micro|plusmn|laquo|raquo|iexcl|iquest|brvbar|ord[fm]|frac\d|sup\d)(?![a-z\d]))/i
/** What is left of a text without its tags, entities and comments. */
function words(text: string, nodes: InlineNode[], from = 0, to = text.length): string {
  let out = ''
  for (const x of nodes) { out += text.slice(from, x.from) + (x.type === 'html' ? words(text, x.children, x.openEnd, x.closeStart) : ''); from = x.to }
  return out + text.slice(from, to)
}
/** Whether text means the same inside an HTML block, where Markdown is not read, as in a paragraph. */
export function readsAsHtml(text: string): boolean {
  if (/\n/.test(text)) return false
  const nodes = parseInline(text, EVERYTHING)
  if (!htmlOnly(nodes)) return false
  const rest = words(text, nodes)
  // A bracket could be a link to a definition further down.
  return !rest.includes(']') && !LIKE_HTML.test(rest)
}

// Images ----------------------------------------------------------------------------------------

/** Whether a tag says how large its image is. */
export const isSized = (tag: string): boolean => { const a = rawAttrs(tag); return !!(a.width || a.height) || rulesOf(a.style ?? '').some(([k]) => SIZE.includes(k)) }

export interface Img { href: string; alt: string; title: string; raw: string; html: boolean }
export function imageOf(text: string, x: InlineNode): Img | null {
  const raw = text.slice(x.from, x.to)
  if (x.type === 'image') return { html: false, raw, href: x.href!, alt: text.slice(x.openEnd, x.closeStart), title: x.title! }
  if (x.type !== 'htmltag' || x.value !== 'img') return null
  const a = rawAttrs(raw)
  return { html: true, raw, href: a.src ?? '', alt: a.alt ?? '', title: a.title ?? '' }
}
const quoted = (s: string) => s.replace(/"/g, '&quot;').replace(/</g, '&lt;')
export const titled = (title: string): string => (title ? ` "${title.replace(/(?<!\\)"/g, '\\"')}"` : '')

export const asHtml = (x: Img): string => (x.html ? x.raw
  : `<img src="${x.href.replace(/"/g, '%22')}" alt="${quoted(x.alt.replace(/\\([[\]\\])/g, '$1'))}"${x.title ? ` title="${quoted(x.title)}"` : ''} />`)
/** A backslash is one in HTML; in Markdown it needs a second one before a sign, as in `images\\_logo.png`. */
const slashes = (s: string) => s.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
export function asMarkdown(x: Img): string {
  if (!x.html) return x.raw
  const href = slashes(x.href)
  const title = slashes(decodeEntities(x.title)).replace(/"/g, '\\"')
  return `![${slashes(decodeEntities(x.alt)).replace(/[[\]]/g, '\\$&')}](${/[\s()]/.test(href) ? `<${href}>` : href}${title && ` "${title}"`})`
}
/** An image with other words for it, given as Markdown. All else it says stays. */
export function withAlt(x: Img, words: string): string {
  if (x.html) return withAttrs(x.raw, { alt: words.replace(/&(?=#?\w+;)/g, '&amp;').replace(/</g, '&lt;') })
  const rest = x.raw.slice(2 + x.alt.length)
  // One by reference is called by its words, unless it says more.
  const to = /^\](?:\[\])?$/.test(rest) ? `][${x.alt}]` : rest
  // Backslashes at the end would take the bracket with them, so each is written twice.
  return `![${words.replace(/(?<!\\)((?:\\\\)*)(?=[[\]])/g, '$1\\').replace(/\\+$/, '$&$&')}${to}`
}
/** The words for an image as they are given to `withAlt`. */
export const altOf = (x: Img): string => (x.html ? decodeEntities(x.alt) : x.alt.replace(/\\([[\]])/g, '$1').replace(/(\\+)\1$/, '$1'))
/** An image Markdown can write as well: nothing is said about it but its address and texts. */
export const isPlain = (x: Img): boolean => !x.html || Object.keys(rawAttrs(x.raw)).every((k) => k === 'src' || k === 'alt' || k === 'title')

const SIZE = ['zoom', 'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height']
/** An image with another width, such as `50%`, or its own size again with null. All else it says stays. */
export function sized(x: Img, width: string | null): string {
  const bare = withAttrs(withStyle(asHtml(x), Object.fromEntries(SIZE.map((k) => [k, null]))), { width: null, height: null })
  return width === null ? bare : withAttrs(bare, { width })
}
