/** Reading and changing single HTML tags in the text, leaving what is not meant exactly as the author wrote it. */
import { parseInline, STYLE_TAGS, type InlineNode, type InlineOptions } from './inline'
import { decodeEntities } from './entities'

export type Align = 'left' | 'center' | 'right'
const ALIGNS = new Set(['left', 'center', 'right'])

const ATTR = /\s+([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** The attributes of a start tag as they are written, with entities in them. */
export function rawAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.replace(/^<[\w-]+/, '').matchAll(ATTR)) out[m[1].toLowerCase()] ??= m[2] ?? m[3] ?? m[4] ?? ''
  return out
}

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

const rulesOf = (style: string): [string, string][] => style.split(';').flatMap((r) => {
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
/** Whether text means the same inside an HTML block, where Markdown is not read, as in a paragraph. */
export function readsAsHtml(text: string): boolean {
  if (/\n/.test(text)) return false
  const nodes = parseInline(text, EVERYTHING)
  // A bracket could be a link to a definition further down.
  const words = nodes.reduceRight((s, x) => (x.type === 'htmltag' ? s.slice(0, x.from) + s.slice(x.to) : s), text)
  return htmlOnly(nodes) && !words.includes(']')
}

// Images ----------------------------------------------------------------------------------------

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
export const asMarkdown = (x: Img): string => (!x.html ? x.raw
  : `![${decodeEntities(x.alt).replace(/[[\]]/g, '\\$&')}](${/[\s()]/.test(x.href) ? `<${x.href}>` : x.href}${titled(decodeEntities(x.title))})`)
/** An image Markdown can write as well: nothing is said about it but its address and texts. */
export const isPlain = (x: Img): boolean => !x.html || Object.keys(rawAttrs(x.raw)).every((k) => k === 'src' || k === 'alt' || k === 'title')

/** An image with another width, such as `50%`, or its own size again with null. All else it says stays. */
export function sized(x: Img, width: string | null): string {
  const bare = withAttrs(withStyle(asHtml(x), { zoom: null, width: null, height: null }), { width: null, height: null })
  return width === null ? bare : withAttrs(bare, { width })
}
