/** The numbers of formulas on the page. They are not part of any decoration, or a new formula would draw all that follow again. */
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { tr } from '../../shared/i18n'
import { collectEquations, equationId, NO_EQUATIONS, withRefs, type Equations } from './equations'
import { liveKey } from './live-key'
import { renderMath } from './render'

const key = new PluginKey<Equations>('equations')
export const equationsOf = (state: EditorState): Equations => key.getState(state) ?? NO_EQUATIONS

/** Elements within the text that show a number, and how they are written anew. */
const shown = new WeakMap<Element, () => void>()
const MARK = 'md-shows-number'

/** `renumber` does it for the blocks, which are views of their own. */
export function equationNumbers(all: () => boolean, renumber: (view: EditorView) => void): Plugin<Equations> {
  const show = (view: EditorView) => {
    renumber(view)
    for (const el of view.dom.getElementsByClassName(MARK)) shown.get(el)?.()
  }
  return new Plugin<Equations>({
    key,
    state: {
      init: (_c, state) => collectEquations(state.doc, all()),
      apply: (tr, prev, _old, state) => (tr.docChanged || tr.getMeta(liveKey) === 'all' ? collectEquations(state.doc, all()) : prev)
    },
    view: (view) => {
      show(view)
      return { update: (v, before) => { if (equationsOf(v.state).key !== equationsOf(before).key) show(v) } }
    }
  })
}

/** `\eqref{…}` in the text: the number of the formula, or what is written if there is none with this label. */
export function fillRef(el: HTMLElement, view: EditorView, label: string, brackets: boolean, source: string): void {
  const fill = () => {
    const to = equationsOf(view.state).labels.get(label)
    el.textContent = to ? brackets ? to.shown : to.bare : source
    el.classList.toggle('md-ref-missing', !to)
    el.dataset.ref = label
    if (to) el.dataset.href = '#' + equationId(label); else delete el.dataset.href
    el.title = to ? tr('Ctrl + 单击转到公式', 'Ctrl+Click to go to the formula') : tr('没有公式用 \\label{…} 起这个名字', 'No formula has this \\label{…}')
  }
  el.classList.add('md-ref', MARK)
  shown.set(el, fill)
  fill()
}

/** A formula within the text that mentions others. */
export function fillMath(el: HTMLElement, view: EditorView, tex: string, display: boolean): void {
  const fill = () => { el.innerHTML = renderMath(withRefs(tex, equationsOf(view.state).labels), display, true) }
  el.classList.add(MARK)
  shown.set(el, fill)
  fill()
}
