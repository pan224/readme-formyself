/** Markdown text -> ProseMirror document. */
import MarkdownIt, { type StateBlock, type Token } from 'markdown-it'
import type { Node as PMNode } from 'prosemirror-model'
import { ALERTS, n, schema, textNodes } from './schema'
import { normalizeLabel, type LinkRef } from './inline'
import { emptyOrigin, type Origin } from './origin'
import { alignTag, readsAsHtml } from './tags'
import { TAG_REST } from '../../shared/sources'

const lineText = (s: StateBlock, line: number) => s.src.slice(s.bMarks[line] + s.tShift[line], s.eMarks[line])
const isIndented = (s: StateBlock, line: number) => s.sCount[line] - s.blkIndent >= 4

function mathBlock(s: StateBlock, start: number, end: number, silent: boolean): boolean {
  const first = lineText(s, start)
  if (isIndented(s, start) || !first.startsWith('$$')) return false
  const single = /^\$\$(.+?)\$\$\s*$/.exec(first)
  let content: string
  let next = start + 1
  if (single) content = single[1].trim()
  else {
    if (first.slice(2).includes('$$')) return false
    let last = ''
    let closed = false
    for (; next < end; next++) {
      const line = lineText(s, next)
      if (s.sCount[next] < s.blkIndent && line) break
      const m = /^(.*?)\$\$\s*$/.exec(line)
      if (m) { last = m[1]; closed = true; break }
    }
    if (!closed) return false
    const body = s.getLines(start + 1, next, s.blkIndent, false)
    content = [first.slice(2).trim() && first.slice(2), body, last.trim() && last].filter(Boolean).join('\n')
    next++
  }
  if (silent) return true
  const t = s.push('math_block', 'div', 0)
  t.content = content
  t.map = [start, next]
  s.line = next
  return true
}

/** Same technique as markdown-it-footnote: re-tokenize the body with a 4-space block indent. */
function footnoteDef(s: StateBlock, start: number, end: number, silent: boolean): boolean {
  const m = /^\[\^([^\]\s]+)\]:/.exec(lineText(s, start))
  if (isIndented(s, start) || !m || s.level >= DEEPEST) return false
  if (silent) return true
  const open = s.push('footnote_open', 'div', 1)
  open.info = m[1]
  const saved = [s.bMarks[start], s.tShift[start], s.sCount[start], s.parentType] as const
  const after = s.bMarks[start] + s.tShift[start] + m[0].length
  let pos = after
  while (pos < s.eMarks[start] && /[ \t]/.test(s.src[pos])) pos++
  s.bMarks[start] = after
  s.tShift[start] = pos - after
  s.blkIndent += 4
  s.sCount[start] = s.blkIndent
  s.parentType = 'blockquote'
  s.md.block.tokenize(s, start, end)
  s.blkIndent -= 4
  ;[s.bMarks[start], s.tShift[start], s.sCount[start], s.parentType] = saved
  s.push('footnote_close', 'div', -1)
  open.map = [start, s.line]
  return true
}

type Rule = (s: StateBlock, start: number, end: number, silent: boolean) => boolean

/**
 * The library drops cells beyond the last column, and with them words that would be gone from the file once somebody
 * changes the table. They go into the last cell, where one sees that a sign before a `|` is missing.
 */
const withAllCells = (table: Rule): Rule => (s, start, end, silent) => {
  const first = s.tokens.length
  if (!table(s, start, end, silent)) return false
  let wide = 0
  let cells = 0
  let line = 0
  for (const [i, t] of s.tokens.slice(first).entries()) {
    if (t.type === 'th_open') wide++
    else if (t.type === 'tr_open') { cells = 0; line = t.map?.[0] ?? start }
    else if (t.type === 'td_open' && ++cells === wide) {
      const all = lineText(s, line).trim().split(/(?<!\\)\|/)
      if (!all[0]) all.shift()
      if (all.length > wide && !all.at(-1)) all.pop()
      const more = all.slice(wide)
      const text = s.tokens[first + i + 1]
      if (more.some((x) => x.trim())) text.content = [text.content, ...more.map((x) => x.replace(/\\\|/g, '|').trim())].join(' | ')
    }
  }
  return true
}
const DEEPEST = 90
const md = new MarkdownIt({ html: true })
md.core.ruler.enableOnly(['normalize', 'block'])
// Addresses stay as they are written; `html.ts` and `paths.ts` look after what is dangerous or has to be encoded.
md.normalizeLink = (url) => url
md.validateLink = () => true
md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'blockquote', 'list'] })
// Before link definitions, which would take `[^1]: text` for one of theirs.
md.block.ruler.before('reference', 'footnote_def', footnoteDef, { alt: ['paragraph'] })
// Beyond a depth the library gives up and drops the rest of the document. There a bullet is text instead: `- - - - … cut here`.
for (const { name, fn, alt } of (md.block.ruler as unknown as { __rules__: { name: string; fn: Rule; alt: string[] }[] }).__rules__) {
  if (name === 'table') md.block.ruler.at(name, withAllCells(fn), { alt })
  if (name === 'list' || name === 'blockquote') md.block.ruler.at(name, (s, start, end, silent) => s.level < DEEPEST && fn(s, start, end, silent), { alt })
}
md.core.ruler.push('definitions', (s) => {
  // The library knows only in which lines a definition stands. What a quote or list puts before them is no part of it.
  let lines: string[] | undefined
  for (const t of s.tokens) {
    if (t.type !== 'reference_definition') continue
    const [first, ...rest] = (lines ??= s.src.split('\n')).slice(...t.map!)
    t.content = [DEFINITION.exec(first)?.[0] ?? first.trimStart(), ...rest.map((l) => l.replace(/^[ \t>]+/, ''))].join('\n').trimEnd()
  }
})
/** From the bracket that opens the label, not that of a note the definition stands in. The label may go on in the next line. */
const DEFINITION = /\[(?!\^)(?:[^[\]\\]|\\.)*(?:\]:.*|\\?)$/

/** What the text of a definition defines. More than one if the user has written another line into it. */
export function linkDefs(text: string): [label: string, ref: LinkRef][] {
  const env: { references?: Record<string, LinkRef> } = {}
  md.parse(text, env)
  return Object.entries(env.references ?? {}).map(([label, { href, title }]) => [normalizeLabel(label), { href, title }])
}

const TASK = /^\[([ xX])\](?:[ \t]+|$)/
let alertsOn = true
/** Follows the "Alerts" preference; when off, `[!NOTE]` is ordinary quoted text. */
export const setAlertsEnabled = (on: boolean): void => { alertsOn = on }
/** The alert kind named by the first line of a quote, with the length of that line. */
export function alertMarker(text: string): { kind: string; length: number } | null {
  const m = alertsOn && ALERT.exec(text)
  return m ? { kind: m[1].toLowerCase(), length: m[0].length } : null
}
const ALERT = new RegExp(`^\\[!(${ALERTS.join('|')})\\][ \\t]*(?:\\n|$)`, 'i')
const IMG_ONLY = new RegExp(`^\\s*<img\\b${TAG_REST}>\\s*$`, 'i')

const paragraph = (text: string) => n.paragraph.create(null, textNodes(text))
const cleanParagraph = (s: string) => s.replace(/\n[ \t]+/g, '\n')

function paragraphLike(text: string): PMNode {
  return /^\[toc\]$/i.test(text) ? n.toc.create() : paragraph(cleanParagraph(text))
}

class Builder {
  pos = 0
  /** Where the element ends that is being read. An end tag further on belongs to none in it. */
  private limit: number
  constructor(readonly tokens: Token[]) { this.limit = tokens.length }

  /** Consumes tokens up to `close`, calling `onBlock` with each node built. */
  blocks(close: string | null, onBlock?: (node: PMNode, t: Token) => void): PMNode[] {
    const out: PMNode[] = []
    while (this.pos < this.tokens.length && this.tokens[this.pos].type !== close) {
      const t = this.tokens[this.pos]
      const node = this.block()
      if (node) { out.push(node); onBlock?.(node, t) }
    }
    this.pos++
    return out
  }

  private children(close: string): PMNode[] {
    const c = this.blocks(close)
    return c.length ? c : [paragraph('')]
  }

  private block(): PMNode | null {
    const t = this.tokens[this.pos++]
    switch (t.type) {
      case 'paragraph_open': {
        const text = this.tokens[this.pos].content
        this.pos += 2
        return paragraphLike(text)
      }
      case 'heading_open': {
        const text = this.tokens[this.pos].content
        this.pos += 2
        return n.heading.create({ level: Number(t.tag[1]) }, textNodes(text.replace(/\s*\n\s*/g, ' ')))
      }
      case 'blockquote_open': {
        const kids = this.children('blockquote_close')
        const m = kids[0].type === n.paragraph && alertMarker(kids[0].textContent)
        if (!m) return n.blockquote.create(null, kids)
        const rest = kids[0].textContent.slice(m.length)
        if (rest) kids[0] = paragraph(rest)
        else if (kids.length > 1) kids.shift()
        else kids[0] = paragraph('')
        return n.blockquote.create({ alert: m.kind }, kids)
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const ordered = t.type[0] === 'o'
        const items: PMNode[] = []
        let tight = true
        while (this.tokens[this.pos].type === 'list_item_open') {
          this.pos++
          const p = this.tokens[this.pos]
          for (let i = this.pos; this.tokens[i].type !== 'list_item_close' || this.tokens[i].level !== t.level + 1; i++) {
            const c = this.tokens[i]
            if (c.type === 'paragraph_open' && c.level === t.level + 2 && !c.hidden) tight = false
          }
          let checked: boolean | null = null
          if (p.type === 'paragraph_open') {
            const inline = this.tokens[this.pos + 1]
            const m = TASK.exec(inline.content)
            if (m) { checked = m[1] !== ' '; inline.content = inline.content.slice(m[0].length) }
          }
          const kids = this.children('list_item_close')
          // "- [ ] # Title": the checkbox hides the heading from the block parser.
          const h = checked !== null && kids[0].type === n.paragraph && /^(#{1,6})(?:[ \t]+(.*))?(?:\n([^]*))?$/.exec(kids[0].textContent)
          if (h) kids.splice(0, 1, n.heading.create({ level: h[1].length }, textNodes((h[2] ?? '').trim())), ...(h[3] ? [paragraph(h[3])] : []))
          // The box stands beside what is aligned or quoted below it.
          if (checked !== null && (kids[1]?.type === n.aligned || kids[1]?.type === n.blockquote) && !kids[0].content.size) kids.shift()
          items.push(n.list_item.create({ checked }, kids))
        }
        this.pos++
        return ordered
          ? n.ordered_list.create({ tight, start: Number(t.attrGet('start') ?? '1'), marker: t.markup }, items)
          : n.bullet_list.create({ tight, marker: t.markup }, items)
      }
      case 'fence':
        return n.fence.create({ lang: t.info.trim(), marker: t.markup }, textNodes(t.content.replace(/\n$/, '')))
      case 'code_block':
        return n.fence.create(null, textNodes(t.content.replace(/\n$/, '')))
      case 'math_block':
        return n.math_block.create(null, textNodes(t.content))
      case 'html_block': {
        const html = t.content.replace(/\n+$/, '')
        const aligned = this.aligned(t, html.trim())
        if (aligned) return aligned
        return IMG_ONLY.test(html) ? paragraph(html.trim()) : n.html_block.create(null, textNodes(html))
      }
      case 'reference_definition':
        return n.link_def.create(null, textNodes(t.content))
      case 'footnote_open':
        return n.footnote_def.create({ label: t.info }, this.children('footnote_close'))
      case 'hr':
        return n.hr.create()
      case 'table_open':
        return this.table()
      default:
        return null
    }
  }

  /** `<div align="center">text</div>`, or such a tag alone with Markdown and then `</div>` below it. */
  private aligned(t: Token, html: string): PMNode | null {
    const a = alignTag(html)
    if (!a) return null
    const attrs = { align: a.align, open: a.open }
    if (a.rest.trim()) {
      const text = new RegExp(`^([^]*)</${a.tag}\\s*>$`, 'i').exec(a.rest)?.[1].trim()
      return text !== undefined && readsAsHtml(text) ? n.aligned.create(attrs, paragraph(text)) : null
    }
    // Browsers end a <p> where the first paragraph in it begins.
    const end = a.tag === 'p' ? -1 : this.closing(a.tag, t.level)
    if (end < 0) return null
    const kids: PMNode[] = []
    const { limit } = this
    this.limit = end
    while (this.pos < end) { const node = this.block(); if (node) kids.push(node) }
    this.limit = limit
    this.pos = end + 1
    t.map = [t.map![0], this.tokens[end].map![1]]
    return n.aligned.create(attrs, kids.length ? kids : paragraph(''))
  }

  /** Index of the HTML block that is the end tag belonging to one that was opened just before, or -1. */
  private closing(tag: string, level: number): number {
    const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    let depth = 1
    for (let i = this.pos; i < this.limit && this.tokens[i].level >= level; i++) {
      const x = this.tokens[i]
      if (x.type !== 'html_block' || x.level !== level) continue
      for (const m of x.content.matchAll(tags)) depth += m[1] ? -1 : 1
      if (depth < 1) return depth === 0 && new RegExp(`^</${tag}\\s*>$`, 'i').test(x.content.trim()) ? i : -1
    }
    return -1
  }

  private table(): PMNode {
    const rows: PMNode[] = []
    let cells: PMNode[] = []
    for (; this.tokens[this.pos].type !== 'table_close'; this.pos++) {
      const t = this.tokens[this.pos]
      if (t.type === 'tr_open') cells = []
      else if (t.type === 'tr_close') rows.push(n.table_row.create(null, cells))
      else if (t.type === 'th_open' || t.type === 'td_open') {
        const align = /text-align:(\w+)/.exec(String(t.attrGet('style') ?? ''))?.[1] ?? null
        const text = this.tokens[this.pos + 1].content
        cells.push((t.type === 'th_open' ? n.table_header : n.table_cell)
          .create({ align }, n.cell_text.create(null, textNodes(text))))
      }
    }
    this.pos++
    return n.table.create(null, rows)
  }
}

/** Lines of a text in which formatting has no place, as they are code, HTML, a rule or a definition, and those that are rows of a table. */
export function lineKinds(text: string): Map<number, 'none' | 'row'> {
  const out = new Map<number, 'none' | 'row'>()
  const mark = (from: number, to: number, kind: 'none' | 'row') => { for (let i = from; i < to; i++) out.set(i, kind) }
  const fm = FRONT_MATTER.exec(text)
  const base = fm ? fm[0].split('\n').length - 1 : 0
  if (fm) mark(0, base + 1, 'none')
  const tokens = md.parse(text.slice(fm?.[0].length ?? 0), {})
  for (const [i, t] of tokens.entries()) {
    if (!t.map) continue
    const [a, b] = [t.map[0] + base, t.map[1] + base]
    if (t.type === 'table_open') { mark(a, b, 'row'); out.set(a + 1, 'none') }
    else if (/^(?:fence|code_block|math_block|html_block|hr|reference_definition)$/.test(t.type)) mark(a, b, 'none')
    // A table of contents, and what makes an alert of a quote.
    else if (t.type === 'inline' && (tokens[i - 1].type === 'paragraph_open' && /^\[toc\]$/i.test(t.content.trim()) || tokens[i - 2]?.type === 'blockquote_open' && alertMarker(t.content))) mark(a, a + 1, 'none')
    else if (t.type === 'heading_open' && t.markup !== '#'.repeat(t.markup.length)) out.set(b - 1, 'none')
  }
  return out
}

const FRONT_MATTER = /^---[ \t]*\n(?:([\s\S]*?)\n)??(?:---|\.\.\.)[ \t]*(?=\n|$)/

export function parseMarkdown(input: string): { doc: PMNode; origin: Origin } {
  const text = input.replace(/\r\n?/g, '\n')
  const blocks: PMNode[] = []
  const origin = emptyOrigin()
  let consumed = 0

  const add = (node: PMNode, start: number, end: number) => {
    let gap = text.slice(consumed, start)
    if (blocks.length) {
      // Every blank line beyond the separator pair becomes an empty paragraph, as typed in the editor.
      const lines = gap.split('\n').slice(0, -1).map((l) => l + '\n')
      while (lines.length >= 4) {
        const sep = lines.shift()! + lines.shift()!
        const empty = paragraph('')
        blocks.push(empty)
        origin.blocks.push({ node: empty, src: '', sep })
      }
      gap = lines.join('') + gap.slice(gap.lastIndexOf('\n') + 1)
    }
    blocks.push(node)
    origin.blocks.push({ node, src: text.slice(start, end), sep: gap })
    consumed = end
  }

  const fm = FRONT_MATTER.exec(text)
  let base = 0
  if (fm) {
    add(n.front_matter.create(null, textNodes(fm[1] ?? '')), 0, fm[0].length)
    base = fm[0].length
  }

  const body = text.slice(base)
  const lineStart = [0]
  for (let i = body.indexOf('\n'); i >= 0; i = body.indexOf('\n', i + 1)) lineStart.push(i + 1)
  lineStart.push(body.length + 1)

  new Builder(md.parse(body, {})).blocks(null, (node, t) => {
    const [a, b] = t.map!
    let end = Math.min(lineStart[b] - 1, body.length)
    const start = lineStart[a]
    // Container maps can include trailing blank lines; those belong to the gap.
    end = start + body.slice(start, end).replace(/(?:\n[ \t]*)+$/, '').length
    add(node, base + start, base + end)
  })

  if (!blocks.length || (blocks.length === 1 && fm)) {
    const empty = paragraph('')
    blocks.push(empty)
    origin.blocks.push({ node: empty, src: '', sep: fm ? text.slice(consumed) || '\n' : '' })
    consumed = text.length
  }
  // A new file should end with a newline once something is typed.
  origin.tail = text ? text.slice(consumed) : '\n'
  origin.text = text
  return { doc: schema.node('doc', null, blocks), origin }
}
