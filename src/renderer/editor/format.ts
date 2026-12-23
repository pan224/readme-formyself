/** Formatting that Markdown has no signs for, written as HTML: colour, size and alignment. And what holds at the caret, for the toolbox. */
import { Fragment, type Node as PMNode } from 'prosemirror-model'
import { TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { isInTable, selectedRect } from 'prosemirror-tables'
import { ancestor, fromInside, imageAt, inlineContext, table, textRanges, wordAt } from './commands'
import { nodesAt, parseInline, type InlineNode, type InlineOptions } from './inline'
import { inlineOptions, treeAt, type LiveContext } from './live'
import { isStyled, restyle, type StyleProp } from './restyle'
import { hasInline, isSourceBlock, n, textNodes } from './schema'
import { asHtml, asMarkdown, imageOf, isPlain, styleOf, type Align, type Img } from './tags'

/** Colours or resizes the selected text; without a selection the styled words around the caret, or the word it is in. */
export const setTextStyle = (ctx: LiveContext, prop: StyleProp, value: string | null): Command => (state, dispatch) => {
  const opts = inlineOptions(state, ctx)
  let ranges = textRanges(state)
  const at = state.selection.empty ? inlineContext(state, ctx) : null
  if (at) {
    const own = nodesAt(at.tree, at.from).find((x) => isStyled(at.text, x, prop))
    const word = own ? { from: own.openEnd, to: own.closeStart } : wordAt(at.text, at.from) ?? { from: at.from, to: at.from }
    if (word.from === word.to && value === null) return true
    ranges = [{ start: at.start, text: at.text, ...word }]
  }
  if (!ranges.length) return false
  const tr = state.tr
  let first = 0
  let last = 0
  for (const r of [...ranges].reverse()) {
    const next = restyle(r.text, opts, r.from, r.to, prop, value)
    if (next.text !== r.text) tr.replaceWith(r.start, r.start + r.text.length, textNodes(next.text))
    const shift = next.text.length - r.text.length
    if (last) last += shift; else last = r.start + next.to
    first = r.start + next.from
  }
  if (!tr.docChanged) return true
  if (at) {
    // The caret stays at its letter.
    const inside = Math.max(0, Math.min(at.from - ranges[0].from, last - first))
    tr.setSelection(TextSelection.create(tr.doc, first + inside))
  } else if (state.selection instanceof TextSelection) tr.setSelection(TextSelection.create(tr.doc, first, last))
  dispatch?.(tr.scrollIntoView())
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
/**
 * Moves the selected paragraphs to the middle or a side; what is there already goes back to the left. In a table it is
 * the columns. An image that is alone in its paragraph becomes HTML, which fits into one line with the tag around it.
 */
export const setAlign = (ctx: LiveContext, value: Align): Command => fromInside((state, dispatch, view) => {
  if (isInTable(state)) return table.align(value)(state, dispatch, view)
  const { $from, $to } = state.selection
  const range = $from.blockRange($to, (x) => HOLDS_BLOCKS.has(x.type))
  if (!range) return false
  const opts = inlineOptions(state, ctx)
  const { parent, startIndex, endIndex } = range
  const own = parent.type === n.aligned ? parent : null
  const picked = parent.children.slice(startIndex, endIndex)
  if (!own && !picked.some((x) => alignable(x) || x.type === n.aligned)) return false
  /** What the blocks have from an element further out. */
  const outer = ancestorAlign($from, range.depth - (own ? 1 : 0))
  const now = own ? own.attrs.align : picked.every((x) => x.type === n.aligned && x.attrs.align === value) ? value : null
  const want = now === value ? 'left' : value

  const text = (x: PMNode, change: (img: Img) => string) => { const img = loneImage(x, opts); return img ? x.type.create(x.attrs, textNodes(change(img))) : x }
  const free = picked.flatMap((x) => (own || x.type === n.aligned ? (x.type === n.aligned ? x.children : [x]).map((y) => (want === outer ? text(y, (img) => (isPlain(img) ? asMarkdown(img) : img.raw)) : y)) : [x]))
  const out: PMNode[] = []
  let run: PMNode[] = []
  const flush = () => { if (run.length) out.push(n.aligned.create({ align: want }, run)); run = [] }
  for (const x of free) {
    if (want !== outer && alignable(x)) run.push(text(x, asHtml))
    else { flush(); out.push(x) }
  }
  flush()
  const before = own && parent.children.slice(0, startIndex)
  const after = own && parent.children.slice(endIndex)
  const all = [...(before?.length ? [own!.copy(Fragment.from(before))] : []), ...out, ...(after?.length ? [own!.copy(Fragment.from(after))] : [])]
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

function ancestorAlign($p: EditorState['selection']['$from'], depth: number): Align {
  for (let d = depth; d > 0; d--) if ($p.node(d).type === n.aligned) return $p.node(d).attrs.align
  return 'left'
}

// State -----------------------------------------------------------------------------------------

export interface FormatState {
  /** False in code and other source, where none of this applies. */
  text: boolean
  /** Command that made the block what it is: `paragraph`, `heading2`. */
  block: string | null
  /** Commands whose formatting the selection has. */
  on: Set<string>
  color: string | null
  size: string | null
  align: Align
  inTable: boolean
  /** The picture at the caret, and whether the text gives it a size. */
  image: { sized: boolean } | null
}

const MARKS: Partial<Record<InlineNode['type'], string>> = { strong: 'strong', em: 'em', del: 'strike', mark: 'highlight', sub: 'subscript', sup: 'superscript', code: 'code', math: 'inlineMath', link: 'link' }
const TAGS: Record<string, string> = { u: 'underline', ins: 'underline', b: 'strong', strong: 'strong', i: 'em', em: 'em', s: 'strike', del: 'strike', mark: 'highlight', sub: 'subscript', sup: 'superscript', code: 'code', a: 'link' }

export function formatAt(state: EditorState, ctx: LiveContext): FormatState {
  const { $from, $to } = state.selection
  const node = $from.parent
  const inTable = isInTable(state)
  const out: FormatState = { text: !isSourceBlock(node), block: null, on: new Set(), color: null, size: null, align: 'left', inTable, image: null }
  if (node.type === n.paragraph) out.block = 'paragraph'
  else if (node.type === n.heading) out.block = `heading${node.attrs.level}`
  const list = ancestor($from, (x) => x.type.isInGroup('list'))
  if (list) out.on.add(list.node.type === n.ordered_list ? 'orderedList' : list.node.firstChild!.attrs.checked === null ? 'bulletList' : 'taskList')
  if (ancestor($from, (x) => x.type === n.blockquote)) out.on.add('quote')
  if (inTable) {
    const { map, table: t, left } = selectedRect(state)
    out.align = t.nodeAt(map.map[left])!.attrs.align ?? 'left'
  } else out.align = ancestorAlign($from, $from.depth)
  if (!hasInline(node)) return out
  const text = node.textContent
  const to = $from.sameParent($to) ? $to.parentOffset : text.length
  const tree = treeAt(state, node, ctx)
  const hit = imageAt(tree, $from.parentOffset)
  const img = hit && imageOf(text, hit)
  if (img) out.image = { sized: img.html && /(?<![\w-])(?:width|height|zoom)\b/i.test(img.raw.replace(/(?<![\w-])(?:src|alt|title)\s*=\s*(["']).*?\1/gis, '')) }
  for (const x of nodesAt(tree, $from.parentOffset, to)) {
    const id = x.type === 'html' ? TAGS[x.value!] : MARKS[x.type]
    if (id) out.on.add(id)
    if (x.type !== 'html') continue
    const tag = text.slice(x.from, x.openEnd)
    out.color ??= styleOf(tag, 'color')
    out.size ??= styleOf(tag, 'font-size')
  }
  return out
}
