/** Formatting that Markdown has no signs for, written as HTML: colour, size and alignment. And what holds at the caret, for the toolbox. */
import { Fragment, NodeRange, type Node as PMNode, type ResolvedPos } from 'prosemirror-model'
import { TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { selectedRect } from 'prosemirror-tables'
import { ancestor, fromInside, imageAt, inlineContext, inOneTable, putBack, table, textRanges, wordAt } from './commands'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { inlineOptions, treeAt, type LiveContext } from './live'
import { holding, restyle, restyleAt, type StyleProp } from './restyle'
import { hasInline, n, textNodes } from './schema'
import { asHtml, asMarkdown, imageOf, isPlain, isSized, styleOf, type Align, type Img } from './tags'

/** Colours or resizes the selected text; without a selection the styled words around the caret, or the word it is in. */
export const setTextStyle = (ctx: LiveContext, prop: StyleProp, value: string | null): Command => (state, dispatch) => {
  const opts = inlineOptions(state, ctx)
  const at = state.selection.empty ? inlineContext(state, ctx) : null
  const parts = at ? [at] : textRanges(state)
  if (!parts.length) return !!inlineContext(state, ctx)
  const next = at ? [restyleAt(at.text, opts, at.from, prop, value, wordAt(at.text, at.from))] : parts.map((p) => restyle(p.text, opts, p.from, p.to, prop, value))
  const tr = putBack(state, parts, next)
  if (tr.docChanged) dispatch?.(tr.scrollIntoView())
  return true
}

// Alignment -------------------------------------------------------------------------------------

const HOLDS_BLOCKS = new Set([n.doc, n.blockquote, n.list_item, n.footnote_def, n.aligned])
const alignable = (x: PMNode) => x.type === n.paragraph || x.type === n.heading || x.type === n.blockquote || x.type.isInGroup('list')

/** The one image a paragraph consists of. */
export function loneImage(node: PMNode, opts: InlineOptions): Img | null {
  if (node.type !== n.paragraph) return null
  const text = node.textContent
  const [x, more] = /^\s*(?:!\[|<img\b)/i.test(text) ? parseInline(text, opts) : []
  return x && !more && !text.slice(0, x.from).trim() && !text.slice(x.to).trim() ? imageOf(text, x) : null
}
/** The nearest aligned block that holds the whole selection. */
function alignedAround($from: ResolvedPos, $to: ResolvedPos): number {
  let depth = $from.sharedDepth($to.pos)
  while (depth && $from.node(depth).type !== n.aligned) depth--
  return depth
}
/**
 * Moves the selected paragraphs to the middle or a side; what is there already goes back to the left. In a table it is
 * the columns. An image that is alone in its paragraph becomes HTML, which fits into one line with the tag around it.
 */
export const setAlign = (ctx: LiveContext, value: Align): Command => fromInside((state, dispatch, view) => {
  if (inOneTable(state)) return table.align(value)(state, dispatch, view)
  const { $from, $to } = state.selection
  const inside = alignedAround($from, $to)
  const range = inside ? new NodeRange($from, $to, inside) : $from.blockRange($to, (x) => HOLDS_BLOCKS.has(x.type))
  if (!range) return false
  const opts = inlineOptions(state, ctx)
  const { parent } = range
  const own = inside ? parent : null
  /** The blocks concerned, each with the aligned block it stands in. `hit` is false for those that only stand in the same one. */
  const items: { x: PMNode; from: PMNode | null; hit: boolean }[] = []
  if (own) parent.forEach((x, _o, i) => { items.push({ x, from: own, hit: i >= range.startIndex && i < range.endIndex }) })
  else {
    let pos = range.start
    for (const x of parent.children.slice(range.startIndex, range.endIndex)) {
      if (x.type === n.aligned) x.forEach((y, offset) => { items.push({ x: y, from: x, hit: pos + 1 + offset < $to.pos && pos + 1 + offset + y.nodeSize > $from.pos }) })
      else items.push({ x, from: null, hit: true })
      pos += x.nodeSize
    }
  }
  const picked = items.filter((i) => i.hit && (i.from || alignable(i.x)))
  if (!picked.length) return false
  /** What the blocks have from an element further out. */
  const outer = ancestorAlign($from, range.depth - (own ? 1 : 0))
  const want = picked.every((i) => i.from?.attrs.align === value) ? 'left' : value

  const text = (x: PMNode, change: (img: Img) => string) => { const img = loneImage(x, opts); return img ? x.type.create(x.attrs, textNodes(change(img))) : x }
  const all: PMNode[] = []
  let run: PMNode[] = []
  let holder: PMNode | 'new' | null = null
  const flush = () => { if (run.length) all.push(holder === 'new' ? n.aligned.create({ align: want }, run) : (holder as PMNode).copy(Fragment.from(run))); run = [] }
  for (const { x, from, hit } of items) {
    // What was aligned stays so, even if it is of a kind that is not aligned by itself, such as a table.
    const next = !hit ? from : want !== outer && (from || alignable(x)) ? 'new' : null
    if (next !== holder) flush()
    holder = next
    if (next === 'new') run.push(text(x, asHtml))
    else if (next) run.push(x)
    else all.push(from ? text(x, (img) => (isPlain(img) ? asMarkdown(img) : img.raw)) : x)
  }
  flush()
  const from = own ? $from.before(range.depth) : range.start
  const to = own ? $from.after(range.depth) : range.end
  const tr = state.tr.replaceWith(from, to, all)
  // The texts are the same ones in the same order, so the selection is found again by counting them.
  const count = (pos: number) => { let k = -1; state.doc.nodesBetween(from, to, (x, p) => { if (x.isTextblock && p < pos) k++; return !x.isTextblock }); return k }
  const find = (k: number, offset: number) => {
    let at = from
    tr.doc.nodesBetween(from, from + all.reduce((sum, x) => sum + x.nodeSize, 0), (x, p) => { if (x.isTextblock && k-- === 0) at = p + 1 + Math.min(offset, x.content.size); return !x.isTextblock })
    return at
  }
  const { $anchor, $head } = state.selection
  const place = ($p: typeof $anchor) => {
    const lone = $p.parent.isTextblock && loneImage($p.parent, opts)
    return find(count($p.pos), lone ? Infinity : $p.parentOffset)
  }
  dispatch?.(tr.setSelection(TextSelection.between(tr.doc.resolve(place($anchor)), tr.doc.resolve(place($head)))).scrollIntoView())
  return true
})

function ancestorAlign($p: ResolvedPos, depth: number): Align {
  for (let d = depth; d > 0; d--) if ($p.node(d).type === n.aligned) return $p.node(d).attrs.align
  return 'left'
}

// State -----------------------------------------------------------------------------------------

export interface FormatState {
  /** Whether there is text that can be formatted; false in code and other source. */
  text: boolean
  /** Whether the selection is in one text, where something can be put into it. */
  single: boolean
  /** Command that made the block what it is: `paragraph`, `heading2`, `codeBlock`. */
  block: string | null
  /** Commands whose formatting all of the selection has. */
  on: Set<string>
  color: string | null
  size: string | null
  align: Align | null
  inTable: boolean
  /** The kind of the box the text stands in, such as `warning`. */
  alert: string | null
  /** The picture at the caret, and whether the text gives it a size. */
  image: { sized: boolean } | null
}

const MARKS: Partial<Record<InlineNode['type'], string>> = { strong: 'strong', em: 'em', del: 'strike', mark: 'highlight', sub: 'subscript', sup: 'superscript', code: 'code', math: 'inlineMath', link: 'link' }
const TAGS: Record<string, string> = { u: 'underline', ins: 'underline', b: 'strong', strong: 'strong', i: 'em', em: 'em', s: 'strike', del: 'strike', mark: 'highlight', sub: 'subscript', sup: 'superscript', code: 'code', a: 'link' }
/** Of a large selection only this many texts are looked at. */
const LOOK_AT = 60

export function formatAt(state: EditorState, ctx: LiveContext): FormatState {
  const { selection } = state
  const caret = selection.empty && hasInline(selection.$from.parent)
  const parts = caret ? [{ start: selection.$from.start(), text: selection.$from.parent.textContent, from: selection.$from.parentOffset, to: selection.$from.parentOffset }] : textRanges(state, LOOK_AT)
  // From outside, as after "select all", the blocks around the first text count.
  const $from = parts.length ? state.doc.resolve(parts[0].start + parts[0].from) : selection.$from
  const node = $from.parent
  const inTable = inOneTable(state)
  const out: FormatState = { text: parts.length > 0 || hasInline(node), single: !!inlineContext(state, ctx), block: null, on: new Set(), color: null, size: null, align: 'left', inTable, alert: null, image: null }
  if (node.type === n.paragraph) out.block = 'paragraph'
  else if (node.type === n.heading) out.block = `heading${node.attrs.level}`
  else if (node.type === n.fence) out.block = 'codeBlock'
  else if (node.type === n.math_block) out.block = 'mathBlock'
  const list = ancestor($from, (x) => x.type.isInGroup('list'))
  if (inTable) {
    const { map, table: t, left } = selectedRect(state)
    out.align = t.nodeAt(map.map[left])!.attrs.align ?? 'left'
  } else {
    out.align = ancestorAlign($from, $from.depth)
    if (parts.some((p) => { const $p = state.doc.resolve(p.start); return !ancestor($p, (x) => x.type === n.table) && ancestorAlign($p, $p.depth) !== out.align })) out.align = null
  }

  parts.forEach((p, i) => {
    const tree = treeAt(state, state.doc.resolve(p.start).parent, ctx)
    const on = new Set<string>()
    let color: string | null = null
    let size: string | null = null
    for (const x of holding(tree, p.text, p.from, p.to)) {
      const id = x.type === 'html' ? TAGS[x.value!] : MARKS[x.type]
      if (id) on.add(id)
      if (x.type !== 'html') continue
      const tag = p.text.slice(x.from, x.openEnd)
      color ??= styleOf(tag, 'color')
      size ??= styleOf(tag, 'font-size')
    }
    if (!i) { out.on = on; out.color = color; out.size = size; return }
    for (const id of out.on) if (!on.has(id)) out.on.delete(id)
    if (color !== out.color) out.color = null
    if (size !== out.size) out.size = null
  })
  if (list) out.on.add(list.node.type === n.ordered_list ? 'orderedList' : list.node.firstChild!.attrs.checked === null ? 'bulletList' : 'taskList')
  const quote = ancestor($from, (x) => x.type === n.blockquote)
  if (quote) { out.on.add('quote'); out.alert = quote.node.attrs.alert }

  const hit = hasInline(node) ? imageAt(treeAt(state, node, ctx), $from.parentOffset) : null
  const img = hit && imageOf(node.textContent, hit)
  if (img) out.image = { sized: img.html && isSized(img.raw) }
  return out
}
