/** Find and replace bar for both the live editor and source mode. */
import { openSearchPanel, searchPanelOpen, findNext as cmNext, findPrevious as cmPrev, replaceAll as cmReplaceAll, replaceNext as cmReplaceNext, SearchQuery as CMQuery, setSearchQuery } from '@codemirror/search'
import { findNext, findPrev, getSearchState, replaceAll, replaceNext, SearchQuery, setSearchState } from 'prosemirror-search'
import type { Editor } from '../editor/editor'
import { tr } from '../../shared/i18n'
import { debounce, h, icon } from './dom'

export class FindBar {
  private bar: HTMLElement
  private input: HTMLInputElement
  private replaceInput: HTMLInputElement
  private count: HTMLElement
  private flags = { caseSensitive: false, wholeWord: false, regexp: false }
  private replaceRow: HTMLElement

  constructor(host: HTMLElement, private editor: Editor) {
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
        h('button', { type: 'button', title: tr('上一个 (Shift+F3)', 'Previous (Shift+F3)'), onclick: () => this.step(-1) }, icon('up')),
        h('button', { type: 'button', title: tr('下一个 (F3)', 'Next (F3)'), onclick: () => this.step(1) }, icon('down')),
        h('button', { type: 'button', title: tr('关闭 (Esc)', 'Close (Esc)'), onclick: () => this.close() }, icon('close'))),
      this.replaceRow)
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
    view.dispatch(setSearchState(view.state.tr, new SearchQuery(q)))
    if (source) {
      // CodeMirror marks matches only while its own panel is open; the panel is hidden by CSS.
      if (search && !searchPanelOpen(source.state)) { const at = document.activeElement as HTMLElement | null; openSearchPanel(source); at?.focus() }
      source.dispatch({ effects: setSearchQuery.of(new CMQuery(q)) })
    }
  }

  apply(): void {
    this.setQuery(this.input.value)
    this.updateCount()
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
      const query = getSearchState(view.state)?.query
      if (query?.valid) {
        for (let r = query.findNext(view.state, 0); r && total < 9999; r = query.findNext(view.state, Math.max(r.to, r.from + 1))) add(r.from, view.state.selection.from)
      }
    }
    this.count.textContent = total ? `${Math.max(1, current)}/${total}` : tr('无结果', 'No results')
    this.count.classList.toggle('none', !total)
  }

  step(dir: -1 | 1): void {
    if (!this.input.value) { this.open(false); return }
    const { source, view } = this.editor
    if (this.bar.hidden) this.apply()
    if (source) (dir > 0 ? cmNext : cmPrev)(source)
    else {
      ;(dir > 0 ? findNext : findPrev)(view.state, view.dispatch)
      view.dispatch(view.state.tr.scrollIntoView())
      const c = view.coordsAtPos(view.state.selection.from)
      const box = view.dom.parentElement!.getBoundingClientRect()
      if (c.top < box.top + 60 || c.bottom > box.bottom - 40) view.dom.parentElement!.scrollBy({ top: c.top - box.top - box.height / 3 })
    }
    this.updateCount()
  }

  private replace(all: boolean): void {
    this.apply()
    const { source, view } = this.editor
    if (source) (all ? cmReplaceAll : cmReplaceNext)(source)
    else if (!this.flags.regexp) {
      // The library reads "$1" and "$&" in the replacement even for a plain search.
      const query = getSearchState(view.state)!.query
      const { tr, selection } = view.state
      const found: { from: number; to: number }[] = []
      for (let r = query.findNext(view.state, all ? 0 : selection.from); r; r = all ? query.findNext(view.state, r.to) : null) if (all || r.from === selection.from && r.to === selection.to) found.push(r)
      for (const r of found.reverse()) tr.insertText(this.replaceInput.value, r.from, r.to)
      if (tr.docChanged) view.dispatch(tr)
      if (!all) findNext(view.state, view.dispatch)
    } else (all ? replaceAll : replaceNext)(view.state, view.dispatch)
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
