/** ProseMirror document -> Markdown text. Blocks untouched since loading are written back verbatim. */
import type { Node as PMNode } from 'prosemirror-model'
import { n, schema } from './schema'
import { emptyOrigin, type Origin } from './origin'
import { parseMarkdown } from './parse'
import { remarkOf } from './remarks'
import { offsetInBlock } from './source-map'
import { alignTag, loneTag, readsAsHtml } from './tags'

export interface SerializeOptions {
  headingStyle: 'atx' | 'setext'
  bulletMarker: string
  orderedDelimiter: string
}

export const defaultSerializeOptions: SerializeOptions = { headingStyle: 'atx', bulletMarker: '-', orderedDelimiter: '.' }

/** Display width with East Asian wide characters counted as two columns. */
export function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (c >= 0x300 && c <= 0x36f || c === 0x200d || c >= 0xfe00 && c <= 0xfe0f) continue
    w += c >= 0x1100 && (c <= 0x115f || c >= 0x2e80 && c <= 0xa4cf || c >= 0xac00 && c <= 0xd7a3 || c >= 0xf900 && c <= 0xfaff ||
      c >= 0xfe30 && c <= 0xfe6f || c >= 0xff00 && c <= 0xff60 || c >= 0xffe0 && c <= 0xffe6 || c >= 0x1f300 && c <= 0x1faff || c >= 0x20000 && c <= 0x3fffd) ? 2 : 1
  }
  return w
}

const indent = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, '\n' + by)

/** Escapes line starts that would turn paragraph text into another block when read back. */
function guardParagraph(text: string): string {
  let within = false
  return text.replace(/^(?:[ \t]*\n)+/, '').split('\n').map((line, i, all) => {
    const s = line.replace(/^[ \t]+/, '')
    // In a comment a `\` would be one of its words. Indented this far, nothing begins in the middle of a paragraph.
    const inside = within
    const [open, close] = [s.lastIndexOf('<!--'), s.lastIndexOf('-->')]
    within = open > close ? all.slice(i + 1).some((x) => x.includes('-->')) : close < 0 && within
    if (inside) return /^(?:[\p{L}\p{N}_](?!\d*[.)](?:\s|$)))/u.test(s) ? s : '    ' + s
    // An image alone on the first line would make HTML of what is below it.
    if (!i && all.length > 1 && all[1].trim() && /^<img\b/i.test(s) && loneTag(s)) return s.trimEnd() + '\\'
    // An opening fence or "$$" would take in everything after it, to the end of the file if need be.
    if (/^`{3,}[^`]*$/.test(s) || (/^\$\$/.test(s) && !/^\$\$.*\S.*\$\$\s*$/.test(s))) return '\\' + s
    if (/^(?:#{1,6}(?:\s|$)|>|[-+*](?:\s|$)|~~~)/.test(s) || /^(?:([-*_])[ \t]*)(?:\1[ \t]*){2,}$/.test(s) || (i > 0 && /^(?:=+|-+)\s*$/.test(s))) return '\\' + s
    // Indented this far, a tag cannot start an HTML block in the middle of a paragraph.
    if (i > 0 && all[i - 1].trim() && /^<(?:[!?\/]|[a-z][a-z0-9]*(?:[\s>]|\/>|$))/i.test(s)) return '    ' + s
    const ordered = /^(\d{1,9})([.)](?:\s|$).*)$/.exec(s)
    return ordered ? `${ordered[1]}\\${ordered[2]}` : s
  }).join('\n')
}

/** What an HTML block that does not end at a blank line still lacks, such as `-->`. */
function htmlCloser(text: string): string {
  const raw = /^[ \t]*<(script|style|pre|textarea)\b/i.exec(text)
  if (raw) return /<\/(?:script|style|pre|textarea)>/i.test(text) ? '' : `</${raw[1]}>`
  const open = /^[ \t]*(<!--|<\?|<!\[CDATA\[|<![a-z])/i.exec(text)?.[1]
  const close = !open ? '' : open === '<!--' ? '-->' : open === '<?' ? '?>' : open[2] === '[' ? ']]>' : '>'
  return text.includes(close) ? '' : close
}

/**
 * The text of a paragraph. One that begins with `<!--` or `<pre>` would make HTML of everything below it, so that is
 * escaped, unless a block further on ends it: then it is meant.
 */
function paragraphText(text: string, later: (test: (x: PMNode) => boolean) => boolean): string {
  // At a blank line the paragraph would end, and the rest of the comment be text for everybody to read.
  text = text.replace(/<!--[^]*?-->/g, (x) => x.replace(/\n(?:[ \t]*\n)+/g, '\n'))
  // At the beginning it makes HTML of its line, signs and all. A note goes where `insertRemark` puts one that is about all of the paragraph.
  const [lead, notes] = /^\s*((?:<!--(?:(?!-->)[^])*-->[ \t]*)+)(?=\S)/.exec(text) ?? []
  if (lead) {
    const rest = text.slice(lead.length)
    if (remarkOf(notes) === null) return `${notes.trimEnd()}\n${paragraphText(rest, later)}`
    text = rest.replace(/\s*$/, (end) => (/\\$/.test(rest) ? ' ' : '') + notes.trimEnd() + end)
  }
  const closer = htmlCloser(text)
  const escaped = closer && !(closer.length > 1 && later((x) => x.textContent.includes(closer)))
  return guardParagraph(escaped ? text.replace('<', '\\<') : text)
}

const OPEN_MATH = /^[ \t]*\$\$(?!.*\S.*\$\$\s*$)/m
const INDENTED = /^(?: {4}| {0,3}\t)/

function mentionsMath(node: PMNode): boolean {
  return node.type === n.math_block || !!node.attrs.lang?.includes('$$') || (node.isTextblock ? node.textContent.includes('$$') : node.children.some(mentionsMath))
}

/**
 * Whether text that was right where it stood would be read differently at its new place.
 * `moved` is false while the block above is the one that was there when the text was read.
 */
function needsRewrite(node: PMNode, src: string, moved: boolean, above: { node: PMNode; src: string } | null, below: (test: (x: PMNode) => boolean) => boolean, ser: Serializer): boolean {
  // Left open at the end of the file, these would take in whatever has been added after them.
  if (below(() => true)) {
    const { type } = node
    if (type === n.fence && !INDENTED.test(src) && !new RegExp(`\\n {0,3}${node.attrs.marker[0]}{${node.attrs.marker.length},}[ \\t]*$`).test(src)) return true
    if (type === n.math_block && !/\S[\s\S]*\$\$[ \t]*$/.test(src)) return true
    if (type === n.html_block && htmlCloser(node.textContent)) return true
    // In a list or table only a line that is not indented can have come from outside it.
    if ((type === n.paragraph || type === n.heading ? OPEN_MATH : /^\$\$/m).test(src) && type !== n.fence && type !== n.math_block && type !== n.html_block && below(mentionsMath)) return true
  }
  if (!moved || !above) return false
  // A table without outer pipes whose first cell starts like a list item.
  if (node.type === n.table && /^ {0,3}(?:[-+*]|\d+[.)])\s/.test(src)) return true
  // Below a list or footnote, indentation makes text part of it; two lists with one marker are one list.
  if (above.node.type.isInGroup('list') || above.node.type === n.footnote_def) return /^[ \t]/.test(src) || above.node.type === node.type && node.type !== n.footnote_def && ser.marker(above.node) === ser.marker(node)
  return above.node.type === n.fence && node.type === n.fence && INDENTED.test(src) && INDENTED.test(above.src)
}

function fenceMarker(preferred: string, text: string): string {
  const ch = preferred[0] === '~' ? '~' : '`'
  let len = Math.max(3, preferred.length)
  for (const m of text.matchAll(ch === '`' ? /^\s*(`{3,})/gm : /^\s*(~{3,})/gm)) len = Math.max(len, m[1].length + 1)
  return ch.repeat(len)
}

export function serializeTable(table: PMNode): string {
  const rows: string[][] = []
  const aligns: (string | null)[] = []
  table.forEach((row, _o, r) => {
    const cells: string[] = []
    row.forEach((cell, _p, c) => {
      if (r === 0) aligns[c] = cell.attrs.align
      cells.push(cell.textContent.replace(/\n/g, '<br/>').replace(/\|/g, '\\|').trim())
    })
    rows.push(cells)
  })
  const cols = Math.max(...rows.map((r) => r.length))
  const width = Array.from({ length: cols }, (_, c) => Math.max(3, ...rows.map((r) => displayWidth(r[c] ?? ''))))
  const pad = (s: string, c: number) => {
    const space = width[c] - displayWidth(s)
    if (aligns[c] === 'right') return ' '.repeat(space) + s
    if (aligns[c] === 'center') return ' '.repeat(space >> 1) + s + ' '.repeat(space - (space >> 1))
    return s + ' '.repeat(space)
  }
  const line = (cells: string[]) => `| ${width.map((_, c) => pad(cells[c] ?? '', c)).join(' | ')} |`
  const rule = width.map((w, c) => {
    const a = aligns[c]
    return (a === 'left' || a === 'center' ? ':' : '-') + '-'.repeat(w - 2) + (a === 'right' || a === 'center' ? ':' : '-')
  })
  return [line(rows[0]), `| ${rule.join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')
}

const isBlank = (c: PMNode): boolean => c.type === n.paragraph && !/[^ \t\n]/.test(c.textContent)
/** A bullet and the text behind it that together are a rule. */
const RULE = /^([-*])(?:[ \t]*\1){2,}[ \t]*(?:\n|$)/
/** Stands for the "[ ]" that opens a task item. */
const BOX = n.paragraph.create(null, schema.text('[ ]'))

/** In a tight list a blank line would loosen the whole list, so it is used only where two blocks would otherwise merge. */
function canFollowDirectly(prev: PMNode, next: PMNode): boolean {
  const { type } = prev
  if (type === n.html_block || type === n.aligned || type === n.footnote_def || type === n.toc || isBlank(prev)) return false
  // It would be read as part of the HTML that begins with the tag.
  if (type === n.paragraph && loneTag(prev.textContent)) return false
  // A list whose first item is blank, or which does not start at 1, cannot interrupt a paragraph.
  if (type === n.paragraph && next.type.isInGroup('list') && (next.attrs.start ?? 1) !== 1 || next.type.isInGroup('list') && next.firstChild!.children.every(isBlank)) return false
  // "text |" above a rule reads as a table, and plain text above one as a heading.
  if (next.type === n.hr) return type !== n.paragraph && type !== n.heading
  // These end at their own last line; the others go on until something interrupts them.
  if (type === n.fence || type === n.math_block || type === n.heading || type === n.hr) return !isBlank(next)
  if (next.type.isInGroup('list')) return true
  if (next.type === n.blockquote) return type !== n.blockquote
  if (next.type === n.aligned) return type === n.paragraph
  // Math and tables interrupt a paragraph beside them, but not one inside a nested list or quote.
  if (next.type === n.math_block || next.type === n.table) return type === n.paragraph
  return next.type === n.fence || next.type === n.heading
}

export class Serializer {
  /** The marker each list was actually written with. */
  private readonly markers = new WeakMap<PMNode, string>()
  constructor(readonly opts: SerializeOptions = defaultSerializeOptions) {}

  marker(list: PMNode): string {
    return this.markers.get(list) ?? list.attrs.marker ?? (list.type === n.ordered_list ? this.opts.orderedDelimiter : this.opts.bulletMarker)
  }

  /** Notes which marker a list has in the text that is kept of it. */
  read(node: PMNode, src: string): void {
    const m = node.type.isInGroup('list') && /^\s*(?:([-*+])|\d{1,9}([.)]))/.exec(src)
    if (m) this.markers.set(node, m[1] ?? m[2])
  }

  blocks(parent: PMNode, tight = false): string {
    let out = ''
    let prev: PMNode | null = null
    let solid: PMNode | null = null
    // Inside quotes and lists a blank paragraph has no notation, and in front it would cut the rest off from its list item.
    const kids = parent.type === n.doc ? parent.children : parent.children.filter((c) => !isBlank(c))
    kids.forEach((child, i) => {
      if (prev) out += this.separator(prev, child, tight)
      // Dashes or stars after a bullet would all be read as one rule: "- ---".
      out += child.type === n.hr && parent.type === n.list_item ? '___' : this.block(child, solid, i === 0 && parent.type === n.doc, null, (test) => kids.slice(i + 1).some(test))
      if (!isBlank(child)) solid = child
      prev = child
    })
    return out
  }

  separator(prev: PMNode, next: PMNode, tight = false): string {
    if (prev.type === n.link_def && next.type === n.link_def) return '\n'
    return tight && canFollowDirectly(prev, next) ? '\n' : '\n\n'
  }

  /** `fixed` is a following block whose text is already decided; `later` looks for one among all that follow. */
  block(node: PMNode, prev: PMNode | null | undefined = null, first = false, fixed: PMNode | null = null, later: (test: (x: PMNode) => boolean) => boolean = () => false): string {
    const text = node.textContent
    switch (node.type) {
      case n.paragraph:
        return paragraphText(text, later)
      case n.heading: {
        const line = text.replace(/\s*\n\s*/g, ' ').trim()
        if (this.opts.headingStyle === 'setext' && node.attrs.level <= 2 && line) {
          return `${guardParagraph(line)}\n${(node.attrs.level === 1 ? '=' : '-').repeat(Math.max(3, displayWidth(line)))}`
        }
        // A trailing run of #s would be read as a closing sequence.
        return `${'#'.repeat(node.attrs.level)} ${line.replace(/(^|\s)(#+)$/, '$1\\$2')}`.trimEnd()
      }
      case n.blockquote: {
        const body = this.blocks(node)
        const lead = node.children.find((c) => !isBlank(c))
        const gap = !lead || lead.type === n.paragraph || canFollowDirectly(BOX, lead) ? '\n' : '\n\n'
        const all = node.attrs.alert ? `[!${node.attrs.alert.toUpperCase()}]${gap}${body}` : body
        return all.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n')
      }
      case n.aligned: {
        const { align, open } = node.attrs
        const tag = (open && alignTag(open)?.tag) ?? 'div'
        const kids = node.children.filter((c) => !isBlank(c))
        const [only] = kids
        if (!only || kids.length === 1 && only.type === n.paragraph && readsAsHtml(only.textContent.trim())) return `${open ?? `<div align="${align}">`}${only?.textContent.trim() ?? ''}</${tag}>`
        // Markdown is only read between blank lines, and not in a <p>.
        return `${!open || tag === 'p' ? `<div align="${align}">` : open}\n\n${this.blocks(node)}\n\n</${tag === 'p' ? 'div' : tag}>`
      }
      case n.bullet_list:
      case n.ordered_list:
        return this.list(node, prev, fixed)
      case n.fence: {
        const m = fenceMarker(node.attrs.marker, text)
        return `${m}${node.attrs.lang.startsWith(m[0]) ? ' ' : ''}${node.attrs.lang}\n${text}${text ? '\n' : ''}${m}`
      }
      case n.math_block:
        return `$$\n${text}\n$$`
      case n.html_block:
        // Indentation on the first line could move it into a list above.
        return text.replace(/^[ \t]+/, '') + htmlCloser(text)
      case n.link_def:
        return text
      case n.front_matter:
        return `---\n${text}\n---`
      case n.footnote_def:
        return `[^${node.attrs.label}]: ${indent(this.blocks(node), '    ')}`
      case n.hr:
        return first ? '***' : '---'
      case n.toc:
        return '[toc]'
      case n.table:
        return serializeTable(node)
      default:
        return text
    }
  }

  private list(node: PMNode, prev: PMNode | null | undefined, fixed: PMNode | null): string {
    const ordered = node.type === n.ordered_list
    // Adjacent lists with the same marker would merge into one.
    const taken = [prev, fixed].filter((x) => x?.type === node.type).map((x) => this.marker(x!))
    let marker = this.marker(node)
    if (taken.includes(marker)) marker = (ordered ? ['.', ')'] : ['-', '*', '+']).find((x) => !taken.includes(x)) ?? marker
    this.markers.set(node, marker)
    const items: string[] = []
    node.forEach((item, _o, i) => {
      const bullet = (ordered ? node.attrs.start + i + marker : marker) + ' '
      const lead = item.children.find((c) => !isBlank(c))
      let task = item.attrs.checked === null ? '' : item.attrs.checked ? '[x] ' : '[ ] '
      // A code block or table cannot share the checkbox's line, so it starts on the next one.
      if (task && lead && lead.type !== n.paragraph && lead.type !== n.heading) task = task.trimEnd() + this.separator(BOX, lead, node.attrs.tight).replace(/\n$/, '\n' + ' '.repeat(bullet.length))
      // Behind a box a heading is read as text, which only a list from 1 can end.
      const apart = task && lead?.type === n.heading && item.children.some((c) => c.type === n.ordered_list && c.attrs.start !== 1)
      let body = this.blocks(item, node.attrs.tight && !apart)
      if (RULE.test(bullet + task + body)) {
        if (lead?.type === n.paragraph) body = '\\' + body
        else if (lead?.type === n.bullet_list) {
          this.markers.set(lead, marker === '*' ? '-' : '*')
          body = this.blocks(item, node.attrs.tight)
        }
      }
      items.push(bullet + task + indent(body, ' '.repeat(bullet.length)))
    })
    return items.join(node.attrs.tight ? '\n' : '\n\n')
  }
}

/** What changes by itself when a figure or formula is put in elsewhere: links within the document, and the number of a formula. */
const FOLLOWS = /(\[[^\]\n]*\]\(<?#[^)\s]*\)|\\tag\s*\{[^{}]*\})/
/** The text of a block that differs from `node`, written as `src`, in nothing but that. An undo may lead back to any of the numbers in between. */
function respelt(src: string, node: PMNode, child: PMNode): string | null {
  if (node.childCount !== child.childCount || !FOLLOWS.test(node.textContent)) return null
  const edits: { at: number; old: string; text: string }[] = []
  const alike = (a: PMNode, b: PMNode, pos: number): boolean => {
    if (a === b) return true
    if (!a.sameMarkup(b)) return false
    if (!a.isTextblock) { let at = pos + 1; return a.childCount === b.childCount && a.children.every((x, i) => { const yes = alike(x, b.child(i), at); at += x.nodeSize; return yes }) }
    const [x, y] = [a, b].map((t) => t.textContent.split(FOLLOWS))
    let at = pos + 1
    return x.length === y.length && x.every((old, i) => { if (old !== y[i]) edits.push({ at, old, text: y[i] }); at += old.length; return i % 2 === 1 || old === y[i] })
  }
  if (!alike(node, child, 0)) return null
  for (const { at, old, text } of edits.reverse()) {
    const from = offsetInBlock(node, src, at)
    if (src.slice(from, from + old.length) !== old) return null
    src = src.slice(0, from) + text + src.slice(from + old.length)
  }
  const { doc } = parseMarkdown(src)
  return doc.childCount === 1 && doc.child(0).eq(child) ? src : null
}

/** Undoing an edit makes an equal copy of the block that was there, which is to be written as that block was. */
function withCopies(doc: PMNode, origin: Origin): Origin {
  const at = new Map(origin.blocks.map((b, i) => [b.node, i]))
  const present = new Set(doc.children)
  const blocks = [...origin.blocks]
  let next = 0
  let back = false
  for (const child of doc.children) {
    const i = at.get(child)
    if (i !== undefined) { next = i + 1; continue }
    const o = blocks[next]
    if (!o || o.node.type !== child.type || present.has(o.node)) continue
    const as = (x: { node: PMNode; src: string } | undefined) => (!x ? null : x.node.eq(child) ? x.src : respelt(x.src, x.node, child))
    const src = as(o) ?? as(o.was)
    if (src !== null) { blocks[next] = { ...o, node: child, src }; back ||= src !== o.src }
    next++
  }
  return { ...origin, blocks, text: back ? blocks.map((b) => b.sep + b.src).join('') + origin.tail : origin.text }
}

/**
 * Serializes the document and returns the origin that describes the new text, to be used as the
 * baseline for the next save.
 */
export function serializeMarkdown(doc: PMNode, origin: Origin, opts: SerializeOptions = defaultSerializeOptions): { text: string; origin: Origin } {
  const untouched = () => doc.childCount === origin.blocks.length && origin.blocks.every((b, i) => b.node === doc.child(i))
  if (untouched()) return { text: origin.text, origin }
  origin = withCopies(doc, origin)
  if (untouched()) return { text: origin.text, origin }
  const ser = new Serializer(opts)
  const known = new Map(origin.blocks.map((b, i) => [b.node, i]))
  const present = new Set<PMNode>()
  doc.forEach((c) => { present.add(c) })

  const next = emptyOrigin()
  next.tail = origin.tail
  let text = ''
  let prev: PMNode | null = null
  let prevKept = true
  let solidKept = true
  let bare = false
  /** The last block that is not blank, with the text it was written as. */
  let solid: { node: PMNode; src: string } | null = null
  /** Index in `origin.blocks` that an edited-in-place block at this position would correspond to. */
  let expected = 0

  // Blank paragraphs added at the very end are a place for the caret, not content.
  let end = doc.childCount
  while (end > 1 && doc.child(end - 1).type === n.paragraph && !doc.child(end - 1).content.size && !known.has(doc.child(end - 1))) end--

  /** How many blocks at the end are the ones the text was read with. */
  let same = 0
  while (same < doc.childCount && same < origin.blocks.length && doc.child(doc.childCount - 1 - same) === origin.blocks[origin.blocks.length - 1 - same].node) same++

  doc.forEach((child, _o, i) => {
    if (i >= end) return
    const at = known.get(child)
    let inherited = at
    if (at === undefined) {
      const o = origin.blocks[expected]
      if (o && o.node.type === child.type && !present.has(o.node)) inherited = expected
    }
    let sep = i === 0 ? '' : ser.separator(prev!, child)
    const above = inherited === undefined ? undefined : origin.blocks[inherited - 1]
    if (inherited !== undefined) {
      const o = origin.blocks[inherited]
      const samePlace = i === 0 ? inherited === 0 : above && above.node.type === prev!.type
      if (i > 0 && inherited > 0 && (samePlace || o.sep.split('\n').length > 2) || i === 0 && samePlace) sep = o.sep
      expected = inherited + 1
    }
    // Blank lines do not keep two lists apart, so neighbours are looked for beyond them.
    let k = i + 1
    while (k < end && isBlank(doc.child(k))) k++
    const after = k < end ? doc.child(k) : null
    // Nothing to look for when what follows is what always followed.
    const settled = at !== undefined && doc.childCount - i - 1 <= same && doc.childCount - i === origin.blocks.length - at
    const below = (test: (x: PMNode) => boolean) => { for (let j = settled ? end : i + 1; j < end; j++) if (test(doc.child(j))) return true; return false }
    const kept = at === undefined ? null : origin.blocks[at].src
    if (kept !== null) ser.read(child, kept)
    if (after && known.has(after)) ser.read(after, origin.blocks[known.get(after)!].src)
    const moved = at !== undefined && (!prevKept || origin.blocks[at - 1]?.node !== prev)
    // Right below the definition of a link, a line is text that anywhere else would begin a list or be code.
    const bound = moved && at! > 0 && child.type === n.paragraph && origin.blocks[at! - 1].node.type === n.link_def &&
      !/\n[ \t]*\n/.test(origin.blocks[at!].sep) && parseMarkdown(kept!).doc.child(0).type !== n.paragraph
    // The same beyond blank paragraphs, which keep nothing apart either.
    let j = (at ?? 0) - 1
    while (j >= 0 && isBlank(origin.blocks[j].node)) j--
    const removed = moved || at !== undefined && !!solid && (!solidKept || origin.blocks[j]?.node !== solid.node)
    prevKept = kept !== null && !bound && !needsRewrite(child, kept, removed, solid, below, ser)
    // A single line break was enough between the two blocks that were here; it may not be between these.
    const joins = i > 0 && (moved || at === undefined) && !/\n[ \t]*\n/.test(sep)
    const src = prevKept ? kept! : ser.block(child, solid?.node, i === 0, after && known.has(after) ? after : null, below)
    const continues = INDENTED.test(src) || child.type === n.heading && !/^ {0,3}#/.test(src)
    if (joins && (ser.separator(prev!, child, true) !== '\n' || continues && prev!.type !== n.fence)) sep = '\n\n'
    // At a new place, a tag alone on its line takes in what follows up to the next blank line.
    if (bare && !/\n[ \t]*\n/.test(sep)) sep = '\n\n'
    bare = (moved || at === undefined) && child.type === n.paragraph && !!loneTag(child.textContent)
    if (!isBlank(child)) { solid = { node: child, src }; solidKept = prevKept }
    text += sep + src
    const was = prevKept && at !== undefined ? origin.blocks[at].was : undefined
    next.blocks.push({ node: child, src, sep, ...(was && { was }) })
    prev = child
  })
  // At the very top, a rule of dashes with another one further down would be front matter.
  if (next.blocks[0]?.node.type === n.hr && /^---[ \t]*\n(?:[\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?=\n|$)/.test(text)) {
    text = '***' + text.slice(next.blocks[0].src.length)
    next.blocks[0].src = '***'
  }
  next.text = text ? text + next.tail : ''
  return { text: next.text, origin: next }
}

export const sliceToMarkdown = (content: PMNode, opts?: SerializeOptions): string => new Serializer(opts).blocks(content)
