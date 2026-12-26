/** Lists that come up while typing: emoji after `:name`, documents, figures and formulas after `[[`. */
import { closeHistory } from 'prosemirror-history'
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { Equations } from '../editor/equations'
import type { Reference } from '../editor/figure-links'
import { numberingKey } from '../editor/live-key'
import { COMPOUND } from '../editor/mentions'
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
  /** How many characters before it go as well. */
  back?: number
  /** The heading it stands below, if there are others. */
  group?: string
  /** Written if the author ends the brackets by hand. */
  exact?: string
  /** What else changes in the document. */
  also?: { from: number; to: number; text: string }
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
  /** Where the second of two brackets is still to come, after the first has already ended the word. */
  let closing = -1

  const hide = () => { box.hidden = true; items = []; start = -1 }
  const accept = (view: EditorView, c: Choice) => {
    const { $from, from } = view.state.selection
    const rest = kind.rest?.($from.parent.textContent.slice($from.parentOffset)) ?? 0
    // Undone, what was typed is there again.
    const tr = closeHistory(view.state.tr.insertText(c.text, start - (c.back ?? 0), from + rest))
    if (c.also) tr.setMeta(numberingKey, true).insertText(c.also.text, tr.mapping.map(c.also.from), tr.mapping.map(c.also.to))
    view.dispatch(tr.scrollIntoView())
    hide()
  }
  const draw = (view: EditorView) => {
    const several = items.some((c) => c.group !== items[0].group)
    box.replaceChildren(...items.flatMap((c, i) => [
      several && c.group !== items[i - 1]?.group && h('div', { className: 'md-suggest-group', role: 'presentation', onmousedown: (e: Event) => e.preventDefault() }, c.group!),
      h('div', {
        className: i === index ? 'active' : '', role: 'option', onmousedown: (e: Event) => { e.preventDefault(); accept(view, c) }
      }, c.sign && h('span', { className: 'md-suggest-emoji' }, c.sign), h('span', null, c.label), c.detail && h('small', null, c.detail))
    ]).filter((x) => !!x))
    if (index) box.querySelector('.active')!.scrollIntoView({ block: 'nearest' })
    else box.scrollTop = 0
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
      handleTextInput(view, from, _to, text) {
        const second = closing === from
        closing = -1
        if (text !== ']') return false
        if (second) return true
        const meant = !box.hidden && asked && items.find((c) => c.exact?.toLowerCase() === asked.toLowerCase())
        if (!meant) return false
        accept(view, meant)
        closing = view.state.selection.from
        return true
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
  /** The figures, tables and formulas of this document. */
  references(): Reference[]
  /** What has been asked for by a command, as long as its list is open. */
  only: 'docs' | 'references' | null
}

/** A word for one of them, typed to have only these. */
const KIND = /^(?:附?图|表|公?式|fig|tab|eq)/i
/** Without anything typed there is room for those of each kind that stand nearest. */
const NEAR = 5
/** The figures and formulas that fit what was typed, in the order of the document. */
export function rankReferences(all: readonly Reference[], query: string): Reference[] {
  const plain = (s: string) => s.toLowerCase().replace(/[\s()（）]/g, '')
  const q = plain(query)
  return q ? all.filter((x) => plain(x.label + x.detail).includes(q) || x.kind === 'formula' && plain('公' + x.label + x.text).includes(q)) : [...all]
}
type Kinds = Reference['kind']
export interface Group<T> { kind: Kinds | 'doc'; made: T[]; /** How many there are, if not all are shown. */ of?: number }
/** What can be linked to, sorted by kind and within each in the order of the document. `meant` is the kind that a word like 图 asks for, which comes first; a name that is typed is mostly that of a document. */
export function grouped<T>(docs: T[], places: { kind: Kinds; pos: number; made: T }[], query: string, caret: number, meant: Kinds | null = null): Group<T>[] {
  const own = (['figure', 'table', 'formula'] as const).toSorted((a, b) => Number(b === meant) - Number(a === meant)).map((kind): Group<T> => {
    const all = places.filter((x) => x.kind === kind)
    if (query || meant || all.length <= NEAR) return { kind, made: all.map((x) => x.made) }
    const near = new Set([...all].sort((a, b) => Math.abs(a.pos - caret) - Math.abs(b.pos - caret)).slice(0, NEAR))
    return { kind, made: all.filter((x) => near.has(x)).map((x) => x.made), of: all.length }
  })
  const others: Group<T> = { kind: 'doc', made: docs }
  return (query && !meant ? [others, ...own] : [...own, others]).filter((x) => x.made.length)
}
const GROUPS = (): Record<Group<unknown>['kind'], string> => ({ figure: tr('图', 'Figures'), table: tr('表', 'Tables'), formula: tr('公式', 'Formulas'), doc: tr('文档', 'Documents') })
const inGroups = (groups: Group<Choice>[]): Choice[] => groups.flatMap(({ kind, made, of }) => {
  const group = GROUPS()[kind] + (of ? tr(`　共 ${of}，接着打字查找`, ` (${of}; type to find others)`) : '')
  return made.map((x) => ({ ...x, group }))
})
/** The word that stands there already and asks for one. */
function wordBefore(before: string): string {
  const said = /(?:^|[^\p{Script=Han}]|[见如由按与和及从在看把将据])(附?[图表])\s?$|(公式|方程|式)\s?$|(?:^|[^A-Za-z])(Eq\.|Equation|Figure|Fig\.|Table)\s?$/iu.exec(before)
  return said && !COMPOUND.test(before.trimEnd().slice(-6)) ? said[1] ?? said[2] ?? said[3] : ''
}
const kindOf = (word: string) => (/^附?图|^fig/i.test(word) ? 'figure' : /^附?表|^table/i.test(word) ? 'table' : 'formula')
/** What is written for one, after what stands there already: 见图[[ needs no second 图. */
export function writeReference(x: Reference, before: string): { text: string; back?: number } {
  const word = wordBefore(before)
  return word && kindOf(word) === x.kind && x.sign ? { text: '[' + word + x.text.slice(1 + x.sign.length), back: before.length - before.lastIndexOf(word) } : { text: x.text }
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
  let [text, caret] = ['', 0]
  let places: Reference[] | null = null
  return suggest({
    find(before, view) {
      const m = /(?<!\\)\[\[([^[\]]{0,60})$/.exec(before)
      if (!m || host.inCode(view)) { files = places = null; asked = false; host.only = null; return null }
      ;[text, caret] = [before.slice(0, m.index), view.state.selection.from]
      // What is typed here changes nothing about them but where they are.
      places = host.only === 'docs' ? [] : host.references()
      return { length: m[0].length, query: m[1].trim() }
    },
    choices(query, again) {
      if (!asked) { asked = true; void host.files().then((x) => { if (asked) { files = x; again() } }) }
      const own = rankReferences(places ?? [], query).map((x) => ({
        kind: x.kind, pos: x.pos, made: { exact: x.label, label: x.label, detail: x.detail + (x.kind === 'formula' && x.label === x.sign ? tr('（会编上号）', ' (gets a number)') : ''), ...writeReference(x, text), also: x.also } as Choice
      }))
      const word = wordBefore(text) || KIND.exec(query)?.[0]
      const meant = word ? kindOf(word) : null
      // A slow disk need not be waited for if they come first anyway.
      if (host.only === 'references' || !files) return query && !meant && host.only !== 'references' ? [] : inGroups(grouped<Choice>([], own, query, caret, meant))
      const found = rank(files, query, host.current())
      const out: Choice[] = found.slice(0, 50).map((path) => ({ label: stem(path), exact: stem(path), detail: host.folder(path), text: host.link(path) }))
      const fresh: Choice[] = []
      const path = host.current()
      if (query && path && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(query) && !found.some((p) => stem(p).toLowerCase() === query.toLowerCase() || basename(p).toLowerCase() === query.toLowerCase())) {
        // Its own words, as it was once taken for a document that is there.
        fresh.push({ label: tr(`新建“${query}”`, `New “${query}”`), group: tr('还没有的文档', 'Not there yet'), detail: tr('点开链接时创建', 'created when the link is opened'), text: host.link(`${dirname(path)}\\${query}.md`) })
      }
      return [...inGroups(grouped(out, own, query, caret, meant)), ...fresh]
    },
    // The brackets that were added by themselves.
    rest: (after) => /^\]{0,2}/.exec(after)![0].length
  })
}
