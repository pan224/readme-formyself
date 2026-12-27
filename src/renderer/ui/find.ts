/** Find and replace bar for both the live editor and source mode. */
import { openSearchPanel, searchPanelOpen, findNext as cmNext, findPrevious as cmPrev, replaceAll as cmReplaceAll, replaceNext as cmReplaceNext, SearchQuery as CMQuery, setSearchQuery } from '@codemirror/search'
import { SearchQuery } from 'prosemirror-search'
import { spelling } from '../editor/address-places'
import type { Editor } from '../editor/editor'
import { allMatches, findMatch, isWordEdge, replaceMatches, searching, setQuery } from '../editor/search'
import { tr } from '../../shared/i18n'
import { debounce, h, icon } from './dom'

export class FindBar {
  private bar: HTMLElement
  private input: HTMLInputElement
  private replaceInput: HTMLInputElement
  private count: HTMLElement
  private flags = { caseSensitive: false, wholeWord: false, regexp: false }
  private replaceRow: HTMLElement

  /** `keepOut`: places where nothing may be replaced. */
  constructor(host: HTMLElement, private editor: Editor, private keepOut: () => { from: number; to: number }[], key: (id: string) => string) {
    const flag = (id: keyof FindBar['flags'], text: string, title: string) => h('button', {
      className: 'find-flag', title, type: 'button',
      onclick: (e: Event) => { this.flags[id] = !this.flags[id]; (e.currentTarget as HTMLElement).classList.toggle('on', this.flags[id]); this.apply(); this.input.focus() }
    }, text)
    this.input = h('input', { type: 'text', placeholder: tr('查找', 'Find'), spellcheck: false, oninput: () => this.applySoon(), onkeydown: (e: KeyboardEvent) => this.key(e, false) })
    this.replaceInput = h('input', { type: 'text', placeholder: tr('替换为', 'Replace with'), spellcheck: false, oninput: () => this.applySoon(), onkeydown: (e: KeyboardEvent) => this.key(e, true) })
    this.count = h('span', { className: 'find-count' })
    this.replaceRow = h('div', { className: 'find-row' }, this.replaceInput,
      h('button', { type: 'button', onclick: () => this.replace(false) }, tr('替换', 'Replace')),
      h('button', { type: 'button', onclick: () => this.replace(true) }, tr('全部替换', 'Replace All')))
    this.bar = h('div', { id: 'find-bar', hidden: true },
      h('div', { className: 'find-row' }, this.input,
        flag('caseSensitive', 'Aa', tr('区分大小写', 'Match Case')), flag('wholeWord', 'W', tr('全字匹配', 'Whole Word')), flag('regexp', '.*', tr('正则表达式', 'Regular Expression')),
        this.count,
        h('button', { type: 'button', title: tr('上一个', 'Previous') + key('findPrev'), onclick: () => this.step(-1) }, icon('up')),
        h('button', { type: 'button', title: tr('下一个', 'Next') + key('findNext'), onclick: () => this.step(1) }, icon('down')),
        h('button', { type: 'button', title: tr('关闭 (Esc)', 'Close (Esc)'), onclick: () => this.close() }, icon('close'))),
      this.replaceRow)
    // From what is looked for to what comes instead, as everywhere, and round again: Esc leads out.
    this.bar.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.isComposing) return
      const [first, ...rest] = [...this.bar.querySelectorAll<HTMLElement>('input, button')].filter((x) => x.checkVisibility())
      const second = rest.filter((x) => this.replaceRow.contains(x))
      const all = [first, ...second, ...rest.filter((x) => !second.includes(x))]
      e.preventDefault()
      const next = all[(all.indexOf(e.target as HTMLElement) + (e.shiftKey ? -1 : 1) + all.length) % all.length]
      next.focus()
      if (next instanceof HTMLInputElement) next.select()
    })
    host.append(this.bar)
  }

  private applySoon = debounce(() => this.apply(), 80)

  get isOpen(): boolean { return !this.bar.hidden }

  open(replace: boolean): void {
    const { view, source } = this.editor
    const s = view.state.selection
    const selected = source ? source.state.sliceDoc(source.state.selection.main.from, source.state.selection.main.to) : view.state.doc.textBetween(s.from, s.to, '\n')
    if (selected && !selected.includes('\n') && !this.bar.contains(document.activeElement)) this.input.value = selected
    this.bar.hidden = false
    this.replaceRow.hidden = !replace
    this.apply()
    this.input.focus()
    this.input.select()
  }

  close(): void {
    if (this.bar.hidden) return
    this.bar.hidden = true
    this.setQuery('')
    this.editor.focus()
  }

  private setQuery(search: string): void {
    const q = { search, replace: this.replaceInput.value, caseSensitive: this.flags.caseSensitive, wholeWord: this.flags.wholeWord, regexp: this.flags.regexp, literal: !this.flags.regexp }
    const { view, source } = this.editor
    view.dispatch(setQuery(view.state.tr, new SearchQuery(q)))
    if (source) {
      // CodeMirror marks matches only while its own panel is open; the panel is hidden by CSS.
      if (search && !searchPanelOpen(source.state)) { const at = document.activeElement as HTMLElement | null; openSearchPanel(source); at?.focus() }
      source.dispatch({ effects: setSearchQuery.of(new CMQuery({
        ...q, wholeWord: false,
        ...(q.wholeWord ? { test: (_match, state, from, to) => [from, to].every((at) => { const line = state.doc.lineAt(at); return isWordEdge(line.text, at - line.from) }) } : {})
      })) })
    }
  }

  apply(): void {
    this.setQuery(this.input.value)
    this.updateCount()
  }

  /** Another document is in view. One that was left while the bar was open still has its matches marked. */
  reapply(): void {
    if (this.isOpen) this.apply()
    else if (searching(this.editor.view.state)) this.setQuery('')
  }

  updateCount(): void {
    if (this.bar.hidden) return
    const { source, view } = this.editor
    let total = 0
    let current = 0
    const add = (from: number, sel: number) => { total++; if (from <= sel) current = total }
    if (!this.input.value) { this.count.textContent = ''; return }
    if (source) {
      const q = new CMQuery({ search: this.input.value, ...this.flags, literal: !this.flags.regexp })
      if (q.valid) {
        const it = q.getCursor(source.state) as Iterator<{ from: number; to: number }>
        for (let r = it.next(); !r.done && total < 9999; r = it.next()) add(r.value.from, source.state.selection.main.from)
      }
    } else {
      for (const r of allMatches(view.state).slice(0, 9999)) add(r.from, view.state.selection.from)
    }
    this.count.textContent = !total ? tr('无结果', 'No results') : current ? `${current}/${total}` : tr(`${total} 处`, `${total} found`)
    this.count.classList.toggle('none', !total)
  }

  step(dir: -1 | 1): void {
    if (!this.input.value) { this.open(false); return }
    const { source, view } = this.editor
    if (this.bar.hidden) this.apply()
    if (source) (dir > 0 ? cmNext : cmPrev)(source)
    else {
      findMatch(dir)(view.state, view.dispatch)
      this.editor.reveal()
    }
    this.updateCount()
  }

  private replace(all: boolean): void {
    this.apply()
    const { source, view } = this.editor
    if (source) (all ? cmReplaceAll : cmReplaceNext)(source)
    else {
      // The library reads "$1" and "$&" in the replacement even for a plain search.
      replaceMatches(all, this.flags.regexp ? undefined : this.replaceInput.value, this.keepOut(), spelling(view.state.doc, this.editor.inlineOptions()))(view.state, view.dispatch)
      if (!all) findMatch(1)(view.state, view.dispatch)
    }
    this.updateCount()
  }

  private key(e: KeyboardEvent, inReplace: boolean): void {
    if (e.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); this.close() } else if (e.key === 'Enter') {
      e.preventDefault()
      this.applySoon.cancel()
      if (inReplace) this.replace(e.ctrlKey || e.altKey)
      else { this.setQuery(this.input.value); this.step(e.shiftKey ? -1 : 1) }
      ;(inReplace ? this.replaceInput : this.input).focus()
    }
  }
}
