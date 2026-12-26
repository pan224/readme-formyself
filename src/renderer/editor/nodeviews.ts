/** Node views: CodeMirror-backed source blocks (code, math, HTML, front matter) and the table of contents. */
import { defaultKeymap, indentLess, indentMore, insertNewlineAndIndent, moveLineDown, moveLineUp } from '@codemirror/commands'
import { bracketMatching, indentUnit, syntaxHighlighting, type LanguageSupport } from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { Compartment, EditorSelection, EditorState as CMState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration as CMDeco, EditorView as CM, keymap, lineNumbers, type DecorationSet as CMDecoSet, type ViewUpdate } from '@codemirror/view'
import { redo, undo } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { AllSelection, Selection, TextSelection } from 'prosemirror-state'
import type { Decoration, DecorationSource, EditorView, NodeView } from 'prosemirror-view'
import { copyBlock } from './clipboard'
import { cmHighlighter, langOf, languageNames, loadLanguage } from './highlight'
import type { Heading } from './headings'
import { tocHtml } from './html'
import { later } from './later'
import { n, schema } from './schema'
import { isReadOnly } from './read-only'
import { REMARK_DRAWN, remarkOf, remarkRing } from './remarks'
import { equationsOf } from './equation-numbers'
import { equationAt, texOf, withRefs } from './equations'
import { DIAGRAMS, drawnBy } from './diagrams'
import { mathPlaceholder, renderDiagram, renderHtmlBlock, renderMath } from './render'
import type { PathContext } from './paths'
import { tr } from '../../shared/i18n'

export interface NodeViewContext {
  settings(): { indentSize: number; codeLineNumbers: boolean; codeWrap: boolean; mermaid: boolean; wavedrom: boolean; flowcharts: boolean; marginNotes: boolean; autoPairBrackets: boolean }
  dark(): boolean
  paths(): PathContext
  headings(): Heading[]
  /** Goes a page further or back. */
  page(by: 1 | -1, extend: boolean): boolean
  /** The document is only being read. */
  readonly reader: boolean
}

const setMarks = StateEffect.define<{ from: number; to: number; active: boolean }[]>()
/** Search matches forwarded from ProseMirror decorations into the embedded editor. */
const searchMarks = StateField.define<CMDecoSet>({
  create: () => CMDeco.none,
  update(value, tr) {
    value = value.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setMarks)) value = CMDeco.set(e.value.map((m) => CMDeco.mark({ class: m.active ? 'ProseMirror-active-search-match' : 'ProseMirror-search-match' }).range(m.from, m.to)), true)
    }
    return value
  },
  provide: (f) => CM.decorations.from(f)
})

const live = new Set<SourceBlockView>()
/** Draws the formulas of a view again whose numbers are others now. */
export const renumber = (view: EditorView): void => { for (const v of live) if (v.shows(view)) v.renumber() }
/** Applies changed settings or theme to every mounted block. */
export const refreshSourceBlocks = (): void => { for (const v of live) v.refresh() }
/** Lets their text be changed, or not any more. */
export const lockSourceBlocks = (): void => { for (const v of live) v.lock() }

/**
 * Every CodeMirror listens to the scrolling of the page and then reads its own position. For blocks out of view that
 * means laying out what offscreen.ts has skipped, so only those in view are told. Has to come after all other listeners
 * for the scrolling of `container`, and before the first document.
 */
export function relayScrolling(container: HTMLElement): void {
  container.addEventListener('scroll', (e) => {
    if (e.target !== container) return
    e.stopImmediatePropagation()
    for (const v of live) v.scrolled()
  })
}

/** What the diagram in a preview was made of, which may be older than what is written there now. */
const drawnFrom = new WeakMap<Element, string>()
export const codeOfDrawing = (svg: Element): string | undefined => drawnFrom.get(svg.closest('.md-preview')!)

export class SourceBlockView implements NodeView {
  dom: HTMLElement
  private host = document.createElement('div')
  /** Made when first needed: blocks with a preview show it only while they are edited, and a document can have hundreds. */
  private made: CM | null = null
  private marks: { from: number; to: number; active: boolean }[] = []
  private preview: HTMLElement | null = null
  private langInput: HTMLInputElement | null = null
  private updating = false
  private editing = false
  private language = new Compartment()
  private options = new Compartment()
  private locked = new Compartment()
  private loadedLang: string | null = null
  private marksKey = ''
  private renderId = 0
  private drawnTex: string | null = null
  private timer = 0
  private version: boolean
  /** Nobody can change it: it belongs to an earlier version, or is only being read. */
  private get fixed(): boolean { return this.version || this.ctx.reader }

  constructor(private node: PMNode, private view: EditorView, private getPos: () => number | undefined,
    deco: readonly Decoration[], inner: DecorationSource, private ctx: NodeViewContext) {
    this.version = isReadOnly(view.state)
    this.dom = document.createElement(node.type === n.fence || node.type === n.front_matter ? 'pre' : 'div')
    this.dom.className = { fence: 'md-fences md-end-block', math_block: 'md-math-block md-rawblock md-end-block', html_block: 'md-htmlblock md-rawblock md-end-block', front_matter: 'md-meta-block md-end-block' }[node.type.name]!
    this.dom.spellcheck = false
    this.host.className = 'md-source cm-s-inner'
    this.dom.append(this.host)
    if (node.type === n.fence) this.makeLangInput()
    this.preview = document.createElement('div')
    this.preview.className = 'md-preview'
    this.preview.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('a,video,audio,iframe,summary')) return
      e.preventDefault()
      this.enter()
    })
    this.dom.append(this.preview)
    live.add(this)
    this.setEditing(deco)
    this.setSearch(inner)
    this.loadLang()
    this.draw(0)
  }

  private get cm(): CM {
    if (this.made) return this.made
    this.made = new CM({
      parent: this.host,
      state: CMState.create({
        doc: this.node.textContent,
        extensions: [
          keymap.of([...this.keys(), ...closeBracketsKeymap, { key: 'Enter', run: insertNewlineAndIndent }, ...defaultKeymap.filter((k) => !/^(Mod|Ctrl|Alt)-/.test(k.key ?? k.win ?? ''))]),
          syntaxHighlighting(cmHighlighter), bracketMatching(), searchMarks,
          this.language.of([]), this.options.of(this.optionExtensions()),
          this.locked.of(this.lockExtensions()), this.version ? [] : CM.updateListener.of((u) => this.forward(u)),
          CM.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off' }),
          this.node.type === n.math_block ? CM.domEventHandlers({ cut: (e) => this.take(e, true), copy: (e) => this.take(e, false), paste: (e) => this.put(e) }) : []
        ]
      })
    })
    // As with scrolling: every change of the window's size makes it measure itself.
    const { made } = this
    const measure = made.requestMeasure
    made.requestMeasure = (request) => { if (this.inView) measure.call(made, request as never) }
    this.dom.addEventListener('contentvisibilityautostatechange', () => made.requestMeasure())
    this.loadLang()
    this.showMarks()
    return this.made
  }

  private get inView(): boolean { return this.host.checkVisibility({ contentVisibilityAuto: true }) }
  scrolled(): void { if (this.made && this.inView) this.made.scrollDOM.dispatchEvent(new Event('scroll')) }

  private lockExtensions(): Extension { return this.fixed ? [CMState.readOnly.of(true), CM.editable.of(false)] : [] }
  lock(): void {
    if (this.langInput) this.langInput.readOnly = this.fixed
    this.made?.dispatch({ effects: this.locked.reconfigure(this.lockExtensions()) })
  }

  private optionExtensions(): Extension {
    const s = this.ctx.settings()
    return [
      indentUnit.of(' '.repeat(s.indentSize)), CMState.tabSize.of(s.indentSize),
      s.codeWrap ? CM.lineWrapping : [], s.codeLineNumbers && this.node.type === n.fence ? lineNumbers() : [],
      s.autoPairBrackets ? closeBrackets() : []
    ]
  }

  private makeLangInput(): void {
    const input = this.langInput = document.createElement('input')
    input.className = 'ty-cm-lang-input md-lang-input'
    input.placeholder = tr('选择语言', 'language')
    input.value = this.node.attrs.lang
    input.readOnly = this.fixed
    input.setAttribute('list', 'md-languages')
    if (!document.getElementById('md-languages')) {
      const list = document.createElement('datalist')
      list.id = 'md-languages'
      for (const name of [...languageNames, ...DIAGRAMS]) list.append(new Option(name, name))
      document.body.append(list)
    }
    const commit = () => {
      const pos = this.getPos()
      // A backtick would end the opening line of the block, and with it the block.
      const lang = input.value.replace(/[`\n]/g, '').trim()
      if (pos === undefined || lang === this.node.attrs.lang) return
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...this.node.attrs, lang }))
    }
    input.addEventListener('input', commit)
    input.addEventListener('blur', () => { input.value = this.node.attrs.lang })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); commit(); this.cm.focus() }
    })
    this.dom.append(input)
  }

  /** Copies edits and selection from CodeMirror into the ProseMirror document. */
  private forward(u: ViewUpdate): void {
    const pos = this.getPos()
    if (this.updating || this.fixed || pos === undefined || !(this.cm.hasFocus || u.docChanged)) return
    let offset = pos + 1
    const { main } = u.state.selection
    const from = offset + main.from
    const to = offset + main.to
    const sel = this.view.state.selection
    if (!u.docChanged && sel.from === from && sel.to === to) return
    const t = this.view.state.tr
    u.changes.iterChanges((fromA, toA, fromB, toB, text) => {
      if (text.length) t.replaceWith(offset + fromA, offset + toA, schema.text(text.toString()))
      else t.delete(offset + fromA, offset + toA)
      offset += toB - fromB - (toA - fromA)
    })
    t.setSelection(TextSelection.create(t.doc, main.anchor + pos + 1, main.head + pos + 1))
    this.view.dispatch(t)
  }

  /** A formula of which everything is selected, or nothing if it is one line, is cut and copied as the block that it is. */
  private take(e: ClipboardEvent, cut: boolean): boolean {
    const { doc, selection: { main } } = this.cm.state
    const pos = this.getPos()
    const tex = doc.toString()
    if (pos === undefined || !e.clipboardData || cut && this.fixed || !tex.trim() || (main.empty ? doc.lines > 1 : main.from > 0 || main.to < doc.length)) return false
    const markdown = `$$\n${tex}\n$$`
    copyBlock(e.clipboardData, this.node, markdown, cut ? markdown : tex)
    if (!cut) return true
    const { tr } = this.view.state
    const $pos = tr.doc.resolve(pos)
    if ($pos.parent.childCount > 1) tr.delete(pos, pos + this.node.nodeSize)
    else tr.replaceWith(pos, pos + this.node.nodeSize, n.paragraph.create())
    this.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(pos), 1)))
    this.view.focus()
    return true
  }
  /** Within a formula there can be no other one: that comes below it, or into it while there is nothing yet. */
  private put(e: ClipboardEvent): boolean {
    const tex = /^\s*\$\$((?:(?!\$\$)[^])+)\$\$\s*$/.exec(e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n') ?? '')?.[1].trim()
    const pos = this.getPos()
    if (!tex || pos === undefined || this.fixed) return false
    const { doc, selection: { main } } = this.cm.state
    if (!doc.toString().trim() || main.from === 0 && main.to === doc.length) {
      this.cm.dispatch({ changes: { from: 0, to: doc.length, insert: tex }, selection: { anchor: tex.length }, userEvent: 'input.paste' })
      return true
    }
    const { tr } = this.view.state
    const at = pos + this.node.nodeSize
    tr.insert(at, n.math_block.create(null, schema.text(tex)))
    this.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1 + tex.length)).scrollIntoView())
    return true
  }

  private leave(dir: -1 | 1, unit: 'line' | 'char'): boolean {
    const { main } = this.cm.state.selection
    if (!main.empty) return false
    const edge = unit === 'line' ? this.cm.state.doc.lineAt(main.head) : main
    if (dir < 0 ? edge.from > 0 : edge.to < this.cm.state.doc.length) return false
    // With wrapping on, stay inside until the first or last visual row.
    if (unit === 'line' && this.cm.moveVertically(main, dir > 0).head !== main.head &&
      this.cm.state.doc.lineAt(this.cm.moveVertically(main, dir > 0).head).number === this.cm.state.doc.lineAt(main.head).number &&
      this.cm.coordsAtPos(this.cm.moveVertically(main, dir > 0).head)?.top !== this.cm.coordsAtPos(main.head)?.top) return false
    this.exit(dir)
    return true
  }

  private exit(dir: -1 | 1): void {
    const pos = this.getPos()
    if (pos === undefined) return
    const { state } = this.view
    const target = pos + (dir < 0 ? 0 : this.node.nodeSize)
    const t = state.tr
    let sel = Selection.findFrom(state.doc.resolve(target), dir)
    if (!sel) {
      if (dir < 0 && this.node.type === n.front_matter) return
      t.insert(target, n.paragraph.create())
      sel = TextSelection.create(t.doc, target + 1)
    } else sel = Selection.findFrom(t.doc.resolve(target), dir)!
    this.view.dispatch(t.setSelection(sel).scrollIntoView())
    this.view.focus()
  }

  /** Enter after typing the line that ends the block in Markdown: leaves the block instead of keeping the line in it. */
  private closeBlock(): boolean {
    const end = this.node.type === n.math_block ? '$$' : this.node.type === n.front_matter ? '---' : null
    const { doc, selection: { main } } = this.cm.state
    const line = doc.lineAt(main.head)
    if (!end || !main.empty || main.head !== doc.length || line.text.trimEnd() !== end) return false
    this.cm.dispatch({ changes: { from: Math.max(0, line.from - 1), to: doc.length } })
    this.exit(1)
    return true
  }

  private keys() {
    // Refocusing afterwards lets ProseMirror put the caret where the history step says it was.
    const pm = (cmd: typeof undo) => () => { cmd(this.view.state, this.view.dispatch); this.view.focus(); return true }
    return [
      { key: 'PageDown', run: () => this.ctx.page(1, false), shift: () => this.ctx.page(1, true) }, { key: 'PageUp', run: () => this.ctx.page(-1, false), shift: () => this.ctx.page(-1, true) },
      { key: 'ArrowUp', run: () => this.leave(-1, 'line') },
      { key: 'ArrowLeft', run: () => this.leave(-1, 'char') },
      { key: 'ArrowDown', run: () => this.leave(1, 'line') },
      { key: 'ArrowRight', run: () => this.leave(1, 'char') },
      { key: 'Alt-ArrowUp', run: moveLineUp }, { key: 'Alt-ArrowDown', run: moveLineDown },
      { key: 'Mod-Enter', run: () => { this.exit(1); return true } },
      { key: 'Enter', run: () => this.closeBlock() },
      { key: 'Escape', run: () => { this.exit(1); return true } },
      { key: 'Mod-z', run: pm(undo) }, { key: 'Mod-y', run: pm(redo) }, { key: 'Mod-Shift-z', run: pm(redo) },
      { key: 'Tab', run: (cm: CM) => {
        if (!cm.state.selection.main.empty) return indentMore(cm)
        cm.dispatch(cm.state.replaceSelection(' '.repeat(this.ctx.settings().indentSize)), { scrollIntoView: true, userEvent: 'input' })
        return true
      } },
      { key: 'Shift-Tab', run: indentLess },
      { key: 'Mod-a', run: (cm: CM) => {
        const { main } = cm.state.selection
        if (main.from === 0 && main.to === cm.state.doc.length) {
          this.view.dispatch(this.view.state.tr.setSelection(new AllSelection(this.view.state.doc)))
          this.view.focus()
          return true
        }
        cm.dispatch({ selection: EditorSelection.single(0, cm.state.doc.length) })
        return true
      } },
      { key: 'Backspace', run: () => {
        const pos = this.getPos()
        if (pos === undefined || !this.cm.state.selection.main.empty || this.cm.state.selection.main.head > 0) return false
        if (this.node.content.size) return this.node.type === n.fence ? (this.exit(-1), true) : false
        const t = this.view.state.tr
        if (this.node.type === n.front_matter) t.delete(pos, pos + this.node.nodeSize)
        else t.setNodeMarkup(pos, n.paragraph, null)
        this.view.dispatch(t.setSelection(Selection.near(t.doc.resolve(pos + 1), 1)))
        this.view.focus()
        return true
      } }
    ]
  }

  private enter(): void {
    const pos = this.getPos()
    if (pos === undefined || this.fixed) return
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, pos + 1 + this.node.content.size)))
    this.cm.focus()
  }

  /** Blocks with a preview show their source only while the caret is inside. */
  private setEditing(deco: readonly Decoration[]): void {
    const on = deco.some((d) => d.spec.focus)
    if (on === this.editing && this.dom.classList.contains('md-ready')) return
    this.editing = on
    this.dom.classList.add('md-ready')
    this.dom.classList.toggle('md-editing', on)
    if (on) this.cm.requestMeasure()
  }

  private setSearch(inner: DecorationSource): void {
    const marks: { from: number; to: number; active: boolean }[] = []
    inner.forEachSet((set) => {
      for (const d of set.find()) {
        const cls: string = (d as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class ?? ''
        if (cls.includes('search-match') && d.to > d.from) marks.push({ from: d.from, to: d.to, active: cls.includes('active') })
      }
    })
    const key = JSON.stringify(marks)
    if (key === this.marksKey) return
    this.marksKey = key
    this.marks = marks
    if (this.made) this.showMarks()
  }
  private showMarks(): void {
    const max = this.cm.state.doc.length
    if (this.marks.length || this.cm.state.field(searchMarks).size) this.cm.dispatch({ effects: setMarks.of(this.marks.filter((m) => m.to <= max)) })
  }

  shows(view: EditorView): boolean { return this.view === view }
  /** What the formula is drawn from, with its numbers. */
  private tex(): string {
    const eqs = equationsOf(this.view.state)
    return texOf(eqs, equationAt(eqs, this.getPos()), this.node.textContent)
  }
  renumber(): void {
    // One that has not been drawn yet will have the right number then.
    if (this.node.type === n.math_block && this.drawnTex !== null && this.tex() !== this.drawnTex) this.draw(0)
  }

  private get hasPreview(): boolean {
    return this.node.type === n.math_block || this.node.type === n.html_block ||
      (this.node.type === n.fence && drawnBy(this.ctx.settings()).has(langOf(this.node.attrs.lang)))
  }

  private loadLang(): void {
    const info = this.node.type === n.fence ? this.node.attrs.lang : { math_block: 'latex', html_block: 'html', front_matter: 'yaml' }[this.node.type.name] ?? ''
    const name = langOf(info)
    this.dom.setAttribute('lang', name)
    if (name === this.loadedLang || !this.made) return
    this.loadedLang = name
    void loadLanguage(info).then((l: LanguageSupport | null) => {
      if (this.loadedLang === name && live.has(this)) this.cm.dispatch({ effects: this.language.reconfigure(l ?? []) })
    })
  }

  private draw(delay: number): void {
    clearTimeout(this.timer)
    this.dom.classList.toggle('md-has-preview', this.hasPreview)
    if (!this.hasPreview) { this.preview!.replaceChildren(); later(this.host, () => void this.cm); return }
    const id = ++this.renderId
    const run = async () => {
      const text = this.node.textContent
      const el = this.preview!
      if (this.node.type === n.math_block) {
        el.role = 'math'
        el.ariaLabel = text
        this.drawnTex = this.tex()
        if (text.trim()) el.innerHTML = renderMath(withRefs(this.drawnTex, equationsOf(this.view.state).labels), true, true)
        else el.textContent = mathPlaceholder()
      } else if (this.node.type === n.html_block) {
        const note = this.ctx.settings().marginNotes ? remarkOf(text) : null
        this.dom.classList.toggle('md-remark-block', note !== null)
        el.classList.remove('md-preview-source')
        if (note !== null) { el.replaceChildren(remarkRing(note)); el.dispatchEvent(new Event(REMARK_DRAWN, { bubbles: true })); return }
        el.replaceChildren(renderHtmlBlock(text, this.ctx.paths()))
        const invisible = !el.textContent!.trim() && !el.querySelector('img,video,audio,iframe,hr,svg,input')
        el.classList.toggle('md-preview-source', invisible)
        if (invisible) el.textContent = text.length > 200 ? text.slice(0, 200) + '…' : text || tr('<空 HTML 块>', '<Empty HTML Block>')
      } else {
        try {
          const svg = text.trim() ? await renderDiagram(langOf(this.node.attrs.lang), text, this.ctx.dark()) : ''
          if (id !== this.renderId) return
          el.classList.remove('md-diagram-error', 'md-diagram-old')
          if (svg) { el.innerHTML = svg; drawnFrom.set(el, text) }
          else el.textContent = tr('<空图表>', '<Empty Diagram>')
        } catch (e) {
          if (id !== this.renderId) return
          // While somebody writes, what is there is hardly ever complete: the last drawing stays, or the page would jump at every sign.
          const last = this.dom.classList.contains('md-editing') ? el.querySelector('svg') : null
          const said = document.createElement('div')
          said.className = 'md-diagram-error'
          said.textContent = (e as Error).message
          el.classList.toggle('md-diagram-error', !last)
          el.classList.toggle('md-diagram-old', !!last)
          if (last) el.replaceChildren(last, said)
          else el.textContent = said.textContent
        }
      }
    }
    if (delay) this.timer = window.setTimeout(run, delay)
    // Diagrams take their time, so they start at once.
    else if (this.node.type === n.math_block) later(this.preview!, () => void run())
    else void run()
  }

  refresh(): void {
    this.made?.dispatch({ effects: this.options.reconfigure(this.optionExtensions()) })
    this.draw(0)
  }

  update(node: PMNode, deco: readonly Decoration[], inner: DecorationSource): boolean {
    if (node.type !== this.node.type) return false
    const prev = this.node
    this.node = node
    const next = node.textContent
    const cur = this.made?.state.doc.toString()
    if (cur !== undefined && next !== cur) {
      let from = 0
      let endA = cur.length
      let endB = next.length
      while (from < endA && from < endB && cur.charCodeAt(from) === next.charCodeAt(from)) from++
      while (endA > from && endB > from && cur.charCodeAt(endA - 1) === next.charCodeAt(endB - 1)) { endA--; endB-- }
      this.updating = true
      this.cm.dispatch({ changes: { from, to: endA, insert: next.slice(from, endB) } })
      this.updating = false
    }
    if (this.langInput && document.activeElement !== this.langInput) this.langInput.value = node.attrs.lang
    this.setEditing(deco)
    this.setSearch(inner)
    if (prev !== node) { this.loadLang(); this.draw(node.type === n.fence ? 300 : 60) }
    return true
  }

  setSelection(anchor: number, head: number): void {
    if (this.fixed) return
    this.dom.classList.add('md-editing')
    this.cm.focus()
    this.updating = true
    this.cm.dispatch({ selection: { anchor, head }, scrollIntoView: true })
    this.updating = false
  }

  selectNode(): void { this.dom.classList.add('ProseMirror-selectednode') }
  deselectNode(): void { this.dom.classList.remove('ProseMirror-selectednode') }
  stopEvent(e: Event): boolean { return !/^drag|^drop/.test(e.type) || this.host.contains(e.target as Node) }
  ignoreMutation(): boolean { return true }
  destroy(): void { clearTimeout(this.timer); live.delete(this); this.made?.destroy() }
}

const tocs = new Set<TocView>()
export const refreshTocs = (): void => { for (const v of tocs) v.draw() }

export class TocView implements NodeView {
  dom = document.createElement('div')
  constructor(private ctx: NodeViewContext, onJump: (id: string) => void) {
    this.dom.className = 'md-toc'
    this.dom.contentEditable = 'false'
    this.dom.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a')
      if (!a) return
      e.preventDefault()
      onJump(decodeURIComponent(a.getAttribute('href')!.slice(1)))
    })
    tocs.add(this)
    this.draw()
  }
  draw(): void {
    const h = this.ctx.headings()
    const html = h.length ? tocHtml(h) : `<p class="md-toc-item md-toc-empty">${tr('目录为空：文档中还没有标题', 'No headings yet')}</p>`
    if (this.dom.innerHTML !== html) this.dom.innerHTML = html
  }
  ignoreMutation(): boolean { return true }
  destroy(): void { tocs.delete(this) }
}
