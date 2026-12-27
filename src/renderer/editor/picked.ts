/**
 * A picture that was clicked is chosen as a whole: the keys that delete take all of it away, and it is copied without
 * selecting anything. Its source changes only once the caret has been put in there. The selection is the caret behind the
 * source, which is not shown meanwhile; so what works on the picture at the caret goes on working, and what is typed
 * comes below the picture.
 */
import { closeHistory } from 'prosemirror-history'
import { Plugin, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { nodesAt, type InlineNode } from './inline'
import { treeAt, type LiveContext } from './live'
import { pickedKey, type Picked } from './live-key'
import { hasInline, n, schema } from './schema'
import type { EditorView } from 'prosemirror-view'

const isPicture = (x: InlineNode): boolean => x.type === 'image' || x.type === 'htmltag' && x.value === 'img'

/** The picture whose source ends at the caret, with the link or the signs that are around nothing else. */
function behind(state: EditorState, ctx: LiveContext): Picked | null {
  const { $from, empty } = state.selection
  if (!empty || !(state.selection instanceof TextSelection) || !hasInline($from.parent) || !$from.parentOffset) return null
  const at = $from.parentOffset
  const path = nodesAt(treeAt(state, $from.parent, ctx), at)
  const i = path.findIndex((x) => isPicture(x) && x.to === at)
  if (i < 0) return null
  const text = $from.parent.textContent
  let whole = path[i]
  for (const x of path.slice(i + 1)) {
    if (!x.children.includes(whole) || text.slice(x.openEnd, whole.from).trim() || text.slice(whole.to, x.closeStart).trim()) break
    whole = x
  }
  return { from: $from.start() + whole.from, to: $from.start() + whole.to }
}

/** Whether a change has put all of a part there: something pasted, or a picture that undoing brings back. */
const brought = (tr: Transaction, { from, to }: Picked): boolean => tr.mapping.maps.some((map, i) => {
  const rest = tr.mapping.slice(i + 1)
  let all = false
  map.forEach((_a, _b, a, b) => { all ||= rest.map(a, -1) <= from && rest.map(b, 1) >= to })
  return all
})

/** Takes the picture away. What only placed it goes too. */
export function deletePicked(state: EditorState): Transaction | null {
  const picked = pickedKey.getState(state)
  if (!picked) return null
  const tr = closeHistory(state.tr).delete(picked.from, picked.to)
  const $at = tr.doc.resolve(picked.from)
  if (!$at.parent.content.size && $at.depth > 1 && $at.node(-1).type === n.aligned && $at.node(-1).childCount === 1) {
    const at = $at.before(-1)
    tr.replaceWith(at, $at.after(-1), schema.node('paragraph'))
    tr.setSelection(TextSelection.create(tr.doc, at + 1))
  } else tr.setSelection(TextSelection.create(tr.doc, picked.from))
  return tr.scrollIntoView()
}

/** What comes next is written behind the picture: the caret stands at the end of its source, which can be within a link or between two signs. */
export function behindPicked(view: EditorView): void {
  const picked = pickedKey.getState(view.state)
  if (picked && picked.to > view.state.selection.head) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, picked.to)))
}

/** Where the mouse was pressed. By the time it is released the source has appeared and moved the picture away from under it. */
let pressedOn: Element | null = null
const press = (e: MouseEvent): void => { pressedOn = e.target as Element }

export const pickedPicture = (ctx: LiveContext): Plugin<Picked | null> => new Plugin<Picked | null>({
  key: pickedKey,
  view(view) {
    const paste = () => behindPicked(view)
    view.dom.addEventListener('mousedown', press, true)
    view.dom.addEventListener('paste', paste, true)
    return { destroy: () => { view.dom.removeEventListener('mousedown', press, true); view.dom.removeEventListener('paste', paste, true) } }
  },
  state: {
    init: () => null,
    apply(tr, was, _old, state) {
      const said = tr.getMeta(pickedKey) as boolean | undefined
      if (said === false || said === undefined && !tr.docChanged && tr.selectionSet) return null
      if (said === undefined && !tr.docChanged) return was
      const now = behind(state, ctx)
      // One that is changed by the toolbox is chosen as before.
      return now && (said || was || brought(tr, now)) ? now : null
    }
  },
  props: {
    handleKeyDown(view, e) {
      if (!pickedKey.getState(view.state) || e.isComposing || e.altKey || e.metaKey) return false
      // With Shift, Delete cuts.
      if (e.key === 'Backspace' || e.key === 'Delete' && !e.shiftKey) {
        const tr = deletePicked(view.state)
        if (tr) view.dispatch(tr)
        return true
      }
      // Into the source, which stands above the picture and ends where the caret is already.
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && !e.shiftKey && !e.ctrlKey) { view.dispatch(view.state.tr.setMeta(pickedKey, false)); return true }
      // An input method announces itself by a key of its own (229).
      if (e.key === 'Enter' || !e.ctrlKey && (e.key.length === 1 || e.keyCode === 229)) behindPicked(view)
      return false
    },
    // From elsewhere than the keyboard, as from the panel with emoji.
    handleTextInput(view, from, to, text) {
      const picked = pickedKey.getState(view.state)
      if (!picked || from !== to || picked.to <= from) return false
      behindPicked(view)
      view.dispatch(view.state.tr.insertText(text).scrollIntoView())
      return true
    },
    handleDOMEvents: {
      // At the end of the source the caret is there already, and nothing else would tell.
      click(view) {
        if (pickedKey.getState(view.state) && !pressedOn?.closest('.md-image')) view.dispatch(view.state.tr.setMeta(pickedKey, false))
        return false
      }
    }
  }
})
