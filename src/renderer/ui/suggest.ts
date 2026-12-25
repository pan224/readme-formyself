/** Lists that come up while typing: emoji after `:name`, documents after `[[`. */
import { closeHistory } from 'prosemirror-history'
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { Equations } from '../editor/equations'
import { emojiMap } from '../editor/inline'
import { basename, dirname, stem } from '../editor/paths'
import { hasInline } from '../editor/schema'
import { tr } from '../../shared/i18n'
import { h } from './dom'
import { fuzzy } from './quickopen'

interface Choice {
  sign?: string
  label: string
  detail?: string
  /** What is written into the text. */
  text: string
}
interface Kind {
  /** Looks at the text before the caret: how much of its end is to be replaced, and what is asked for. */
  find(before: string, view: EditorView): { length: number; query: string } | null
  /** `again` is to be called when there is more to choose from. */
  choices(query: string, again: () => void): Choice[]
  /** How many characters after the caret go as well. */
  rest?(after: string): number
}

function suggest(kind: Kind): Plugin {
  const box = h('div', { className: 'md-suggest', role: 'listbox', hidden: true })
  let items: Choice[] = []
  let index = 0
  let start = -1
  let dismissed = -1
  let asked = ''

  const hide = () => { box.hidden = true; items = []; start = -1 }
  const accept = (view: EditorView, c: Choice) => {
    const { $from, from } = view.state.selection
    const rest = kind.rest?.($from.parent.textContent.slice($from.parentOffset)) ?? 0
    // Undone, what was typed is there again.
    view.dispatch(closeHistory(view.state.tr.insertText(c.text, start, from + rest)).scrollIntoView())
    hide()
  }
  const draw = (view: EditorView) => {
    box.replaceChildren(...items.map((c, i) => h('div', {
      className: i === index ? 'active' : '', role: 'option', onmousedown: (e: Event) => { e.preventDefault(); accept(view, c) }
    }, c.sign && h('span', { className: 'md-suggest-emoji' }, c.sign), h('span', null, c.label), c.detail && h('small', null, c.detail))))
    box.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  const show = (view: EditorView, query: string) => {
    const at = start
    asked = query
    // By then more may have been typed.
    items = kind.choices(query, () => { if (start === at && view.hasFocus()) show(view, asked) })
    index = 0
    if (!items.length) { box.hidden = true; return }
    draw(view)
    const c = view.coordsAtPos(start)
    box.hidden = false
    const below = c.bottom + box.offsetHeight + 8 < window.innerHeight
    box.style.left = `${Math.max(4, Math.min(c.left, window.innerWidth - box.offsetWidth - 8))}px`
    box.style.top = `${below ? c.bottom + 4 : Math.max(4, c.top - box.offsetHeight - 4)}px`
  }

  return new Plugin({
    view: () => {
      document.body.append(box)
      return {
        update(view, prev) {
          const { $from, empty } = view.state.selection
          if (view.state.doc.eq(prev.doc)) { if (!view.state.selection.eq(prev.selection)) hide(); return }
          const found = empty && hasInline($from.parent) ? kind.find($from.parent.textContent.slice(0, $from.parentOffset), view) : null
          const at = found ? $from.pos - found.length : -1
          if (!found || at === dismissed) { hide(); return }
          start = at
          show(view, found.query)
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

const names = Object.keys(emojiMap).sort()

/** `inCode`: the caret is in code or a formula, where a colon is only that. */
export const emojiSuggest = (enabled: () => boolean, inCode: (view: EditorView) => boolean): Plugin => suggest({
  find(before, view) {
    const m = enabled() ? /(?:^|[^\p{L}\p{N}_:]):([a-z0-9_+-]{2,})$/iu.exec(before) : null
    // `:30` is mostly a time.
    if (!m || /^\d+$/.test(m[1]) && !Object.hasOwn(emojiMap, m[1]) || inCode(view)) return null
    return { length: m[1].length + 1, query: m[1].toLowerCase() }
  },
  choices: (q) => [...names.filter((x) => x.startsWith(q)), ...names.filter((x) => !x.startsWith(q) && x.includes(q))].slice(0, 8).map((x) => ({ sign: emojiMap[x], label: `:${x}:`, text: `:${x}: ` }))
})

/** The labels of formulas after `\eqref{`. */
export const formulaSuggest = (equations: (view: EditorView) => Equations): Plugin => {
  let found: Choice[] = []
  return suggest({
    find(before, view) {
      const m = /\\(?:eq)?ref\{([^{}]{0,60})$/.exec(before)
      if (!m) return null
      found = [...equations(view).labels].map(([label, to]) => ({ label, sign: to.shown, detail: to.node.textContent.replace(/\\label\s*\{[^{}]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 40), text: label + '}' }))
      return { length: m[1].length, query: m[1].trim().toLowerCase() }
    },
    choices: (q) => found.filter((x) => x.label.toLowerCase().includes(q)).slice(0, 50),
    // The bracket that was added by itself.
    rest: (after) => (after.startsWith('}') ? 1 : 0)
  })
}

export interface DocsHost {
  /** All documents that can be linked to. */
  files(): Promise<string[]>
  current(): string | null
  /** A Markdown link to a file. */
  link(path: string): string
  /** The folder of a file, as it is shown beside its name. */
  folder(path: string): string
  /** The caret is in code or a formula, where `[[` means something else. */
  inCode(view: EditorView): boolean
}

const BY_NAME = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The documents that fit what was typed, the best first. Without anything typed, those beside this one come first. */
export function rank(files: string[], query: string, current: string | null): string[] {
  const own = current?.toLowerCase()
  const others = files.filter((p) => p.toLowerCase() !== own)
  const near = (p: string) => Number(!!own && dirname(p).toLowerCase() === dirname(own))
  if (!query) return others.sort((a, b) => near(b) - near(a) || BY_NAME.compare(stem(a), stem(b)))
  return others.map((p) => ({ p, s: fuzzy(query, stem(p)) ?? ((v) => (v === null ? null : v - 500))(fuzzy(query, p)) }))
    .filter((x) => x.s !== null).sort((a, b) => b.s! - a.s! || near(b.p) - near(a.p)).map((x) => x.p)
}

/** Writes an ordinary Markdown link, which every program understands. */
export function docSuggest(host: DocsHost): Plugin {
  let files: string[] | null = null
  let asked = false
  return suggest({
    find(before, view) {
      const m = /(?<!\\)\[\[([^[\]]{0,60})$/.exec(before)
      if (!m || host.inCode(view)) { files = null; asked = false; return null }
      return { length: m[0].length, query: m[1].trim() }
    },
    choices(query, again) {
      if (!asked) { asked = true; void host.files().then((x) => { if (asked) { files = x; again() } }) }
      if (!files) return []
      const found = rank(files, query, host.current())
      const out: Choice[] = found.slice(0, 50).map((path) => ({ label: stem(path), detail: host.folder(path), text: host.link(path) }))
      const path = host.current()
      if (query && path && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(query) && !found.some((p) => stem(p).toLowerCase() === query.toLowerCase() || basename(p).toLowerCase() === query.toLowerCase())) {
        out.push({ label: query, detail: tr('新文档，点开链接时创建', 'New document, created when the link is opened'), text: host.link(`${dirname(path)}\\${query}.md`) })
      }
      return out
    },
    // The brackets that were added by themselves.
    rest: (after) => /^\]{0,2}/.exec(after)![0].length
  })
}
