/** Emoji autocomplete after typing `:name`. */
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { emojiMap } from '../editor/inline'
import { hasInline } from '../editor/schema'
import { h } from './dom'

const names = Object.keys(emojiMap).sort()

export function emojiSuggest(enabled: () => boolean): Plugin {
  const box = h('div', { className: 'md-suggest', hidden: true })
  let items: string[] = []
  let index = 0
  let start = 0
  let dismissed = -1

  const hide = () => { box.hidden = true; items = [] }
  const accept = (view: EditorView, name: string) => {
    view.dispatch(view.state.tr.insertText(`:${name}: `, start, view.state.selection.from).scrollIntoView())
    hide()
  }
  const draw = (view: EditorView) => {
    box.replaceChildren(...items.map((name, i) => h('div', {
      className: i === index ? 'active' : '', onmousedown: (e: Event) => { e.preventDefault(); accept(view, name) }
    }, h('span', { className: 'md-suggest-emoji' }, emojiMap[name]), `:${name}:`)))
    box.children[index]?.scrollIntoView({ block: 'nearest' })
  }

  return new Plugin({
    view: () => {
      document.body.append(box)
      return {
        update(view, prev) {
          const { $from, empty } = view.state.selection
          if (view.state.doc.eq(prev.doc)) { if (!view.state.selection.eq(prev.selection)) hide(); return }
          const m = enabled() && empty && hasInline($from.parent) ? /(?:^|[^\p{L}\p{N}_:]):([a-z0-9_+-]{2,})$/iu.exec($from.parent.textContent.slice(0, $from.parentOffset)) : null
          const at = m ? $from.pos - m[1].length - 1 : -1
          if (!m || at === dismissed) { hide(); return }
          const q = m[1].toLowerCase()
          items = [...names.filter((x) => x.startsWith(q)), ...names.filter((x) => !x.startsWith(q) && x.includes(q))].slice(0, 8)
          if (!items.length) { hide(); return }
          start = at
          index = 0
          draw(view)
          const c = view.coordsAtPos(start)
          box.hidden = false
          const below = c.bottom + box.offsetHeight + 8 < window.innerHeight
          box.style.left = `${Math.min(c.left, window.innerWidth - box.offsetWidth - 8)}px`
          box.style.top = `${below ? c.bottom + 4 : c.top - box.offsetHeight - 4}px`
        },
        destroy: () => box.remove()
      }
    },
    props: {
      handleKeyDown(view, e) {
        if (box.hidden || !items.length) return false
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { index = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; draw(view); return true }
        if (e.key === 'Enter' || e.key === 'Tab') { accept(view, items[index]); return true }
        if (e.key === 'Escape') { dismissed = start; hide(); return true }
        return false
      },
      handleDOMEvents: { blur: () => { hide(); return false } }
    }
  })
}
