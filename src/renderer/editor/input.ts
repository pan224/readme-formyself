/** Typing behaviour: input rules, Enter/Backspace/Tab/arrow handling and auto-pairing. */
import { baseKeymap, chainCommands, createParagraphNear, joinBackward, lift, liftEmptyBlock, setBlockType, splitBlock } from 'prosemirror-commands'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { Node as PMNode } from 'prosemirror-model'
import { sinkListItem, splitListItem } from 'prosemirror-schema-list'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { goToNextCell, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { ancestor, deleteSelected, insertBlock, liftItem, makeTable, splitInline, table, tableEnter } from './commands'
import type { InlineNode } from './inline'
import { treeAt, type LiveContext } from './live'
import { leaveRemark } from './margin'
import { inComment, remarkOf } from './remarks'
import { liveKey } from './live-key'
import { alertMarker, parseMarkdown } from './parse'
import { hasInline, isSourceBlock, n, schema, textNodes } from './schema'
import type { Settings } from '../../shared/types'

type S = () => Settings

export function markdownInputRules(): Plugin {
  const task = new InputRule(/^\[([ xX]?)\]\s$/, (state, m, start, end) => {
    const li = ancestor(state.doc.resolve(start), (x) => x.type === n.list_item)
    if (!li || state.doc.resolve(start).parent !== li.node.firstChild || li.node.attrs.checked !== null) return null
    return state.tr.delete(start, end).setNodeMarkup(li.pos, null, { checked: /x/i.test(m[1]) })
  })
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,6})\s$/, n.heading, (m) => ({ level: m[1].length })),
      wrappingInputRule(/^\s*>\s$/, n.blockquote),
      wrappingInputRule(/^\s*([-+*])\s$/, n.bullet_list, (m) => ({ marker: m[1] }), (m, node) => node.attrs.marker === m[1] || node.attrs.marker === null),
      wrappingInputRule(/^\s*(\d{1,9})([.)])\s$/, n.ordered_list, (m) => ({ start: +m[1], marker: m[2] }), (m, node) => node.childCount + node.attrs.start === +m[1]),
      task
    ]
  })
}

/** A formula written on one line, as `parse.ts` reads it. */
const FORMULA_LINE = /^\$\$((?:(?!\$\$).)+)\$\$\s*$/
/** It becomes a block once the caret has left it, as it would when the file is opened again: until then it had no number and nothing followed. */
export const formulaLines = (): Plugin => new Plugin({
  appendTransaction(trs, old, state) {
    const { $from } = old.selection
    if ($from.parent.type !== n.paragraph || !$from.depth || trs.some((tr) => tr.getMeta('history$'))) return null
    const tex = FORMULA_LINE.exec($from.parent.textContent)?.[1].trim()
    if (!tex) return null
    const pos = trs.reduce((at, tr) => tr.mapping.map(at), $from.before())
    const node = state.doc.nodeAt(pos)
    const { from, to } = state.selection
    if (node !== $from.parent || from < pos + node.nodeSize && to > pos) return null
    return state.tr.replaceWith(pos, pos + node.nodeSize, n.math_block.create(null, schema.text(tex)))
  }
})

/** Block syntax completed by Enter: fences, math, rules, tables, HTML, definitions, TOC. */
const enterBlock: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type !== n.paragraph || $from.parentOffset < $from.parent.content.size) {
    // Auto-pairing leaves closers after the caret: "$$|$$".
    if (!(empty && $from.parent.type === n.paragraph && $from.parent.textContent === '$$$$')) return false
  }
  const text = $from.parent.textContent
  const replace = (node: PMNode, caret: 'inside' | 'after' = 'inside') => {
    if (dispatch) {
      const tr = state.tr.delete($from.start(), $from.end())
      insertBlock(node, caret)(state.apply(tr), (t) => { for (const s of t.steps) tr.step(s); tr.setSelection(Selection.fromJSON(tr.doc, t.selection.toJSON())); dispatch(tr.scrollIntoView()) }, view)
    }
    return true
  }
  let m = /^(`{3,}|~{3,})[^\S\n]*([^`\n]*)$/.exec(text)
  if (m) return replace(n.fence.create({ lang: m[2].trim(), marker: m[1] }))
  if (text === '$$' || text === '$$$$') return replace(n.math_block.create())
  const tex = FORMULA_LINE.exec(text)?.[1].trim()
  if (tex) return replace(n.math_block.create(null, schema.text(tex)), 'after')
  const quote = $from.node(-1)
  const alert = quote.type === n.blockquote && $from.index(-1) === 0 && !quote.attrs.alert && alertMarker(text)
  if (alert) {
    dispatch?.(state.tr.delete($from.start(), $from.end()).setNodeMarkup($from.before(-1), null, { alert: alert.kind }))
    return true
  }
  const top = $from.depth === 1
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(text.replace(/\s/g, ''))) {
    return top && $from.index(0) === 0 && /^-/.test(text) ? replace(n.front_matter.create()) : replace(n.hr.create(), 'after')
  }
  if (/^\[toc\]$/i.test(text)) return replace(n.toc.create(), 'after')
  if (top && /^\|.+\|\s*$/.test(text)) {
    const cells = text.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim())
    if (!cells.every((c) => /^:?-*:?$/.test(c)) || cells.every((c) => !c)) {
      if (dispatch) {
        const node = makeTable(2, cells.length, cells)
        const tr = state.tr.replaceWith($from.before(), $from.after(), node)
        const firstBody = $from.before() + 1 + node.child(0).nodeSize + 1
        dispatch(tr.setSelection(Selection.near(tr.doc.resolve(firstBody + 1), 1)).scrollIntoView())
      }
      return true
    }
  }
  if (top && !text.includes('\n')) {
    m = /^<(address|article|aside|audio|center|details|div|dl|fieldset|figure|footer|form|h[1-6]|header|iframe|main|nav|ol|p|section|summary|table|ul|video)\b[^>]*>.*$/i.exec(text)
    if (m) {
      const tr = state.tr.replaceWith($from.before(), $from.after(), n.html_block.create(null, textNodes(text + '\n')))
      dispatch?.(tr.setSelection(TextSelection.create(tr.doc, $from.start() + text.length + 1)).scrollIntoView())
      return true
    }
    if (/^\[[^\]]+\]:\s*\S/.test(text)) {
      const parsed = parseMarkdown(text).doc
      if (parsed.child(0).type === n.link_def || parsed.child(0).type === n.footnote_def) return replace(parsed.child(0), 'after')
    }
  }
  return false
}

const headingBackspace: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parentOffset > 0) return false
  if ($from.parent.type === n.heading) return setBlockType(n.paragraph)(state, dispatch, view)
  const li = ancestor($from, (x) => x.type === n.list_item)
  if (li && $from.depth === li.depth + 1 && $from.index(li.depth) === 0) {
    if (li.node.attrs.checked !== null) { dispatch?.(state.tr.setNodeMarkup(li.pos, null, { checked: null })); return true }
    return liftItem(state, dispatch)
  }
  // Joining into a source block or table would swallow the text; move the caret there instead.
  if ($from.depth) {
    const before = state.doc.resolve($from.before()).nodeBefore
    if (before && (isSourceBlock(before) || before.type === n.table || before.type === n.footnote_def)) {
      if (before.type === n.front_matter && !$from.parent.content.size) return true
      const tr = state.tr
      if (!$from.parent.content.size) tr.delete($from.before(), $from.after())
      dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve($from.before() - 1), -1)).scrollIntoView())
      return true
    }
    if (before && before.isAtom && before.isBlock) {
      dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $from.before() - before.nodeSize)))
      return true
    }
  }
  return false
}

/** Delete at the end of a paragraph above a source block or table: the same, the other way round. */
const deleteForward: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || !$from.depth || !hasInline($from.parent) || $from.parent.type === n.cell_text || $from.parentOffset < $from.parent.content.size) return false
  const after = state.doc.resolve($from.after()).nodeAfter
  if (!after || !(isSourceBlock(after) || after.type === n.table)) return false
  const tr = state.tr
  if (!$from.parent.content.size) tr.delete($from.before(), $from.after())
  dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map($from.after()) + 1), 1)).scrollIntoView())
  return true
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const wordsOf = new Intl.Segmenter(undefined, { granularity: 'word' })
const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u20e3\ufe00-\ufe0f]/u

/** How many letters go at a press of Backspace at the end of `text`, or of Delete at its beginning. As in a browser, marks on a letter go one by one backwards. */
export function strokeLength(text: string, back: boolean, word: boolean): number {
  if (!word) {
    const [near] = back ? [...graphemes.segment(text.slice(-64))].slice(-1) : graphemes.segment(text.slice(0, 64))
    return !back || PICTURE.test(near.segment) ? near.segment.length : [...near.segment].at(-1)!.length
  }
  const all = [...wordsOf.segment(back ? text.slice(-500) : text.slice(0, 500))].map((x) => x.segment)
  if (back) all.reverse()
  if (all[0].startsWith('\n')) return 1
  const space = (s: string | undefined) => !!s && /^[^\S\n]+$/.test(s)
  let count = 0
  let i = 0
  const take = () => { count += all[i++].length }
  // Backwards the blanks between go with the word before them, forwards with the one in front.
  if (back) while (space(all[i])) take()
  if (all[i] && !space(all[i]) && all[i] !== '\n') {
    const sign = /^[\p{P}\p{S}]+$/u
    const first = all[i]
    take()
    if (sign.test(first)) while (all[i] === first) take()
  }
  if (!back) while (space(all[i])) take()
  return count
}

/**
 * Deletes a letter or word within a text. The browser cannot be left to it: when nothing but this letter stands beside
 * hidden signs, it takes them along, and with those of a link its address.
 */
const erase = (ctx: LiveContext, back: boolean, word: boolean): Command => (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || !(state.selection instanceof TextSelection) || !hasInline($from.parent)) return false
  const text = $from.parent.textContent
  const rest = back ? text.slice(0, $from.parentOffset) : text.slice($from.parentOffset)
  if (!rest) return false
  let length = strokeLength(rest, back, word)
  if (word && back) {
    // The word before the blanks may end in hidden signs. Beside them the caret shows them, so that the next press takes what can be seen.
    const blanks = /[^\S\n]*$/.exec(rest)![0].length
    const ends = (list: InlineNode[]): boolean => list.some((x) => x.to === rest.length - blanks || ends(x.children))
    if (blanks && ends(treeAt(state, $from.parent, ctx))) length = blanks
  }
  dispatch?.((back ? state.tr.delete($from.pos - length, $from.pos) : state.tr.delete($from.pos, $from.pos + length)).scrollIntoView())
  return true
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '“': '”', '‘': '’', '「': '」', '『': '』', '【': '】', '《': '》', '（': '）' }
const MD_PAIRS = new Set(['*', '_', '`', '$', '~', '=', '^'])
/** These only wrap a selection; typing one never inserts a partner. */
const WRAP_ONLY = new Set(['~', '=', '^'])

const deletePair = (ctx: LiveContext): Command => (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || !hasInline($from.parent) || !$from.parentOffset) return false
  const text = $from.parent.textContent
  const a = text[$from.parentOffset - 1]
  if (text[$from.parentOffset] !== (PAIRS[a] ?? (MD_PAIRS.has(a) && !WRAP_ONLY.has(a) ? a : undefined)) || !text[$from.parentOffset]) return false
  // Between the two stars that open **bold** the second is no partner of the first.
  const within = (list: InlineNode[]): boolean => list.some((x) => (x.from < $from.parentOffset && $from.parentOffset < x.openEnd) || (x.closeStart < $from.parentOffset && $from.parentOffset < x.to) || within(x.children))
  if (MD_PAIRS.has(a) && within(treeAt(state, $from.parent, ctx))) return false
  dispatch?.(state.tr.delete($from.pos - 1, $from.pos + 1))
  return true
}

/** Caret position inside a pair that the last keystroke added, or null. */
const freshPair = new PluginKey<number | null>('freshPair')

export function autoPair(settings: S): Plugin {
  return new Plugin({
    key: freshPair,
    state: { init: () => null, apply: (tr): number | null => tr.getMeta(freshPair) ?? null },
    props: {
      handleTextInput(view, from, to, ch) {
        const { state } = view
        const $from = state.doc.resolve(from)
        if (ch.length !== 1 || view.composing || !hasInline($from.parent)) return false
        const s = settings()
        const bracket = s.autoPairBrackets ? PAIRS[ch] : undefined
        const markdown = s.autoPairMarkdown && MD_PAIRS.has(ch) &&
          (ch !== '$' || s.inlineMath) && (ch !== '=' || s.highlight) && (ch !== '^' || s.superscript)
        const text = $from.parent.textContent
        const at = $from.parentOffset
        const prev = text[at - 1] ?? ''
        const next = text[at] ?? ''
        const closing = s.autoPairBrackets && Object.values(PAIRS).includes(ch)
        // "2 * 3" and "$5": what follows shows that no formatting was meant, so the added partner goes.
        if (from === to && freshPair.getState(state) === from && MD_PAIRS.has(prev) && text[at - 2] !== prev && (ch === ' ' || prev === '$' && /\d/.test(ch))) {
          const tr = state.tr.insertText(ch, from, from + 1)
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView())
          return true
        }
        if (!bracket && !markdown && !closing) return false

        if (from !== to) {
          if (!(bracket || markdown) || !$from.sameParent(state.doc.resolve(to))) return false
          const tr = state.tr.insertText(bracket ?? ch, to).insertText(ch, from)
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1, to + 1)))
          return true
        }
        const insertPair = (close: string) => {
          const tr = state.tr.insertText(ch + close, from)
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).setMeta(freshPair, from + 1).scrollIntoView())
          return true
        }
        const skip = () => { view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from + 1))); return true }

        if (markdown && !WRAP_ONLY.has(ch)) {
          if (ch === '`' && at === 2 && text === '````') {
            view.dispatch(state.tr.insertText('```', $from.start(), $from.end()))
            return true
          }
          // "*|*" + "*" grows the pair to "**|**"; any other closer is typed over.
          const before = text.slice(0, at)
          if (next === ch) {
            // In front of "*foo*" it starts something new instead of ending anything.
            if (!before.includes(ch)) return false
            // Inside "**bold*|*" the same keystroke finishes the closer, so look for an open double run.
            const doubles = text.slice(0, at - 1).split(/[^*_`$]+/).filter((run) => run === ch + ch).length
            return prev === ch && text[at - 2] !== ch && text[at + 1] !== ch && doubles % 2 === 0 ? insertPair(ch) : skip()
          }
          // A lone "*" at the start of a line is probably a list marker.
          if (ch === '*' && !text.slice(0, at).trim()) return false
          // An odd one out before the caret is what this one closes.
          if ((ch === '$' || ch === '`') && before.split(ch).length % 2 === 0) return false
          if (prev === ch || prev === '\\' || /[\p{L}\p{N}]/u.test(next) || (ch !== '`' && ch !== '$' && /[A-Za-z0-9]/.test(prev))) return false
          return insertPair(ch)
        }
        if (closing && next === ch && Object.entries(PAIRS).some(([open, close]) => close === ch && text.slice(0, at).includes(open))) return skip()
        if (bracket) {
          if (next && !/[\s)\]}>"'”’」』】》）.,;:!?，。；：！？*_`]/.test(next)) return false
          if ((ch === '"' || ch === "'") && /[\p{L}\p{N}\\]/u.test(prev)) return false
          return insertPair(bracket)
        }
        return false
      }
    }
  })
}

/** Moves the caret into an embedded CodeMirror when it is the next thing in that direction. */
const intoSource = (dir: 'left' | 'right' | 'up' | 'down'): Command => (state, dispatch, view) => {
  if (!state.selection.empty || !view?.endOfTextblock(dir)) return false
  const { $head } = state.selection
  if (!$head.depth) return false
  const side = dir === 'left' || dir === 'up' ? -1 : 1
  const next = Selection.near(state.doc.resolve(side > 0 ? $head.after() : $head.before()), side)
  if (!isSourceBlock(next.$head.parent) || next.$head.sameParent($head)) return false
  dispatch?.(state.tr.setSelection(next).scrollIntoView())
  return true
}
/** Shift with an arrow key next to a code block: selects the block as a whole and goes on behind it, where the browser would stop. */
const selectOver = (dir: 'left' | 'right' | 'up' | 'down'): Command => (state, dispatch, view) => {
  const { selection: { $anchor, $head }, doc } = state
  if (!(state.selection instanceof TextSelection) || !view || isInTable(state) || isSourceBlock($anchor.parent)) return false
  const side = dir === 'left' || dir === 'up' ? -1 : 1
  const edge = side < 0 ? $head.start() : $head.end()
  if (dir === 'left' || dir === 'right') { if ($head.pos !== edge) return false } else {
    const [here, last] = [view.coordsAtPos($head.pos), view.coordsAtPos(edge)]
    if (side < 0 ? here.top >= last.bottom : here.bottom <= last.top) return false
  }
  const beyond = ($p: typeof $head) => Selection.findFrom(doc.resolve(side < 0 ? $p.before() : $p.after()), side, true)
  let next = beyond($head)
  if (!next || !isSourceBlock(next.$head.parent)) return false
  let head = side < 0 ? next.$head.start() : next.$head.end()
  while (next && isSourceBlock(next.$head.parent)) { head = side < 0 ? next.$head.start() : next.$head.end(); next = beyond(next.$head) }
  dispatch?.(state.tr.setSelection(TextSelection.create(doc, $anchor.pos, next ? next.head : head)).scrollIntoView())
  return true
}
/** Down from the last block, when nothing editable follows a table or similar, adds a paragraph. */
const downPastEnd: Command = (state, dispatch, view) => {
  const { $head } = state.selection
  const last = state.doc.lastChild!
  if (last.type === n.paragraph || last.type === n.heading || $head.index(0) !== state.doc.childCount - 1) return false
  if (state.selection instanceof TextSelection && !view?.endOfTextblock('down')) return false
  if ($head.depth && Selection.findFrom(state.doc.resolve($head.after()), 1, true)) return false
  appendParagraph(state, dispatch)
  return true
}
export function appendParagraph(state: EditorState, dispatch?: (tr: Transaction) => void): void {
  const end = state.doc.content.size
  const tr = state.tr.insert(end, n.paragraph.create())
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView())
}

const softBreak: Command = (state, dispatch) => {
  const { $from, $to } = state.selection
  if (!hasInline($from.parent) || $from.parent.type === n.heading || !$from.sameParent($to)) return false
  // A blank line in a note would end the paragraph, and in a table the `<br/>` would be one of its words.
  const words = $from.parent.textContent
  if (inComment(words, $from.parentOffset) && ($from.parent.type === n.cell_text || /\n[ \t]*$/.test(words.slice(0, $from.parentOffset)) || /^[ \t]*\n/.test(words.slice($to.parentOffset)))) return true
  dispatch?.(state.tr.insertText($from.parent.type === n.cell_text ? '<br/>' : '\n').scrollIntoView())
  return true
}

/** What is selected goes first. If its blocks are gone altogether, the caret would be in what follows, which may be a rule without any text to split. So there is a new paragraph. */
const enterOverBlocks: Command = (state, dispatch) => {
  const { selection } = state
  if (!(selection instanceof TextSelection) || selection.$from.sameParent(selection.$to)) return false
  const tr = state.tr.deleteSelection()
  const at = tr.mapping.map(selection.to)
  const $at = tr.doc.resolve(at)
  if ((tr.selection instanceof NodeSelection ? tr.selection.from : tr.selection.$from.before()) < at || !$at.parent.canReplaceWith($at.index(), $at.index(), n.paragraph)) return false
  tr.insert(at, n.paragraph.create())
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView())
  return true
}

export function editorKeymaps(ctx: LiveContext, settings: S): Plugin[] {
  const afterSplit = chainCommands(tableEnter, leaveFootnote, splitListItem(n.list_item, { checked: null }), liftListItemIfEmpty, createParagraphNear, liftEmptyBlock, splitBlock)
  const enter: Command = (state, dispatch, view) => {
    if (ctx.remarks() && leaveRemark(ctx)(state, dispatch)) return true
    if (enterOverBlocks(state, dispatch) || enterBlock(state, dispatch, view)) return true
    // A note belongs to the words before it. In front of the others it would be the beginning of a paragraph, which makes HTML of that.
    const { $from, empty } = state.selection
    const notes = ctx.remarks() && empty && view && $from.parent.type === n.paragraph && $from.parentOffset ? /^(?:<!--(?:(?!-->)[^])*-->)+/.exec($from.parent.textContent.slice($from.parentOffset))?.[0] : null
    if (notes && remarkOf(notes) !== null) { dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.pos + notes.length))); state = view!.state }
    if (splitInline(ctx)(state, dispatch, view)) return true
    return keepTask(afterSplit)(view ? view.state : state, dispatch, view)
  }
  const tab: Command = (state, dispatch, view) => {
    if (isInTable(state)) {
      if (goToNextCell(1)(state, dispatch)) return true
      return table.rowBelow(state, dispatch, view) && !!view && goToNextCell(1)(view.state, dispatch)
    }
    if (ancestor(state.selection.$from, (x) => x.type === n.list_item)) return sinkListItem(n.list_item)(state, dispatch) || true
    // Text selected across paragraphs would be replaced.
    if (!state.selection.$from.sameParent(state.selection.$to)) return true
    if (hasInline(state.selection.$from.parent)) dispatch?.(state.tr.insertText(state.selection.$from.parentOffset ? ' '.repeat(settings().indentSize) : '\t'))
    return true
  }
  const shiftTab: Command = (state, dispatch) => goToNextCell(-1)(state, dispatch) || liftItem(state, dispatch) || true
  return [
    keymap({
      Enter: enter,
      'Shift-Enter': softBreak,
      Backspace: chainCommands(undoInputRule, deletePair(ctx), deleteText, headingBackspace, joinBackwardOutOfList, erase(ctx, true, false)),
      'Shift-Backspace': chainCommands(deleteText, headingBackspace, joinBackwardOutOfList, erase(ctx, true, false)),
      'Mod-Backspace': chainCommands(deleteText, headingBackspace, joinBackwardOutOfList, erase(ctx, true, true)),
      Delete: chainCommands(deleteText, erase(ctx, false, false), deleteForward),
      'Mod-Delete': chainCommands(deleteText, erase(ctx, false, true), deleteForward),
      Tab: tab,
      'Shift-Tab': shiftTab,
      ArrowLeft: intoSource('left'),
      ArrowRight: intoSource('right'),
      ArrowUp: intoSource('up'),
      ArrowDown: chainCommands(intoSource('down'), downPastEnd),
      'Shift-ArrowLeft': selectOver('left'),
      'Shift-ArrowRight': selectOver('right'),
      'Shift-ArrowUp': selectOver('up'),
      'Shift-ArrowDown': selectOver('down')
    }),
    keymap(baseKeymap)
  ]
}

const deleteText: Command = (state, dispatch) => state.selection instanceof TextSelection && deleteSelected(state, dispatch)

const liftListItemIfEmpty: Command = (state, dispatch) =>
  !state.selection.$from.parent.content.size && state.selection.$from.node(-1)?.type === n.list_item && liftItem(state, dispatch)

/** Enter in an empty paragraph at the end of a footnote leads out of it, as out of a list. */
const leaveFootnote: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  const note = $from.depth > 1 ? $from.node(-1) : null
  if (!empty || note?.type !== n.footnote_def || $from.parent.type !== n.paragraph || $from.parent.content.size || $from.index(-1) < note.childCount - 1) return false
  const { tr } = state
  const behind = $from.after(-1)
  tr.insert(behind, n.paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, behind + 1))
  if (note.childCount > 1) tr.delete($from.before(), $from.after())
  dispatch?.(tr.scrollIntoView())
  return true
}

/** Splitting a task item should create another (unchecked) task. */
const keepTask = (cmd: Command): Command => (state, dispatch, view) => {
  const before = ancestor(state.selection.$from, (x) => x.type === n.list_item)
  return cmd(state, dispatch && ((tr) => {
    const li = ancestor(tr.selection.$from, (x) => x.type === n.list_item)
    if (before && before.node.attrs.checked !== null && li && li.pos !== before.pos && li.node.attrs.checked === null && tr.docChanged) tr.setNodeMarkup(li.pos, null, { checked: false })
    dispatch(tr)
  }), view)
}

/** Backspace in a paragraph right after a list appends to the list's last item, not a new item. */
const joinBackwardOutOfList: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection
  // At the start of what is aligned, the alignment goes first.
  if (empty && !$from.parentOffset && $from.depth > 1 && $from.node(-1).type === n.aligned && !$from.index(-1)) return lift(state, dispatch)
  if (!empty || $from.parentOffset || $from.depth !== 1 || $from.parent.type !== n.paragraph) return false
  const before = state.doc.resolve($from.before()).nodeBefore
  if (!before || !before.type.isInGroup('list')) return joinBackward(state, dispatch, view)
  const end = Selection.findFrom(state.doc.resolve($from.before()), -1, true)
  if (!end || !hasInline(end.$head.parent)) return false
  const tr = state.tr.delete($from.before(), $from.after())
  // What stood between two halves of one list is gone, so they are one again.
  const after = tr.doc.resolve($from.before()).nodeAfter
  if (after && after.type === before.type && after.attrs.marker === before.attrs.marker && (after.type !== n.ordered_list || after.attrs.start === before.attrs.start + before.childCount)) tr.join($from.before())
  if ($from.parent.content.size) tr.insert(end.head, $from.parent.content)
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, end.head)).scrollIntoView())
  return true
}

/** Checkbox clicks, Ctrl+click on links, and clicks below the last block. */
export function clickHandling(openLink: (href: string, view: EditorView) => void): Plugin {
  const checkbox = (e: Event) => (e.target as HTMLElement).matches?.('.md-task-list-item > input') ? e.target as HTMLInputElement : null
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, e) {
          const box = checkbox(e)
          if (box) {
            e.preventDefault()
            const li = ancestor(view.state.doc.resolve(view.posAtDOM(box.nextSibling!, 0)), (x) => x.type === n.list_item)
            if (li) view.dispatch(view.state.tr.setNodeMarkup(li.pos, null, { checked: !li.node.attrs.checked }))
            return true
          }
          const link = (e.target as HTMLElement).closest?.<HTMLElement>('[data-href]')
          if (link && (e.ctrlKey || e.metaKey) && e.button === 0) {
            e.preventDefault()
            openLink(link.dataset.href!, view)
            return true
          }
          return false
        },
        click(_view, e) {
          if (checkbox(e) || (e.target as HTMLElement).closest?.('a')) e.preventDefault()
          return false
        }
      }
    }
  })
}

export const refreshLive = (view: EditorView): void => view.dispatch(view.state.tr.setMeta(liveKey, 'all'))
/** Only the block with the caret: whether its signs show is another matter now. */
export const refreshCaret = (view: EditorView): void => view.dispatch(view.state.tr.setMeta(liveKey, 'block'))
