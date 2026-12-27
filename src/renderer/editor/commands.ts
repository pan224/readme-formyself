/** Editing commands. Each takes `(state, dispatch, view)` like any ProseMirror command. */
import { lift, wrapIn } from 'prosemirror-commands'
import { Fragment, type Node as PMNode, type NodeType, type ResolvedPos } from 'prosemirror-model'
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list'
import { AllSelection, NodeSelection, Selection, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { liftTarget } from 'prosemirror-transform'
import type { EditorView } from 'prosemirror-view'
import {
  addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, CellSelection, deleteColumn, deleteRow, deleteTable,
  moveTableColumn, moveTableRow, selectedRect, TableMap
} from 'prosemirror-tables'
import { nodesAt, type InlineNode, type InlineType } from './inline'
import { DIAGRAMS, starters } from './diagrams'
import { figuresIn, tablesIn } from './figure-numbers'
import { lineFor, titleFor } from './figures'
import { langOf } from './highlight'
import { hasInline, isSourceBlock, n, schema, textNodes } from './schema'
import { inlineOptions, treeAt, type LiveContext } from './live'
import { plainPart, toggleAt, toggleParts, trimmed, type Rewritten, type Sign } from './restyle'
import { Serializer } from './serialize'
import { imageOf, type Img } from './tags'

export function ancestor($pos: ResolvedPos, test: (node: PMNode) => boolean): { node: PMNode; pos: number; depth: number } | null {
  for (let d = $pos.depth; d > 0; d--) if (test($pos.node(d))) return { node: $pos.node(d), pos: $pos.before(d), depth: d }
  return null
}
/** Whether the whole selection is in one table. (`isInTable` of the library asks only for one of its ends.) */
export function inOneTable(state: EditorState): boolean {
  const { $from, $to } = state.selection
  const table = ancestor($from, (x) => x.type === n.table)
  return !!table && ancestor($to, (x) => x.type === n.table)?.pos === table.pos
}
const isList = (node: PMNode) => node.type === n.bullet_list || node.type === n.ordered_list

/** The selection's textblock with offsets relative to its text, when it can hold inline Markdown. */
export function inlineContext(state: EditorState, ctx: LiveContext) {
  const { $from, $to } = state.selection
  if (!$from.sameParent($to) || !hasInline($from.parent)) return null
  const start = $from.start()
  return { node: $from.parent, text: $from.parent.textContent, start, from: $from.parentOffset, to: $to.parentOffset, tree: treeAt(state, $from.parent, ctx) }
}

// Made when first needed: it takes the browser some milliseconds, which would come on top of every start.
let words: Intl.Segmenter | undefined
const segmenter = () => (words ??= new Intl.Segmenter(undefined, { granularity: 'word' }))
export function wordAt(text: string, pos: number): { from: number; to: number } | null {
  for (const s of segmenter().segment(text)) {
    const end = s.index + s.segment.length
    if (s.isWordLike && s.index <= pos && pos <= end && !(pos === end && end < text.length && segmenter().segment(text).containing(end)?.isWordLike)) return { from: s.index, to: end }
  }
  return null
}

/** The selected part of every text the selection touches, in offsets into that text, or of the first `most` of them. */
export function textRanges(state: EditorState, most = Infinity): { start: number; text: string; from: number; to: number }[] {
  const out: ReturnType<typeof textRanges> = []
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (out.length >= most) return false
      if (hasInline(node)) {
        const text = node.textContent
        const { from, to } = trimmed(text, Math.max(0, $from.pos - pos - 1), Math.min(text.length, $to.pos - pos - 1))
        if (to > from) out.push({ start: pos + 1, text, from, to })
      }
      return !node.isTextblock
    })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Puts what `restyle.ts` made of the selected texts into the document. The same words stay selected. */
export function putBack(state: EditorState, parts: { start: number; text: string }[], next: Rewritten[]): Transaction {
  const { tr, selection } = state
  parts.map((p, i) => ({ start: p.start, edits: next[i].edits })).reverse().forEach(({ start, edits }) => {
    for (const e of [...edits].reverse()) tr.replaceWith(start + e.from, start + e.to, textNodes(e.put))
  })
  if (!(selection instanceof TextSelection) || !parts.length) return tr
  const before = next.slice(0, -1).reduce((sum, r, i) => sum + r.text.length - parts[i].text.length, 0)
  const holds = (i: number, pos: number) => parts[i].start <= pos && pos <= parts[i].start + parts[i].text.length
  const last = parts.length - 1
  // Text of code blocks between is not among the parts; a selection that begins or ends there is moved along with it.
  const from = holds(0, selection.from) ? parts[0].start + next[0].from : tr.mapping.map(selection.from, 1)
  const to = holds(last, selection.to) ? parts[last].start + before + next[last].to : tr.mapping.map(selection.to, -1)
  return tr.setSelection(selection.anchor <= selection.head ? TextSelection.create(tr.doc, from, Math.max(from, to)) : TextSelection.create(tr.doc, Math.max(from, to), from))
}

/** Wraps or unwraps inline markup, covering every textblock the selection touches. */
export const toggleWrap = (ctx: LiveContext, sign: Sign): Command => (state, dispatch) => {
  const opts = inlineOptions(state, ctx)
  const at = state.selection.empty ? inlineContext(state, ctx) : null
  const parts = at ? [at] : textRanges(state)
  // Nothing but blanks is selected, or no text at all.
  if (!parts.length) return !!inlineContext(state, ctx)
  const tr = putBack(state, parts, at ? [toggleAt(at.text, opts, at.from, sign, wordAt(at.text, at.from))] : toggleParts(parts, opts, sign))
  dispatch?.(tr.scrollIntoView())
  return true
}

/** Removes inline markup in the selection, or the span around the caret. */
export const clearFormat = (ctx: LiveContext): Command => (state, dispatch) => {
  const at = state.selection.empty ? inlineContext(state, ctx) : null
  const parts = at ? [at] : textRanges(state)
  const opts = inlineOptions(state, ctx)
  const tr = putBack(state, parts, parts.map((p) => plainPart(p, opts)))
  if (!tr.docChanged) return false
  dispatch?.(tr)
  return true
}

const currentBlock = (state: EditorState) => state.selection.$from.parent

/** Like `setBlockType`, but leaves code, formulas and front matter alone: as a heading they would lose their lines. */
const setTextType = (type: NodeType, attrs: Record<string, unknown> | null = null): Command => (state, dispatch) => {
  const tr = state.tr
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return true
      const $pos = state.doc.resolve(pos)
      if (hasInline(node) && (node.type !== type || attrs && node.attrs.level !== attrs.level) && $pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, type)) {
        const at = tr.mapping.map(pos)
        tr.setNodeMarkup(at, type, attrs)
        // A heading is one line in Markdown. Better to see that now than after saving.
        if (type === n.heading) for (const m of [...node.textContent.matchAll(/(?:(?<!\\)\\|[ \t]*)\n[ \t]*/g)].reverse()) tr.insertText(' ', at + 1 + m.index, at + 1 + m.index + m[0].length)
      }
      return false
    })
  }
  if (!tr.docChanged) return false
  dispatch?.(tr.scrollIntoView())
  return true
}

export const setHeading = (level: number): Command => (state, dispatch, view) => {
  const node = currentBlock(state)
  return node.type === n.heading && node.attrs.level === level
    ? setTextType(n.paragraph)(state, dispatch, view)
    : setTextType(n.heading, { level })(state, dispatch, view)
}
/** `delta` -1 promotes (H2 -> H1), +1 demotes; a paragraph sits below H6. */
export const shiftHeading = (delta: -1 | 1): Command => (state, dispatch, view) => {
  const node = currentBlock(state)
  const level = (node.type === n.heading ? node.attrs.level : node.type === n.paragraph ? 7 : NaN) + delta
  if (!(level >= 1)) return false
  return level > 6 ? node.type === n.heading && setTextType(n.paragraph)(state, dispatch, view) : setTextType(n.heading, { level })(state, dispatch, view)
}
/** Turns headings and source blocks back into paragraphs. */
export const toParagraph: Command = (state, dispatch, view) => {
  const node = currentBlock(state)
  if (isSourceBlock(node) && node.type !== n.front_matter) {
    const { $from } = state.selection
    const paras = node.textContent.split('\n').map((l) => n.paragraph.create(null, textNodes(l)))
    const tr = state.tr.replaceWith($from.before(), $from.after(), paras)
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve($from.before() + 1))))
    return true
  }
  return setTextType(n.paragraph)(state, dispatch, view)
}

/** "Select all" covers the document from outside; seen from its first text to its last, the blocks around them count. */
export const fromInside = (cmd: Command): Command => (state, dispatch, view) => {
  const { doc, selection, tr } = state
  return cmd(selection instanceof AllSelection ? state.apply(tr.setSelection(TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size)))) : state, dispatch, view)
}

export const toggleQuote: Command = fromInside((state, dispatch, view) => {
  const { $from, $to } = state.selection
  const q = ancestor($from, (x) => x.type === n.blockquote)
  if (!q) return wrapIn(n.blockquote)(state, dispatch, view)
  // What stands in the quote is lifted out whole, a list with its bullets.
  const range = $from.blockRange($to, (node) => node === q.node)
  const target = range && liftTarget(range)
  if (!range || target === null) return lift(state, dispatch)
  dispatch?.(state.tr.lift(range, target).scrollIntoView())
  return true
})
export const setAlert = (kind: string): Command => fromInside((state, dispatch, view) => {
  const q = ancestor(state.selection.$from, (x) => x.type === n.blockquote)
  if (!q) return wrapIn(n.blockquote, { alert: kind })(state, dispatch, view)
  dispatch?.(state.tr.setNodeMarkup(q.pos, null, { alert: q.node.attrs.alert === kind ? null : kind }))
  return true
})

export function toggleList(type: NodeType, task = false): Command {
  return fromInside((state, dispatch, view) => {
    const list = ancestor(state.selection.$from, isList)
    if (!list) {
      return wrapInList(type)(state, dispatch && ((tr: Transaction) => {
        if (task) {
          tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, pos) => {
            if (node.type === n.list_item && node.attrs.checked === null) tr.setNodeMarkup(pos, null, { checked: false })
          })
        }
        dispatch(tr)
      }), view)
    }
    const isTask = list.node.child(0).attrs.checked !== null
    if (list.node.type === type && isTask === task) return liftItem(state, dispatch)
    if (dispatch) {
      const tr = state.tr.setNodeMarkup(list.pos, type, { tight: list.node.attrs.tight })
      list.node.forEach((item, offset) => {
        const checked = task ? item.attrs.checked ?? false : null
        if (item.attrs.checked !== checked) tr.setNodeMarkup(list.pos + 1 + offset, null, { checked })
      })
      dispatch(tr)
    }
    return true
  })
}

export const setTask = (value: boolean | 'toggle'): Command => (state, dispatch) => {
  const tr = state.tr
  const seen = new Set<number>()
  const li = ancestor(state.selection.$from, (x) => x.type === n.list_item)
  if (li && li.node.attrs.checked !== null) seen.add(li.pos)
  if (!state.selection.empty) state.doc.nodesBetween(state.selection.from, state.selection.to, (x, pos) => { if (x.type === n.list_item && x.attrs.checked !== null) seen.add(pos) })
  if (!seen.size) return false
  for (const pos of seen) tr.setNodeMarkup(pos, null, { checked: value === 'toggle' ? !state.doc.nodeAt(pos)!.attrs.checked : value })
  dispatch?.(tr)
  return true
}

export const indentList = (state: EditorState, dispatch?: (tr: Transaction) => void) => sinkListItem(n.list_item)(state, dispatch)
export const outdentList = (state: EditorState, dispatch?: (tr: Transaction) => void) => liftItem(state, dispatch)

/** Inserts a block at the caret: replaces an empty paragraph, otherwise goes after the current block. */
export function insertBlock(node: PMNode, caret: 'inside' | 'after' = 'inside'): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection
    const cell = ancestor($from, (x) => x.type === n.table)
    let from: number
    let to: number
    if (cell) from = to = cell.pos + cell.node.nodeSize
    else if ($from.depth && $from.parent.type === n.paragraph && !$from.parent.content.size) { from = $from.before(); to = $from.after() }
    else from = to = $to.depth ? $to.after() : $to.pos
    if (!dispatch) return true
    const tr = state.tr.replaceWith(from, to, node)
    const end = from + node.nodeSize
    if (caret === 'after') {
      if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, n.paragraph.create())
      tr.setSelection(Selection.near(tr.doc.resolve(end + 1), 1))
    } else tr.setSelection(Selection.near(tr.doc.resolve(from + 1), 1))
    dispatch(tr.scrollIntoView())
    return true
  }
}

const serializer = new Serializer()
/** Converts the selected paragraphs into one source block, or inserts an empty one. */
export const insertSource = (type: NodeType, attrs: Record<string, unknown> | null = null): Command => (state, dispatch, view) => {
  const { $from, $to, empty } = state.selection
  if (isSourceBlock($from.parent)) return $from.parent.type === type ? toParagraph(state, dispatch, view) : false
  if (empty || ancestor($from, (x) => x.type === n.table)) return insertBlock(type.create(attrs))(state, dispatch, view)
  let range = $from.blockRange($to)
  if (!range) return false
  // Items are nothing without their list.
  if (range.parent.type.isInGroup('list')) range = state.doc.resolve(range.$from.before(range.depth)).blockRange(state.doc.resolve(range.$from.after(range.depth))) ?? range
  const lines: string[] = []
  for (let i = range.startIndex; i < range.endIndex; i++) {
    const child = range.parent.child(i)
    lines.push(child.type === n.paragraph || isSourceBlock(child) ? child.textContent : serializer.block(child))
  }
  const tr = state.tr.replaceWith(range.start, range.end, type.create(attrs, textNodes(lines.join('\n'))))
  dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(range.start + 1))).scrollIntoView())
  return true
}

/** A diagram to begin with, below the place of the caret. */
export const insertDiagram = (kind: string, own?: string): Command => (state, dispatch, view) => {
  const [lang, code] = own === undefined ? starters()[kind] ?? starters().wave : [kind, own]
  return insertBlock(n.fence.create({ lang }, textNodes(code)))(state, dispatch, view)
}

/** Leads to the caption of a diagram: the line below it, which is put there with its number if there is none. `at`: where the diagram is, if not at the caret. */
export const diagramCaption = (at?: number): Command => (state, dispatch) => {
  const { $head } = state.selection
  const figures = figuresIn(state)
  const caret = $head.depth ? $head.before() : -1
  const pos = at ?? figures.list.find((x) => x.line?.pos === caret)?.pos ?? caret
  const node = pos < 0 ? null : state.doc.nodeAt(pos)
  if (node?.type !== n.fence || !DIAGRAMS.has(langOf(node.attrs.lang))) return false
  if (!dispatch) return true
  const { tr } = state
  const line = figures.list.find((x) => x.pos === pos)?.line
  let end = line ? line.pos + state.doc.nodeAt(line.pos)!.nodeSize : pos + node.nodeSize
  if (!line) {
    const text = textNodes(lineFor(state.doc, figures, pos))
    const next = state.doc.resolve(end).nodeAfter
    if (next?.type === n.paragraph && !next.content.size) tr.insert(end + 1, text)
    else tr.insert(end, n.paragraph.create(null, text))
    end += tr.doc.nodeAt(end)!.nodeSize
  }
  dispatch(tr.setSelection(TextSelection.create(tr.doc, end - 1)).scrollIntoView())
  return true
}

/** Leads to the title of a table: the line above it, which is put there with its number if there is none. */
export const tableTitle = (at?: number): Command => (state, dispatch) => {
  const { $head } = state.selection
  const tables = tablesIn(state)
  const caret = $head.depth ? $head.before() : -1
  const pos = at ?? ancestor($head, (x) => x.type === n.table)?.pos ?? tables.list.find((x) => x.line?.pos === caret)?.pos ?? -1
  if (pos < 0 || state.doc.nodeAt(pos)?.type !== n.table) return false
  if (!dispatch) return true
  const { tr } = state
  const line = tables.list.find((x) => x.pos === pos)?.line
  const before = state.doc.resolve(pos).nodeBefore
  let end = line ? line.pos + state.doc.nodeAt(line.pos)!.nodeSize : pos
  if (!line) {
    const text = textNodes(titleFor(state.doc, tables, pos))
    if (before?.type === n.paragraph && !before.content.size) tr.insert(pos - 1, text)
    else tr.insert(pos, n.paragraph.create(null, text))
    end = tr.mapping.map(pos, 1)
  }
  dispatch(tr.setSelection(TextSelection.create(tr.doc, end - 1)).scrollIntoView())
  return true
}

export function makeTable(rows: number, cols: number, header: string[] = []): PMNode {
  const cell = (type: NodeType, text = '') => type.create(null, n.cell_text.create(null, textNodes(text)))
  return n.table.create(null, Array.from({ length: rows }, (_, r) =>
    n.table_row.create(null, Array.from({ length: cols }, (_c, c) => (r === 0 ? cell(n.table_header, header[c]) : cell(n.table_cell))))))
}

export const insertFrontMatter: Command = (state, dispatch) => {
  const first = state.doc.firstChild!
  const tr = state.tr
  if (first.type !== n.front_matter) tr.insert(0, n.front_matter.create())
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, 1)).scrollIntoView())
  return true
}

export const insertFootnote: Command = (state, dispatch) => {
  const { $from } = state.selection
  if (!hasInline($from.parent)) return false
  const used = new Set<string>()
  state.doc.descendants((x) => { if (x.type === n.footnote_def) used.add(x.attrs.label) })
  let id = 1
  while (used.has(String(id)) || state.doc.textContent.includes(`[^${id}]`)) id++
  const tr = state.tr.insertText(`[^${id}]`, state.selection.to)
  const end = tr.doc.content.size
  tr.insert(end, n.footnote_def.create({ label: String(id) }, n.paragraph.create()))
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView())
  return true
}

export const insertParagraph = (side: -1 | 1): Command => (state, dispatch) => {
  const { $from } = state.selection
  if (!$from.depth) return false
  const t = ancestor($from, (x) => x.type === n.table)
  const pos = t ? (side < 0 ? t.pos : t.pos + t.node.nodeSize) : side < 0 ? $from.before() : $from.after()
  if (side < 0 && $from.parent.type === n.front_matter) return false
  const tr = state.tr.insert(pos, n.paragraph.create())
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
  return true
}

/** Moving a row or column rebuilds the table, which would leave the caret behind it: puts it back into its cell. */
const keepCaret = (cmd: Command, down: number, right: number): Command => (state, dispatch, view) => {
  const { top, left, map, tableStart } = selectedRect(state)
  const offset = state.selection instanceof TextSelection ? state.selection.$head.parentOffset : 0
  return cmd(state, dispatch && ((tr) => {
    const cell = TableMap.get(tr.doc.nodeAt(tableStart - 1)!).map[(top + down) * map.width + left + right]
    dispatch(tr.setSelection(TextSelection.create(tr.doc, tableStart + cell + 2 + offset)).scrollIntoView())
  }), view)
}

/** Moves the current table row, list item, or block past its neighbour. */
export const moveBlock = (dir: -1 | 1): Command => (state, dispatch, view) => {
  if (inOneTable(state)) {
    const { top, map } = selectedRect(state)
    const to = top + dir
    return to >= 0 && to < map.height && keepCaret(fixHeader(moveTableRow({ from: top, to, select: false })), dir, 0)(state, dispatch, view)
  }
  const { $from, $to } = state.selection
  // The blocks to move are children `first` to `last` of the node at depth `at`.
  let at: number
  let last: number
  if (state.selection instanceof NodeSelection || !$from.sameParent($to)) {
    at = $from.sharedDepth($to.pos)
    last = state.selection instanceof NodeSelection ? $from.index(at) : $to.index(at)
    // From the first line of a list item on, the whole item moves.
    while (at && $from.node(at).type === n.list_item && $from.index(at) === 0) { at--; last = $from.index(at) }
  } else {
    if (!$from.depth) return false
    const item = ancestor($from, (x) => x.type === n.list_item)
    at = (item && $from.node(item.depth).child(0) === $from.node(Math.min(item.depth + 1, $from.depth)) ? item.depth : $from.depth) - 1
    last = $from.index(at)
  }
  // All that is aligned moves together with what aligns it.
  while (at && $from.node(at).type === n.aligned && $from.index(at) === 0 && last === $from.node(at).childCount - 1) { at--; last = $from.index(at) }
  const parent = $from.node(at)
  const first = $from.index(at)
  const other = dir < 0 ? first - 1 : last + 1
  if (other < 0 || other >= parent.childCount || parent.child(other).type === n.front_matter || parent.child(first).type === n.front_matter) return false
  const nodes = parent.children.slice(first, last + 1)
  const size = nodes.reduce((sum, x) => sum + x.nodeSize, 0)
  const neighbour = parent.child(other)
  const start = $from.posAtIndex(first, at)
  const from = dir < 0 ? start - neighbour.nodeSize : start
  const tr = state.tr.replaceWith(from, from + size + neighbour.nodeSize, Fragment.from(dir < 0 ? [...nodes, neighbour] : [neighbour, ...nodes]))
  const shift = dir * neighbour.nodeSize
  const { anchor, head } = state.selection
  dispatch?.(tr.setSelection(state.selection instanceof NodeSelection ? NodeSelection.create(tr.doc, state.selection.from + shift) : TextSelection.create(tr.doc, anchor + shift, head + shift)).scrollIntoView())
  return true
}

/** Markdown tables have exactly one header row, and one alignment per column (`aligns`); restore that after rows are added, moved or removed. */
function normalizeHeader(tr: Transaction, tablePos: number, aligns: (string | null)[]): Transaction {
  const table = tr.doc.nodeAt(tablePos)
  if (table?.type !== n.table) return tr
  table.forEach((row, rowOffset, r) => row.forEach((cell, cellOffset, c) => {
    const want = r === 0 ? n.table_header : n.table_cell
    const align = aligns[c] ?? null
    if (cell.type !== want || cell.attrs.align !== align) tr.setNodeMarkup(tablePos + 2 + rowOffset + cellOffset, want, { ...cell.attrs, align })
  }))
  return tr
}
const fixHeader = (cmd: Command): Command => (state, dispatch, view) => {
  const t = ancestor(state.selection.$from, (x) => x.type === n.table)
  return cmd(state, dispatch && t ? (tr) => dispatch(normalizeHeader(tr, tr.mapping.map(t.pos, -1), columnAligns(t.node))) : dispatch, view)
}
const columnAligns = (table: PMNode): (string | null)[] => table.child(0).children.map((c) => c.attrs.align)
/** Runs `change`, which puts cells from elsewhere into the table around the caret, and keeps that table's header and alignment. */
export function changeCells(view: EditorView, change: () => boolean): boolean {
  const before = ancestor(view.state.selection.$from, (x) => x.type === n.table)
  if (!before || !change()) return false
  const table = view.state.doc.nodeAt(before.pos)
  if (table?.type !== n.table) return true
  // Columns that were not there before keep the alignment they came with.
  const tr = normalizeHeader(view.state.tr, before.pos, columnAligns(table).map((own, i) => (i < before.node.child(0).childCount ? columnAligns(before.node)[i] : own)))
  // Undone together with the change it belongs to.
  if (tr.docChanged) view.dispatch(tr.setMeta('appendedTransaction', view.state.tr))
  return true
}

export const table = {
  rowAbove: fixHeader(addRowBefore),
  rowBelow: fixHeader(addRowAfter),
  colBefore: withColumnAlign(addColumnBefore),
  colAfter: withColumnAlign(addColumnAfter),
  deleteRow: fixHeader(((state, dispatch) => {
    if (!inOneTable(state)) return false
    // Removing every row would leave an invalid table, so drop the table instead.
    const { map, top, bottom } = selectedRect(state)
    return bottom - top >= map.height || map.height === 1 ? deleteTable(state, dispatch) : deleteRow(state, dispatch)
  }) as Command),
  deleteCol: ((state, dispatch) => {
    if (!inOneTable(state)) return false
    const { map, left, right } = selectedRect(state)
    return right - left >= map.width ? deleteTable(state, dispatch) : deleteColumn(state, dispatch)
  }) as Command,
  delete: ((state, dispatch) => deleteTable(state, dispatch)) as Command,
  moveCol: (dir: -1 | 1): Command => (state, dispatch, view) => {
    if (!inOneTable(state)) return false
    const { left, map } = selectedRect(state)
    return left + dir >= 0 && left + dir < map.width && keepCaret(moveTableColumn({ from: left, to: left + dir, select: false }), 0, dir)(state, dispatch, view)
  },
  moveRow: (from: number, to: number, pos: number): Command => (state, dispatch, view) =>
    fixHeader(moveTableRow({ from, to, pos }))(state, dispatch, view),
  align: (value: 'left' | 'center' | 'right'): Command => (state, dispatch) => {
    if (!inOneTable(state)) return false
    const { map, table: node, tableStart, left, right } = selectedRect(state)
    const tr = state.tr
    const current = node.nodeAt(map.map[left])!.attrs.align
    for (let r = 0; r < map.height; r++) {
      for (let c = left; c < right; c++) {
        const pos = map.map[r * map.width + c]
        tr.setNodeMarkup(tableStart + pos, null, { ...node.nodeAt(pos)!.attrs, align: current === value ? null : value })
      }
    }
    dispatch?.(tr)
    return true
  },
  /** Grows or shrinks to the given size, keeping existing cells. */
  resize: (rows: number, cols: number): Command => (state, dispatch) => {
    const t = ancestor(state.selection.$from, (x) => x.type === n.table)
    if (!t) return false
    const fresh = makeTable(rows, cols)
    const kept = n.table.create(null, fresh.children.map((row, r) => n.table_row.create(null, row.children.map((cell, c) => {
      const old = r < t.node.childCount && c < t.node.child(r).childCount ? t.node.child(r).child(c) : null
      const align = c < t.node.child(0).childCount ? t.node.child(0).child(c).attrs.align : null
      return old ?? cell.type.create({ ...cell.attrs, align }, cell.content)
    }))))
    const tr = state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, kept)
    dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(t.pos + 1), 1)))
    return true
  }
}

/** New columns must not inherit a neighbour's alignment half-way: keep whole columns consistent. */
function withColumnAlign(cmd: Command): Command {
  return (state, dispatch, view) => cmd(state, dispatch && ((tr) => {
    const t = ancestor(tr.selection.$from, (x) => x.type === n.table)
    if (t) {
      const map = TableMap.get(t.node)
      for (let c = 0; c < map.width; c++) {
        const align = t.node.nodeAt(map.map[c])!.attrs.align
        for (let r = 1; r < map.height; r++) {
          const pos = map.map[r * map.width + c]
          const cell = t.node.nodeAt(pos)!
          if (cell.attrs.align !== align) tr.setNodeMarkup(t.pos + 1 + pos, null, { ...cell.attrs, align })
        }
      }
    }
    dispatch(tr)
  }), view)
}

/** Enter in a table: next row, or leave the table from the last one. */
export const tableEnter: Command = (state, dispatch) => {
  if (!inOneTable(state) || state.selection instanceof CellSelection) return false
  const { map, table: node, tableStart, top, left } = selectedRect(state)
  const tr = state.tr
  if (top + 1 < map.height) {
    tr.setSelection(Selection.near(tr.doc.resolve(tableStart + map.map[(top + 1) * map.width + left] + 1), 1))
  } else {
    const end = tableStart - 1 + node.nodeSize
    if (tr.doc.resolve(end).nodeAfter?.type !== n.paragraph) tr.insert(end, n.paragraph.create())
    tr.setSelection(TextSelection.create(tr.doc, end + 1))
  }
  dispatch?.(tr.scrollIntoView())
  return true
}

/** Takes an item out of its list. The numbers of those behind it go on where the ones before it end. */
export const liftItem: Command = (state, dispatch) => liftListItem(n.list_item)(state, dispatch && ((tr) => {
  const list = ancestor(state.selection.$from, (x) => x.type === n.ordered_list)
  if (list) {
    // What was behind them is a list of its own now, unless it hangs on the item or has none before it.
    const before = tr.doc.nodeAt(list.pos)
    const behind = tr.mapping.map(list.pos + list.node.nodeSize, -1)
    const after = tr.doc.resolve(behind).nodeBefore
    if (before?.type === n.ordered_list && after?.type === n.ordered_list && behind - after.nodeSize > list.pos && tr.doc.resolve(behind).sameParent(tr.doc.resolve(list.pos))) tr.setNodeAttribute(behind - after.nodeSize, 'start', before.attrs.start + before.childCount)
  }
  dispatch(tr)
}))

const selectRange = (from: number, to: number): Command => (state, dispatch) => { dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, from, to))); return true }

/** With a single textblock, a text selection lets typing `*` and friends wrap it. */
export const selectAll: Command = (state, dispatch) => {
  const only = state.doc.childCount === 1 && hasInline(state.doc.firstChild!)
  dispatch?.(state.tr.setSelection(only ? TextSelection.create(state.doc, 1, 1 + state.doc.firstChild!.content.size) : new AllSelection(state.doc)))
  return true
}
export const selectLine: Command = (state, dispatch, view) => {
  const { $from, $to } = state.selection
  if (inOneTable(state)) {
    const { map, tableStart, top } = selectedRect(state)
    const a = state.doc.resolve(tableStart + map.map[top * map.width])
    const b = state.doc.resolve(tableStart + map.map[top * map.width + map.width - 1])
    dispatch?.(state.tr.setSelection(new CellSelection(a, b)))
    return true
  }
  if (!$from.sameParent($to) || !$from.parent.isTextblock) return false
  const text = $from.parent.textContent
  const from = text.lastIndexOf('\n', $from.parentOffset - 1) + 1
  const end = text.indexOf('\n', $to.parentOffset)
  return selectRange($from.start() + from, $from.start() + (end < 0 ? text.length : end))(state, dispatch, view)
}
export const selectWord: Command = (state, dispatch, view) => {
  const { $from } = state.selection
  if (!$from.parent.isTextblock) return false
  const w = wordAt($from.parent.textContent, $from.parentOffset)
  return !!w && selectRange($from.start() + w.from, $from.start() + w.to)(state, dispatch, view)
}
export const selectScope = (ctx: LiveContext): Command => (state, dispatch, view) => {
  const at = inlineContext(state, ctx)
  const path = at ? nodesAt(at.tree, at.from, at.to) : []
  // Repeating the command widens the selection one level at a time.
  const next = path.find((x) => x.from < at!.from || x.to > at!.to)
  if (next) {
    const inner = next.openEnd < at!.from || next.closeStart > at!.to
    return selectRange(at!.start + (inner ? next.openEnd : next.from), at!.start + (inner ? next.closeStart : next.to))(state, dispatch, view)
  }
  const { $from } = state.selection
  return $from.parent.isTextblock && selectRange($from.start(), $from.end())(state, dispatch, view)
}
/** Deletes what is selected. Of a chapter that goes as a whole no empty heading stays behind. */
export const deleteSelected: Command = (state, dispatch) => {
  const { selection } = state
  if (selection.empty) return false
  const tr = state.tr.deleteSelection()
  const { $from } = tr.selection
  if (selection instanceof TextSelection && !selection.$from.sameParent(selection.$to) && $from.parent.type === n.heading && !$from.parent.content.size) tr.setNodeMarkup($from.before(), n.paragraph)
  dispatch?.(tr.scrollIntoView())
  return true
}
/** Runs a selecting command, then deletes what it selected. */
export const deleteAfter = (select: Command): Command => (state, dispatch, view) => {
  let picked: Transaction | null = null
  if (!select(state, (tr) => { picked = tr }, view) || !picked) return false
  dispatch?.((picked as Transaction).deleteSelection())
  return true
}
export const deleteBlock: Command = (state, dispatch) => {
  const { $from } = state.selection
  if (!$from.depth) return false
  // What holds nothing else goes with it.
  let depth = ancestor($from, (x) => x.type === n.table)?.depth ?? $from.depth
  while (depth > 1 && $from.node(depth - 1).childCount === 1) depth--
  const tr = state.tr
  if (depth === 1 && state.doc.childCount === 1) tr.replaceWith(0, state.doc.content.size, n.paragraph.create())
  else tr.delete($from.before(depth), $from.after(depth))
  dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tr.mapping.map($from.before(depth)), tr.doc.content.size)))).scrollIntoView())
  return true
}

const CLOSABLE = new Set<InlineType>(['strong', 'em', 'del', 'mark', 'sub', 'sup', 'code', 'html'])

/** Enter inside `**bo|ld**` closes the span on this line and reopens it on the next. */
export const splitInline = (ctx: LiveContext): Command => (state, dispatch) => {
  const at = inlineContext(state, ctx)
  if (!at || at.from !== at.to || at.node.type === n.cell_text || !dispatch) return false
  let pos = at.from
  const path = nodesAt(at.tree, pos).filter((x) => CLOSABLE.has(x.type) && x.from < pos && pos < x.to)
  if (!path.length) return false
  const outer = path.at(-1)!
  if (path.some((x) => pos >= x.closeStart)) pos = outer.to
  else if (path.some((x) => pos <= x.openEnd)) pos = outer.from
  const tr = state.tr
  if (pos > outer.from && pos < outer.to) {
    const closers = path.map((x) => at.text.slice(x.closeStart, x.to)).join('')
    const openers = [...path].reverse().map((x) => at.text.slice(x.from, x.openEnd)).join('')
    tr.insertText(closers + openers, at.start + pos)
    pos += closers.length
    const { $from } = state.selection
    const item = $from.depth > 1 && $from.node(-1).type === n.list_item ? $from.node(-1) : null
    tr.split(at.start + pos, item ? 2 : 1, item ? [{ type: n.list_item, attrs: { checked: item.attrs.checked === null ? null : false } }] : undefined)
    dispatch(tr.setSelection(TextSelection.create(tr.doc, at.start + pos + (item ? 4 : 2) + openers.length)).scrollIntoView())
    return true
  }
  // At a span's edge: step outside the markers, then let the normal Enter handling run.
  dispatch(tr.setSelection(TextSelection.create(tr.doc, at.start + pos)))
  return false
}

/** The image at a position of a text. */
export const imageAt = (nodes: InlineNode[], pos: number): InlineNode | undefined => nodesAt(nodes, pos).find((x) => x.type === 'image' || (x.type === 'htmltag' && x.value === 'img'))

/** Rewrites the image span at the caret through `fn`. */
export function editImage(ctx: LiveContext, fn: (src: Img) => string | null): Command {
  return (state, dispatch) => {
    const $p = state.selection.$from
    if (!hasInline($p.parent)) return false
    const text = $p.parent.textContent
    const hit = imageAt(treeAt(state, $p.parent, ctx), $p.parentOffset)
    if (!hit) return false
    const img = imageOf(text, hit)!
    const next = fn(img)
    if (next === null || next === img.raw) return next !== null
    if (dispatch) {
      const from = $p.start() + hit.from
      const tr = state.tr
      if (next) tr.replaceWith(from, $p.start() + hit.to, schema.text(next))
      else tr.delete(from, $p.start() + hit.to)
      dispatch(tr.setSelection(TextSelection.create(tr.doc, from + next.length)))
    }
    return true
  }
}
