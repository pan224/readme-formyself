/** The editor: owns the ProseMirror view, the source-mode view, and the document's text identity. */
import { history as cmHistory, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands'
import { markdown as cmMarkdown, markdownLanguage } from '@codemirror/lang-markdown'
import { indentUnit, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { search as cmSearch } from '@codemirror/search'
import { Compartment, EditorState as CMState, Transaction as CMTransaction } from '@codemirror/state'
import { EditorView as CM, keymap as cmKeymap } from '@codemirror/view'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { closeHistory, history, undo } from 'prosemirror-history'
import { Fragment, type Node as PMNode } from 'prosemirror-model'
import { AllSelection, EditorState, NodeSelection, Plugin, Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state'
import { tableEditing } from 'prosemirror-tables'
import { EditorView } from 'prosemirror-view'
import { addressEdits, addressKey, rootEdit, type AddressEdit, type NextAddress } from '../../shared/addresses'
import type { Settings } from '../../shared/types'
import { AddressHistory, type Renames } from './address-history'
import { clipboard } from './clipboard'
import { cmHighlighter } from './highlight'
import { equationNumbers, equationsOf } from './equation-numbers'
import { collectEquations, equationAt, equationId, linesOf, onlyLine, texOf, withoutBrackets, withRefs, type Equations } from './equations'
import { imageRefs, type ImageRef } from './image-refs'
import { collectHeadings, type Heading } from './headings'
import { Margin } from './margin'
import { nodesAt, parseInline } from './inline'
import { collectDocLinks, type DocLink } from './doc-links'
import { atOnce, proofread, putRight, type Issue, type Rule } from './proof'
import { filesIn, looseEnds, type Address, type Lost } from './loose-ends'
import { mentionKeeper, staleMentions } from './mention-keeper'
import { collectReferences, leadTo, linkIssues, linkMentions, nameFigures, spellOut, type Named, type Reference } from './figure-links'
import { countKey } from './live-key'
import { followed, followNow, linkKeeper, originFollowed, type LinkHost, type Places } from './link-keeper'
import { firstNumber, type Figures } from './figures'
import { setStyle, styleOf } from './chapters'
import { figureNumbers, figuresIn, tablesIn } from './figure-numbers'
import { captionIssues, collectNumbered, findNumbered, mentionAt, mentionIssues, righted, type Mention, type Numbered } from './mentions'
import { hasMarks, markIssues, proofMarks } from './proof-marks'
import { drawnBy } from './diagrams'
import { collectThings, type Thing } from './things'
import { readable } from '../../shared/outline'
import { docToHtml, forOtherPrograms, renderDoc, renderInline, type HtmlOptions } from './html'
import { appendParagraph, autoPair, clickHandling, editorKeymaps, formulaLines, markdownInputRules, refreshCaret, refreshLive } from './input'
import { ancestor, selectAll } from './commands'
import { behindPicked, pickedPicture } from './picked'
import { focusMarks, inlineOptions, livePreview, tableColumns, type LiveContext } from './live'
import { lockSourceBlocks, refreshSourceBlocks, refreshTocs, renumber, SourceBlockView, TocView, type NodeViewContext } from './nodeviews'
import { knownGround } from './paper'
import { parseMarkdown } from './parse'
import { localFile, resolveSrc, type PathContext } from './paths'
import { hasInline, isSourceBlock, n, schema } from './schema'
import { readOnly } from './read-only'
import { renderMath } from './render'
import { search } from './search'
import { serializeMarkdown, type SerializeOptions } from './serialize'
import { offsetInBlock, posInBlock } from './source-map'
import { emptyOrigin, type Origin } from './origin'
import { buildLong } from './later'
import { isLong, Offscreen } from './offscreen'
import { steadyColumns } from './steady-columns'
import { tableTools } from './table-ui'
import { sourceMath } from './source-math'
import { common } from './diff'
import { changedPlaces, changeMarks, mergeVersions, type Mark } from './versions'

/** Where the reader is in a document. */
export interface Place {
  caret: number
  /** The top-level block at the upper edge of the window, and how much of it is above the edge. */
  block: number
  above: number
  /** Where that block starts, and how it and the next ones begin: a file can be changed by others before it is opened again. */
  from?: number
  near?: string[]
}
const opening = (block: PMNode): string => block.textContent.slice(0, 60)

function placeAt(doc: PMNode, caret: number, block: number, above: number): Place | null {
  if (!block && !above && caret <= 1) return null
  return { caret, block, above, from: doc.resolve(0).posAtIndex(block, 0), near: doc.children.slice(block, block + 3).map(opening) }
}

/** The block a place belongs to now. */
function blockOf(place: Place, doc: PMNode): number {
  const { block, near = [] } = place
  if (near.every((text, k) => block + k < doc.childCount && opening(doc.child(block + k)) === text)) return block
  const all = doc.children.map(opening)
  for (const [k, text] of near.entries()) {
    if (!text) continue
    for (let d = 0; d < all.length; d++) for (const i of [block + k + d, block + k - d]) if (all[i] === text && i >= k) return i - k
  }
  return block
}

/** The blocks in view, and how far each is from the upper edge. */
export type InView = { node: PMNode; index: number; top: number }[]
/** How much of the text the bar above an earlier version covers; the same as in app.css. */
const COVER = 42

/** A document as it was left, to go on with where one was: its text, what can be undone, the selection, the part in view and source mode. */
export interface Sheet {
  state: EditorState
  origin: Origin
  /** See `Editor.past`. */
  past: Origin[]
  savedDoc: PMNode
  savedText: string
  top: { block: number; above: number } | null
  /** In source mode: the offset of the line at the upper edge, and how much of it is above the edge, in pixels. */
  source: { state: CMState; from: number; above: number } | null
  renames: Renames
  /** What it was drawn and read with, see `Editor.look`. */
  look: number
  reading: number
  reader: boolean
}

/** Long documents that stay as they are drawn after another file is opened, so that going back to them is quick. */
const KEPT = 3
/** In place of a `docKey`. No path looks like it. */
const VERSION = ' version'

export interface EditorHost {
  settings(): Settings
  docPath(): string | null
  /** Stays the same for a document while it is open. */
  docId(): string
  /** Tells apart the documents that are open. */
  docKey(): string
  dark(): boolean
  /** Document or selection changed. `doc` is false for selection-only changes. */
  onChange(doc: boolean): void
  onHeadings(h: Heading[]): void
  openLink(href: string): void
  pasteImages(files: File[], pos?: number): void
  dropFiles(files: File[], pos: number): boolean
  dropText(e: DragEvent, pos: number): boolean
  tableMenu(): void
  /** So many places in the text speak of figures by a number that was theirs before something was put in or taken out. */
  onNumbers(count: number, loose: number): void
  /** Extra plugins that need key events before the editor's own keymaps. */
  plugins(): Plugin[]
}

/** Shows for a moment which one is meant. As an animation, because the text editors watch the attributes of what they show. */
function pointAt(el: Element): void {
  const lit = { backgroundColor: 'var(--mark-bg-color)', boxShadow: '0 0 0 3px var(--mark-bg-color)' }
  el.animate([{ ...lit, offset: 0 }, { ...lit, offset: .65 }], { duration: 2600, easing: 'ease-out' })
}

export class Editor implements LiveContext {
  view: EditorView
  source: CM | null = null
  headings: Heading[] = []
  private origin: Origin = emptyOrigin()
  /** Those of texts that were replaced as a whole: undoing that brings their blocks back. */
  private past: Origin[] = []
  private savedDoc: PMNode
  private savedText = ''
  private headingKey = ''
  private sourceOptions = new Compartment()
  typewriter = false
  private sourceDoc: PMNode | null = null
  /** Where the blocks of that stand in the text. */
  private sourceOrigin: Origin | null = null
  private sourceTimer = 0
  private offscreen: Offscreen
  /** The views of long documents that were left, by `docKey`; the one left last is at the end. */
  private kept = new Map<string, EditorView>()
  private shownKey = ''
  /** Count up when settings or the theme change how documents are drawn, and how their Markdown is read. */
  private look = 0
  private reading = 0
  /**
   * The document is only being read: no caret, no signs, and nobody's hand changes anything. Unlike an earlier version it
   * is the document itself, so what comes from outside still arrives, as when another program writes the file.
   */
  reader = false
  /** Such a change is under way. */
  private outside = false
  /** An earlier version is in view, see `peek`. */
  private peeking = false
  /** That version alone, and what the view shows besides it. */
  private peeked: { doc: PMNode; later: { from: number; to: number }[] } | null = null
  /** Places that something is on its way to. */
  private places = new Set<{ from: number; to: number; lost: boolean }>()
  /** The document being loaded, which the view does not show yet. */
  private coming: PMNode | null = null

  constructor(private content: HTMLElement, private sourceHost: HTMLElement, private host: EditorHost) {
    const mount = document.createElement('div')
    content.append(mount)
    const { doc, origin } = parseMarkdown('')
    this.origin = origin
    this.savedDoc = doc
    this.view = this.makeView(mount, this.freshState(doc))
    this.offscreen = new Offscreen(content, this.view.dom, (change) => this.unnoticed(change))
    this.addresses = new AddressHistory(content, (src, doc) => localFile(src, doc === undefined ? this.paths() : { ...this.paths(), docPath: doc }), () => host.docPath())
    this.margin = new Margin(content, {
      view: () => this.view,
      inlineOptions: () => this.inlineOptions(),
      on: () => this.remarks() && !this.source,
      fixed: () => this.peeking || this.reader,
      still: () => this.peeking,
      render: (s) => renderInline(s, this.htmlOptions(false, (src) => this.src(src))),
      openLink: (href) => host.openLink(href),
      unnoticed: (change) => this.unnoticed(change)
    })
    this.margin.use(this.view.dom)
    content.addEventListener('mousedown', (e) => {
      // Clicking the empty area under the text continues the document.
      if (this.reader || e.target !== content && e.target !== this.view.dom) return
      const last = this.view.dom.lastElementChild?.getBoundingClientRect()
      if (!last || e.clientY <= last.bottom || e.button !== 0) return
      e.preventDefault()
      const { state } = this.view
      const tail = state.doc.lastChild!
      if (tail.type === n.paragraph || tail.type === n.heading) this.view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)))
      else appendParagraph(state, this.view.dispatch)
      this.view.focus()
    })
  }

  private unnoticed(change: () => void): void { (this.view as unknown as { domObserver: { stopped(f: () => void): void } }).domObserver.stopped(change) }
  /** For the live preview, see `LiveContext`. */
  remarks(): boolean { return this.host.settings().marginNotes }

  private makeView(mount: HTMLElement, state: EditorState): EditorView {
    const { host } = this
    const editor = this
    const nodeCtx: NodeViewContext = {
      get reader() { return editor.reader },
      settings: () => host.settings(), dark: () => host.dark(), paths: () => this.paths(), headings: () => this.headings, page: (by, extend) => this.page(by, extend)
    }
    const sourceView = (node: PMNode, view: EditorView, getPos: () => number | undefined, deco: any, inner: any) => new SourceBlockView(node, view, getPos, deco, inner, nodeCtx)
    const view: EditorView = new EditorView({ mount }, {
      state,
      editable: () => !this.reader,
      attributes: { id: 'write', class: 'md-write', role: 'textbox', 'aria-multiline': 'true', ...(this.peeking ? { tabindex: '-1', 'aria-readonly': 'true' } : {}) },
      nodeViews: {
        fence: sourceView, math_block: sourceView, html_block: sourceView, front_matter: sourceView,
        toc: () => new TocView(nodeCtx, (id) => this.jumpTo(id))
      },
      dispatchTransaction: (tr) => {
        const before = view.state
        const { state, transactions } = before.applyTransaction(tr)
        const many = view === this.view && this.offscreen?.coming(state.doc, before.doc)
        buildLong(!!many, () => view.updateState(state))
        if (many) this.offscreen.built()
        // Something that was still under way when its document was left.
        if (view !== this.view) return
        const changed = !state.doc.eq(before.doc)
        for (const t of transactions) { const list = followed(t); if (list) this.origin = originFollowed(this.origin, t.before, t.doc, list) }
        // In source mode they are places in the source.
        if (changed && !this.source) this.movePlaces((at) => transactions.reduce((p, t) => t.mapping.map(p, -1), at))
        if (tr.scrolledIntoView) this.offscreen.arrived()
        if (changed) this.offscreen.edited(state.doc, before.doc)
        if (changed && !this.source) this.updateHeadings()
        if (changed || !state.selection.eq(before.selection)) {
          this.margin?.placeSoon()
          if (this.typewriter && !tr.getMeta('pointer') && (changed || host.settings().typewriterAlwaysCenter)) this.centerCaret()
          host.onChange(changed)
        }
        const old = this.addresses?.track(before, tr, state)
        const later = (at: number, side: number) => transactions.reduce((p, t) => (t === tr ? p : t.mapping.map(p, side)), at)
        if (old) this.setAddresses((r) => (old.ranges.map(([a, b]) => [later(a, -1), later(b, 1)]).some(([from, to]) => from <= r.from && r.to <= to) ? this.addresses.current(r, old.at) : null), true)
      },
      handleKeyDown: (_view, e) => /^Page(?:Up|Down)$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey && this.page(e.key === 'PageDown' ? 1 : -1, e.shiftKey),
      handleScrollToSelection: () => {
        const { head, $head } = view.state.selection
        this.offscreen.drawAround($head.index(0))
        this.offscreen.aimAt(view.domAtPos(head).node)
        if (!this.typewriter || !host.settings().typewriterAlwaysCenter) return false
        this.centerCaret()
        return true
      },
      scrollThreshold: { top: 40 + this.cover, bottom: 60, left: 0, right: 0 },
      scrollMargin: { top: 40 + this.cover, bottom: 80, left: 0, right: 0 },
      handleDrop: (view, e, _slice, moved) => {
        if (moved) return false
        const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? view.state.selection.from
        const files = [...(e.dataTransfer?.files ?? [])]
        return files.length ? host.dropFiles(files, pos) : host.dropText(e, pos)
      }
    })
    return view
  }

  // LiveContext
  inline() {
    const s = this.host.settings()
    return { math: s.inlineMath, sub: s.subscript, sup: s.superscript, highlight: s.highlight }
  }
  src(src: string): string { return resolveSrc(src, this.paths()) }
  /** For pictures whose file has another name or place now, as they are loaded: the address that the element on the page was loaded from. */
  private readonly sameAs = new Map<string, string>()
  /**
   * What the element of a picture is known by. A file that was moved or renamed is the same picture: the element that shows it
   * stays, instead of a new one that reads and decodes the file once more while the old one is thrown away, which with hundreds
   * of large pictures stops the page for half a second. One that is made later loads from where the file is.
   */
  shownAs(url: string): string { return this.sameAs.get(url) ?? url }
  samePicture(from: string, to: string): void {
    if (this.sameAs.size > 20_000) this.sameAs.clear()
    if (from !== to) this.sameAs.set(to, this.shownAs(from))
  }

  inlineOptions() { return inlineOptions(this.view.state, this) }

  readonly margin: Margin
  readonly addresses: AddressHistory
  /** See `PathContext.versions`. */
  readonly imageVersions = new Map<string, number>()
  paths(): PathContext { return { docPath: this.host.docPath(), rootUrl: this.frontMatter('typora-root-url'), versions: this.imageVersions } }

  /** For the live preview, see `LiveContext`. */
  pictures(): { onPaper: boolean; captions: boolean } { const s = this.host.settings(); return { onPaper: s.picturesOnPaper, captions: s.pictureCaptions } }

  /** In source mode the positions are those in a document made of the text. */
  imageRefs(doc = this.written()): ImageRef[] { return imageRefs(doc, this.inlineOptions()) }
  /** The document as it is now. */
  written(): PMNode { return this.source ? parseMarkdown(this.source.state.doc.toString()).doc : this.view.state.doc }

  /**
   * Gives images (and links) new addresses, and with `others` those that stand elsewhere: behind `[name]:` or in any tag.
   * With `quiet` it is no undo step, and blocks that were not edited otherwise keep their exact text.
   */
  setAddresses(next: (ref: ImageRef) => string | null | undefined, quiet: boolean, others?: NextAddress): number {
    const { source } = this
    // The page out of view takes part, or going back to it would bring the old addresses as an edit of its own, to be undone.
    if (!source || quiet) {
      const { doc } = this.view.state
      const { edits, by } = this.newAddresses(doc, next, others)
      if (edits.length) {
        const { tr } = this.view.state
        for (const e of [...edits].reverse()) tr.replaceWith(e.from, e.to, schema.text(e.text))
        // What is typed next must not join an undo step that holds older addresses.
        if (quiet) closeHistory(tr.setMeta('addToHistory', false))
        this.view.dispatch(tr)
        if (quiet) this.origin = this.withAddresses(this.origin, doc, this.view.state.doc, by).origin
      }
      if (!source) return edits.length
    }
    const { doc, origin } = parseMarkdown(source.state.doc.toString())
    const { edits, by } = this.newAddresses(doc, next, others)
    if (!edits.length) return 0
    const { tr } = EditorState.create({ doc })
    for (const e of [...edits].reverse()) tr.replaceWith(e.from, e.to, schema.text(e.text))
    const { changes } = this.withAddresses(origin, doc, tr.doc, by)
    source.dispatch({ changes, annotations: CMTransaction.addToHistory.of(!quiet) })
    return changes.length
  }

  /** Files were moved, by nobody's typing here: what led to them does so again, also in what undoing brings back. Returns whether anything changed. */
  readdress(addresses: Record<string, string>): boolean {
    this.addresses.rename({ addresses })
    const next: NextAddress = (address, around) => addresses[addressKey(address, around)]
    const { rootUrl } = this.paths()
    const changed = this.setAddresses((r) => next(r.written, r.around), true, next) > 0
    // Pictures with a `/` in front are somewhere else now, although nothing has changed where they stand.
    if (this.paths().rootUrl !== rootUrl) this.refresh()
    return changed
  }

  /** The changes in `doc` for new addresses, and the same for its text, where `by` finds them. */
  private newAddresses(doc: PMNode, next: (ref: ImageRef) => string | null | undefined, others?: NextAddress): { edits: AddressEdit[]; by: NextAddress } {
    const known = new Map<string, string>()
    const refs = this.imageRefs(doc)
    const edits = refs.flatMap((r): AddressEdit[] => {
      let to = next(r)
      if (!to) return []
      const inner = to.replace(/^<(.*)>$/, '$1')
      // In HTML the quotes already allow spaces. Whoever has put angle brackets around it goes on needing them.
      if (r.around === 'attribute') to = inner.replace(/&/g, '&amp;')
      else if (r.around === 'brackets') to = `<${inner}>`
      else if (r.kind === 'wave') { to = inner; try { to = decodeURIComponent(inner) } catch { /* it has a percent sign of its own */ } }
      if (to === doc.textBetween(r.from, r.to)) return []
      known.set(addressKey(r.written, r.around), r.around === 'bare' && r.kind !== 'wave' ? to : inner)
      return [{ from: r.from, to: r.to, text: to }]
    })
    if (others) doc.descendants((node, pos) => {
      if (node.type === n.front_matter) { const e = rootEdit(node.textContent, pos + 1, others); if (e) edits.push(e); return false }
      if (!hasInline(node) && node.type !== n.html_block && node.type !== n.link_def) return !node.isTextblock
      for (const e of addressEdits(node.textContent, others)) {
        const [from, to] = [pos + 1 + e.from, pos + 1 + e.to]
        if (!refs.some((r) => r.from <= from && to <= r.to)) edits.push({ from, to, text: e.text })
      }
      return false
    })
    return { edits: edits.sort((a, b) => a.from - b.from), by: (address, around) => known.get(addressKey(address, around)) ?? others?.(address, around) }
  }

  /** After a change of addresses alone, makes the same change in the remembered text of the blocks. All at once: one address may be a part of another, or become what another was. */
  private withAddresses(origin: Origin, before: PMNode, now: PMNode, by: NextAddress): { origin: Origin; changes: { from: number; to: number; insert: string }[] } {
    const changes: { from: number; to: number; insert: string }[] = []
    if (now.childCount !== before.childCount) return { origin, changes }
    const index = new Map(before.children.map((c, i) => [c, i]))
    let at = 0
    const blocks = origin.blocks.map((b) => {
      const start = at + b.sep.length
      at = start + b.src.length
      const i = index.get(b.node)
      if (i === undefined || now.child(i) === b.node) return b
      const edits = addressEdits(b.src, by)
      const src = [...edits].reverse().reduce((s, e) => s.slice(0, e.from) + e.text + s.slice(e.to), b.src)
      const { doc } = parseMarkdown(src)
      if (doc.childCount !== 1 || !doc.child(0).eq(now.child(i))) return b
      changes.push(...edits.map((e) => ({ from: start + e.from, to: start + e.to, insert: e.text })))
      return { ...b, node: now.child(i), src }
    })
    const text = blocks.map((b) => b.sep + b.src).join('')
    return { origin: { ...origin, blocks, text: text ? text + origin.tail : '' }, changes }
  }

  /** An input method is at work; changing the text now would break it off. */
  get composing(): boolean { return this.view.composing }
  /** Resolves once none is. */
  async composed(): Promise<void> {
    while (this.composing) await new Promise((r) => { this.content.addEventListener('compositionend', () => setTimeout(r, 60), { once: true }); setTimeout(r, 1000) })
  }

  /** The block at the upper edge of the window, and how much of it is above the edge. */
  private atTop(): { block: number; above: number } | null {
    if (this.content.scrollTop <= 0) return null
    const edge = this.content.getBoundingClientRect().top
    const block = [...this.view.dom.children].findIndex((el) => el.getBoundingClientRect().bottom > edge)
    if (block < 0) return null
    const { top, height } = this.view.dom.children[block].getBoundingClientRect()
    return { block, above: (edge - top) / (height || 1) }
  }
  private bringToTop({ block, above }: { block: number; above: number }): void {
    const box = this.view.dom.children[block]?.getBoundingClientRect()
    if (box) this.offscreen.scrollBy(box.top + above * box.height - this.content.getBoundingClientRect().top, true)
  }

  /** What is in view, for `keepStill`. */
  get inView(): InView {
    if (this.source) return []
    const { doc } = this.view.state
    const { top, bottom } = this.content.getBoundingClientRect()
    const out: InView = []
    for (const [index, el] of [...this.view.dom.children].entries()) {
      const box = el.getBoundingClientRect()
      if (box.top >= bottom || index >= doc.childCount) break
      if (box.bottom > top) out.push({ node: doc.child(index), index, top: box.top - top })
    }
    return out
  }
  /** After the text has changed: moves it so that the first block that was in view and is the same now stands where it stood. */
  keepStill(before: InView): void {
    const all = this.view.state.doc.children
    let found: { at: number; top: number } | null = null
    for (const { node, index, top } of before) {
      const same = all.flatMap((x, i) => (x.eq(node) ? [i] : []))
      if (!same.length) continue
      const at = same.reduce((a, b) => (Math.abs(b - index) < Math.abs(a - index) ? b : a))
      // One that is there only once is certain to be the same.
      if (same.length === 1) { found = { at, top }; break }
      found ??= { at, top }
    }
    if (!found) return
    this.offscreen.drawAround(found.at)
    this.offscreen.scrollBy(this.view.dom.children[found.at].getBoundingClientRect().top - this.content.getBoundingClientRect().top - found.top)
  }

  private get cover(): number { return this.peeking ? COVER : 0 }

  /** Runs a change of layout and keeps the line at the top of the window where it is. */
  keepPlace(change: () => void): void {
    this.offscreen.keep(change)
  }

  /** Where the reader is, or null at the very start. */
  get place(): Place | null {
    if (this.source) return this.placeInSource(this.source)
    const caret = this.view.state.selection.from
    const { block, above } = this.atTop() ?? { block: 0, above: 0 }
    return placeAt(this.view.state.doc, caret, block, above)
  }
  private placeInSource(cm: CM): Place | null {
    const { doc, origin } = parseMarkdown(cm.state.doc.toString())
    /** The block an offset is in, where that begins in the document, and how far into its text the offset is. */
    const find = (offset: number) => {
      let at = 0
      let pos = 0
      for (const [i, { node, src, sep }] of origin.blocks.entries()) {
        at += sep.length
        if (offset < at + src.length || i === origin.blocks.length - 1) return { i, pos, node, src, inside: Math.max(0, Math.min(offset - at, src.length)) }
        at += src.length
        pos += node.nodeSize
      }
      return null
    }
    const edge = this.sourceHost.getBoundingClientRect().top - cm.documentTop
    const top = edge > 0 ? find(cm.lineBlockAtHeight(edge).from) : null
    const head = find(cm.state.selection.main.head)
    return placeAt(doc, head ? head.pos + posInBlock(head.node, head.src, head.inside) : 0, top?.i ?? 0, top ? top.inside / (top.src.length || 1) : 0)
  }
  set place(p: Place) { this.goTo(p, this.view.state.tr) }
  /** Goes to a place, as part of a change of the document if there is one. With `selection` the caret does not go by the place. */
  private goTo(p: Place, tr: Transaction, selection?: Selection): void {
    const { doc } = tr
    const block = blockOf(p, doc)
    const moved = p.from === undefined || block >= doc.childCount ? 0 : doc.resolve(0).posAtIndex(block, 0) - p.from
    this.view.dispatch(tr.setSelection(selection ?? Selection.near(doc.resolve(Math.max(0, Math.min(p.caret + moved, doc.content.size))))))
    this.offscreen.drawAround(block)
    if (block || p.above) this.bringToTop({ block, above: p.above })
  }

  /** Reads one top-level scalar from the YAML front matter. */
  frontMatter(key: string): string | null {
    const first = (this.coming ?? this.view?.state.doc)?.firstChild
    if (first?.type !== n.front_matter) return null
    const m = new RegExp(`^${key}:[ \\t]*(.+?)[ \\t]*$`, 'm').exec(first.textContent)
    return m ? m[1].replace(/^(["'])(.*)\1$/, '$2') : null
  }

  private freshState(doc: PMNode): EditorState {
    const settings = () => this.host.settings()
    return EditorState.create({
      doc,
      selection: Selection.atStart(doc),
      plugins: [
        ...this.host.plugins(),
        livePreview(this),
        pickedPicture(this),
        tableColumns(this),
        figureNumbers(this),
        equationNumbers(() => settings().numberAllMath, renumber),
        mentionKeeper(this, (count, loose) => this.host.onNumbers(count, loose)),
        linkKeeper(this, { places: (state) => this.placesIn(state), links: () => this.linkMode }),
        focusMarks(this),
        // What a command, a click or a drop would change. New addresses are no undo step.
        new Plugin({ filterTransaction: (tr) => !this.reader || !tr.docChanged || this.outside || tr.getMeta('addToHistory') === false }),
        markdownInputRules(),
        formulaLines(),
        // The browser does not show it if the document begins or ends with a block that is an editor of its own.
        new Plugin({ props: { attributes: (state): Record<string, string> => (state.selection instanceof AllSelection ? { class: 'md-all' } : {}) } }),
        autoPair(settings),
        clickHandling((href) => this.host.openLink(href)),
        clipboard({
          settings, inline: () => this.inlineOptions(), serialize: () => this.serializeOptions(),
          toHtml: (d) => forOtherPrograms(renderDoc(d, this.htmlOptions(false))),
          pasteImages: (files) => this.host.pasteImages(files), place: () => ({ doc: this.host.docPath(), tab: this.host.docId() }), today: (text) => this.addresses.sinceCopied(text)
        }),
        ...editorKeymaps(this, settings),
        history({ newGroupDelay: 400 }),
        search(),
        proofMarks(),
        dropCursor({ class: 'md-dropcursor', width: 2, color: false }),
        gapCursor(),
        tableEditing(),
        steadyColumns(),
        tableTools(this.content, () => this.host.tableMenu())
      ]
    })
  }

  /** What can be read, but not changed. */
  private fixedState(doc: PMNode, marks: Mark[]): EditorState {
    const settings = () => this.host.settings()
    /** Words that came later stand in the text as well, and columns must be wide enough for both. */
    const later = new Map<PMNode, string>()
    for (const m of marks) if (!m.block && m.kind === 'new') { const { parent } = doc.resolve(m.from); later.set(parent, (later.get(parent) ?? '') + m.text) }
    return EditorState.create({
      doc,
      selection: Selection.atStart(doc),
      plugins: [
        readOnly(), livePreview(this), tableColumns(this, (cell) => later.get(cell) ?? ''), figureNumbers(this), equationNumbers(() => settings().numberAllMath, renumber), clickHandling((href) => this.host.openLink(href)),
        clipboard({
          settings, inline: () => this.inlineOptions(), serialize: () => this.serializeOptions(),
          toHtml: (d) => forOtherPrograms(renderDoc(d, this.htmlOptions(false))), pasteImages: () => {}, later: () => this.peeked?.later ?? [], place: () => ({ doc: this.host.docPath(), tab: this.host.docId() }), today: (text) => this.addresses.sinceCopied(text)
        }),
        search(), changeMarks(doc, marks, (s) => renderInline(s, this.htmlOptions(false, (src) => this.src(src))))
      ]
    })
  }

  serializeOptions(): SerializeOptions {
    const s = this.host.settings()
    return { headingStyle: s.headingStyle, bulletMarker: s.bulletMarker, orderedDelimiter: s.orderedDelimiter }
  }

  htmlOptions(standalone: boolean, src: (s: string) => string = (s) => s, dark = this.host.dark()): HtmlOptions {
    return { inline: this.inlineOptions(), diagrams: drawnBy(this.host.settings()), dark, src, standalone, equations: equationsOf(this.view.state) }
  }

  private showState(state: EditorState): void {
    const { doc } = state
    buildLong(isLong(doc), () => {
      this.pickView(state)
      this.offscreen.show(doc)
      this.view.updateState(state)
    })
    this.offscreen.built()
    this.coming = null
    this.margin.place()
  }

  /**
   * Shows an earlier version of the document, which nobody can change. The document has been left before and comes back
   * with `resume`. With `marked`, what has gone since and what has come is shown as well. Returns the
   * positions of the blocks that changed; of several side by side only the first.
   */
  peek(text: string, now: Sheet, marked: boolean): number[] {
    const { doc: before } = parseMarkdown(text)
    const { doc, marks } = marked ? mergeVersions(before, now.source ? parseMarkdown(now.source.state.doc.toString()).doc : now.state.doc, this.inline()) : { doc: before, marks: [] }
    this.peeking = true
    this.peeked = { doc: before, later: marks.filter((m) => m.block && m.kind === 'new').map(({ from, to }) => ({ from, to })) }
    this.origin = emptyOrigin()
    this.savedDoc = this.coming = doc
    this.showState(this.fixedState(doc, marks))
    this.updateHeadings()
    this.host.onChange(false)
    return changedPlaces(doc, marks)
  }
  /**
   * Goes from the block at `blocks[last]` to the one after or before it; if the reader has gone elsewhere since, from
   * there. With 0 it only goes anywhere if none of them is in view, and then to the nearest. Returns which it is.
   */
  stepTo(blocks: number[], last: number, by: -1 | 0 | 1): number {
    if (!blocks.length) return -1
    const { view, content } = this
    const element = (i: number) => view.nodeDOM(blocks[i]) as HTMLElement
    const indexOf = (i: number) => view.state.doc.resolve(blocks[i]).index(0)
    const outside = content.getBoundingClientRect()
    const box = { top: outside.top + COVER, bottom: outside.bottom, height: outside.height - COVER }
    // Asking for something inside a block out of view would lay it out, so the block has to do.
    const spans = blocks.map((_, i) => {
      const outer = view.dom.children[indexOf(i)].getBoundingClientRect()
      const near = outer.bottom > box.top && outer.top < box.bottom
      const { top, bottom } = near ? element(i).getBoundingClientRect() : outer
      return { top: top - box.top, bottom: bottom - box.top }
    })
    const inView = (i: number) => !!spans[i] && spans[i].bottom > 4 && spans[i].top < box.height - 4
    let to: number
    if (!by) {
      const seen = spans.findIndex((_, i) => inView(i))
      if (seen >= 0) return seen
      to = spans.reduce((best, s, i) => (Math.abs(s.top) < Math.abs(spans[best].top) ? i : best), 0)
    } else if (inView(last)) to = (last + by + blocks.length) % blocks.length
    else to = by > 0 ? Math.max(0, spans.findIndex((s) => s.top > 0)) : (spans.findLastIndex((s) => s.top < 0) + blocks.length) % blocks.length
    this.offscreen.drawAround(indexOf(to))
    content.scrollTop += element(to).getBoundingClientRect().top - box.top - 60
    if (by) element(to).animate([{ outline: '3px solid var(--primary-color)', outlineOffset: '3px' }, { outline: '3px solid transparent', outlineOffset: '3px' }], 900)
    return to
  }

  /** Replaces the document and forgets history. */
  load(text: string, caret = 0): void {
    this.leaveSource()
    this.peeking = false
    this.past = []
    const { doc, origin } = parseMarkdown(text)
    this.origin = origin
    this.savedDoc = doc
    this.savedText = text.replace(/\r\n?/g, '\n')
    this.coming = doc
    const state = this.freshState(doc)
    this.showState(state)
    if (caret) this.view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(Math.min(caret, doc.content.size)))))
    this.updateHeadings()
    this.content.scrollTop = 0
    this.host.onChange(true)
  }

  /** Takes the document away. What comes next has to be `load` or `resume`; until then it is still on the page. */
  leave(): Sheet {
    if (!this.source) this.findOrigin()
    const { source: cm, view, origin, past, savedDoc, savedText, look, reading, reader } = this
    // What is typed when it is back is an undo step of its own.
    const state = view.state.apply(markIssues(closeHistory(view.state.tr), [], null))
    const sheet: Sheet = { state, origin, past, savedDoc, savedText, look, reading, reader, renames: this.addresses.take(), top: cm ? null : this.atTop(), source: null }
    if (cm) {
      const edge = this.sourceHost.getBoundingClientRect().top - cm.documentTop
      const line = cm.lineBlockAtHeight(Math.max(0, edge))
      sheet.source = { state: cm.state, from: line.from, above: edge - line.top }
      this.closeSource(cm)
    }
    return sheet
  }

  /** The Markdown of a document that was left. */
  textOf({ state, origin, source }: Sheet): string {
    return source ? source.state.doc.toString() : serializeMarkdown(state.doc, origin, this.serializeOptions()).text
  }

  /** Shows a document again as it was when it was left. */
  resume(sheet: Sheet): void {
    const { state, source, top } = sheet
    const { doc } = state
    this.origin = sheet.origin
    this.savedDoc = sheet.savedDoc
    this.savedText = sheet.savedText
    this.addresses.put(sheet.renames)
    this.peeking = false
    this.past = sheet.past
    this.coming = doc
    this.showState(state)
    if (sheet.look !== this.look) refreshLive(this.view)
    else if (sheet.reader !== this.reader) refreshCaret(this.view)
    this.updateHeadings()
    if (source) {
      this.openSource(source.state)
      this.source!.dispatch({ effects: [CM.scrollIntoView(source.from, { y: 'start', yMargin: -source.above }), this.sourceOptions.reconfigure(this.sourceExtensions())] })
      this.readSource()
      return
    }
    this.content.scrollTop = 0
    this.offscreen.drawAround(top?.block ?? 0)
    if (top) this.bringToTop(top)
    if (sheet.reading !== this.reading) this.reread()
    this.host.onChange(false)
  }

  /** Puts the view in place that needs the least redrawing for `state`: updating it draws only what differs. */
  private pickView(state: EditorState): void {
    const key = this.peeking ? VERSION : this.host.docKey()
    const left = this.shownKey
    if (key === left) return
    this.shownKey = key
    const next = this.kept.get(key)
    this.kept.delete(key)
    const keep = left !== '' && left !== VERSION && this.offscreen.isLong
    // The code blocks of a version cannot be edited, so it has a view of its own.
    if (!next && !keep && key !== VERSION && left !== VERSION) return
    const old = this.view
    this.view = next ?? this.makeView(document.createElement('div'), state)
    const { dom } = this.view
    // Width and spelling are set on the element itself.
    dom.style.cssText = old.dom.style.cssText
    dom.spellcheck = old.dom.spellcheck
    if (old.dom.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    old.dom.replaceWith(dom)
    this.offscreen.use(dom)
    this.margin.use(dom)
    if (!keep) { old.destroy(); return }
    // Lets its tools notice that it is out of the window.
    old.updateState(old.state)
    this.kept.set(left, old)
    for (const [oldest, view] of this.kept) { if (this.kept.size <= KEPT) break; this.kept.delete(oldest); view.destroy() }
  }

  /** The document was closed. Its view, tens of megabytes of a long one, would otherwise stay until as many others have been opened. */
  letGo(key: string): void {
    this.kept.get(key)?.destroy()
    this.kept.delete(key)
  }

  /** Applies new text as one undoable edit, touching only the blocks that differ. With `stay` the reader stays where they are, although all between the first and the last change is new on the page. */
  replaceText(text: string, stay = false): void { this.fromOutside(() => this.replace(text, stay)) }
  private fromOutside(change: () => void): void {
    const { linkMode } = this
    this.outside = true
    if (linkMode === 'user') this.linkMode = 'outside'
    try { change() } finally { this.outside = false; this.linkMode = linkMode }
  }
  /** See `LinkHost`. */
  private linkMode: ReturnType<LinkHost['links']> = 'user'
  private replace(text: string, stay: boolean): void {
    if (this.source) {
      const old = this.source.state.doc.toString()
      let a = 0
      while (a < old.length && old[a] === text[a]) a++
      let b = 0
      while (b < Math.min(old.length, text.length) - a && old.at(-1 - b) === text.at(-1 - b)) b++
      this.source.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) } })
      return
    }
    const { doc, origin } = parseMarkdown(text)
    const old = this.view.state.doc
    let a = 0
    while (a < old.childCount && a < doc.childCount && old.child(a).eq(doc.child(a))) a++
    let b = 0
    while (b < old.childCount - a && b < doc.childCount - a && old.child(old.childCount - 1 - b).eq(doc.child(doc.childCount - 1 - b))) b++
    if (a < old.childCount || a < doc.childCount) {
      const { tr, selection } = this.view.state
      const [was, now] = [old.children.slice(a, old.childCount - b), doc.children.slice(a, doc.childCount - b)]
      const start = old.resolve(0).posAtIndex(a, 0)
      const place = stay ? this.place : null
      if (place) {
        const after = replaceBlocks(tr, start, was, now)
        const [$anchor, $head] = [selection.anchor, selection.head].map((at) => tr.doc.resolve(Math.max(0, Math.min(after(at), tr.doc.content.size))))
        this.goTo(place, tr, selection instanceof TextSelection && !selection.empty ? TextSelection.between($anchor, $head) : Selection.near($head))
      } else this.view.dispatch(tr.replaceWith(start, start + was.reduce((s, x) => s + x.nodeSize, 0), now))
    }
    // Same content, but the kept nodes are the old objects: line the origin up with them by index.
    const now = this.view.state.doc
    if (now.childCount === origin.blocks.length) origin.blocks.forEach((o, i) => { o.node = now.child(i) })
    // One that is written as it was keeps what it was before its links were put in or followed: an undo may still lead there.
    const known = new Map(this.origin.blocks.map((b) => [b.node, b]))
    for (const o of origin.blocks) { const b = known.get(o.node); if (b?.was && b.src === o.src) o.was = b.was }
    this.past = [this.origin, ...this.past].slice(0, 12)
    this.origin = origin
  }

  /** Rebuilds the document after a setting changed how Markdown is read. */
  reparse(): void {
    this.reading++
    if (!this.peeking) this.reread()
  }
  private reread(): void {
    if (this.source) return
    const clean = !this.dirty
    this.replaceText(this.getText())
    if (clean) this.markSaved(this.savedText)
  }

  /** Chooses the text that the document has most of its blocks from. */
  private findOrigin(): void {
    if (!this.past.length) return
    const here = new Set(this.view.state.doc.children)
    const all = [this.origin, ...this.past].map((o) => ({ o, blocks: o.blocks.filter((b) => here.has(b.node)).length }))
    const best = all.reduce((a, b) => (b.blocks > a.blocks ? b : a)).o
    this.past = all.map((x) => x.o).filter((o) => o !== best)
    this.origin = best
  }

  getText(): string {
    if (this.source) return this.source.state.doc.toString()
    this.findOrigin()
    return serializeMarkdown(this.view.state.doc, this.origin, this.serializeOptions()).text
  }

  markSaved(text = this.getText()): void {
    if (!this.source) this.findOrigin()
    if (!this.source) this.origin = serializeMarkdown(this.view.state.doc, this.origin, this.serializeOptions()).origin
    // The page still shows the document from before source mode, to which undoing leads back.
    this.savedDoc = this.source ? parseMarkdown(text).doc : this.view.state.doc
    this.savedText = text
  }

  get dirty(): boolean {
    return this.source ? this.source.state.doc.toString() !== this.savedText : !this.view.state.doc.eq(this.savedDoc)
  }
  /** After `replaceText`: a text that reads the same as the saved one, but is written in another way, still has to be saved. */
  compareSpelling(): void {
    if (this.source) return
    const same = this.getText() === this.savedText
    if (same === this.dirty) this.savedDoc = same ? this.view.state.doc : parseMarkdown('\u0000').doc
  }
  /** Marks recovered text as not matching the file on disk. */
  markUnsaved(): void { this.savedDoc = parseMarkdown('\u0000').doc; this.savedText = '\u0000' }

  private updateHeadings(): void {
    const h = collectHeadings(this.view.state.doc, this.inlineOptions())
    const key = JSON.stringify(h.map((x) => [x.level, x.text]))
    this.headings = h
    if (key !== this.headingKey) { this.headingKey = key; refreshTocs() }
    this.host.onHeadings(h)
  }

  /** In source mode: reads the headings from the text as it is now. */
  private readSource(): void {
    clearTimeout(this.sourceTimer)
    this.sourceTimer = 0
    if (!this.source) return
    const { doc: read, origin } = parseMarkdown(this.source.state.doc.toString())
    // Blocks that read as before stay the same objects, so that what is known about them need not be worked out again.
    const doc = this.sourceDoc = sameBlocks(this.document, read)
    this.sourceOrigin = origin
    this.headings = this.withOffsets(collectHeadings(doc, this.inlineOptions()), origin)
    this.host.onHeadings(this.headings)
    this.host.onChange(false)
  }
  /** What a proofreader would mark. Only for the page that can be edited. */
  issues(choice: ReadonlyMap<string, string>): Issue[] | null {
    if (!this.canProof) return null
    return [...this.numberIssues(), ...proofread(this.view.state.doc, this.inlineOptions(), choice)].sort((a, b) => a.from - b.from || a.to - b.to)
  }
  /** Whether the text on the page is the one that is written. */
  get canProof(): boolean { return !this.source && !this.peeking }
  /** The files that the document leads to. */
  filesIn(): Address[] { return filesIn(this.view.state.doc, this.inlineOptions()) }
  /** What is still open, by what is known of those files. */
  looseEnds(files: ReadonlyMap<string, Lost>): Issue[] {
    const { state } = this.view
    return looseEnds(state.doc, this.inlineOptions(), { ...this.placesIn(state), equations: equationsOf(state), files, numbers: this.numberIssues() })
  }
  private numberIssues(): Issue[] {
    const { state } = this.view
    const { headings, named } = this.placesIn(state)
    const [opts, figures, tables] = [this.inlineOptions(), figuresIn(state), tablesIn(state)]
    return [...captionIssues(state.doc, opts, figures, tables), ...mentionIssues(state.doc, opts, righted(this.numbered(), figures, tables), staleMentions(state)), ...linkIssues(state.doc, opts, headings, righted(named, figures, tables))]
  }
  /** What a link with `#` can lead to. */
  private placesIn(state: EditorState): Places { return this.placesOf(state.doc, equationsOf(state), inlineOptions(state, this), figuresIn(state)) }
  private placesOf(doc: PMNode, equations: Equations, opts = this.inlineOptions(), figures?: Figures): Places {
    const { pictureCaptions } = this.host.settings()
    const headings = collectHeadings(doc, opts)
    const things = collectThings(doc, opts, { captions: pictureCaptions, diagrams: drawnBy(this.host.settings()), equations, figures })
    return { headings, named: nameFigures(things, collectNumbered(doc, opts, things, equations, true), headings) }
  }
  /** What the figure, table or formula at a place is called: 图 2 复位时序. */
  nameAt(pos: number): string { const x = this.placesIn(this.view.state).named.find((x) => x.pos === pos && x.kind !== 'formula'); return x ? `${x.written} ${x.text}`.trim() : '' }
  /** What the text can refer to. */
  references(): Reference[] { const { state } = this.view; return collectReferences(this.placesIn(state).named, equationsOf(state)) }
  /** Makes links of the numbers that were written by hand, in one step for undoing. `left`: those that may mean something else. */
  linkNumbers(): { count: number; left: number; formulas: number; undo: () => boolean } {
    const { state } = this.view
    const link = (named: readonly Named[]) => linkMentions(state.doc, this.inlineOptions(), named, this.numbered(), staleMentions(state))
    const { named } = this.placesIn(state)
    let { edits, count, left } = link(named)
    let formulas = 0
    // A link to a formula reads well everywhere, but with a `\label` in it the formula itself would not.
    if (edits.some((x) => x.text.includes('](#eq-'))) {
      const spelt = spellOut(state.doc, this.inlineOptions(), this.headings, equationsOf(state))
      if (spelt.edits.length) {
        ({ edits, count, left } = link([...named.filter((x) => x.kind !== 'formula'), ...spelt.named]))
        edits = [...edits, ...spelt.edits].sort((a, b) => a.from - b.from)
        formulas = spelt.formulas
      }
    }
    if (edits.length) this.keepPlace(() => this.change(edits))
    return { count, left, formulas, undo: this.undoing() }
  }
  /** How figures, tables and formulas are counted, as `styleOf` says it. */
  get countedBy(): string | null { return styleOf(this.view.state.doc) }
  /** The captions below diagrams count by chapter, by hand, and the pictures beside them do not. */
  get countsTwoWays(): boolean { const { list } = figuresIn(this.view.state); return list.some((x) => !x.line) && list.some((x) => x.number === null && !!x.line?.says?.chapter) }
  /**
   * Counts figures, tables and formulas by chapter, as 1-1 or 1.1, or through the whole text, in one step for undoing, with all that
   * speaks of them. `left`: sentences that may mean something else. `apart`: numbers that stand beside no figure or table, or count in a way of their own.
   */
  countBy(sep: '-' | '.' | null): { left: number; apart: number; undo: () => boolean } {
    const { view } = this
    const { doc } = view.state
    const tr = setStyle(closeHistory(view.state.tr), sep && firstNumber(doc, this.inlineOptions(), sep))
    if (tr.docChanged) this.keepPlace(() => {
      view.dispatch(tr.setMeta(countKey, true))
      const edits = this.numberIssues().filter(atOnce).flatMap((x) => x.edits).sort((a, b) => b.from - a.from)
      if (edits.length) {
        const more = view.state.tr.setMeta('appendedTransaction', tr)
        for (const e of edits) more.insertText(e.text, e.from, e.to)
        view.dispatch(more)
        this.origin = originFollowed(this.origin, more.before, more.doc, edits)
      }
      view.dispatch(closeHistory(view.state.tr))
    })
    const { state } = view
    const apart = [figuresIn(state), tablesIn(state)].reduce((sum, x) => sum + x.apart, 0)
    return { left: staleMentions(state).length, apart, undo: this.undoing() }
  }
  /** Whether numbers of formulas are written as LaTeX does it. */
  hasLabels(): boolean { const { state } = this.view; return !!spellOut(state.doc, this.inlineOptions(), this.headings, equationsOf(state)).edits.length }
  /** Writes the numbers of formulas so that other programs read them as well, instead of `\label` and `\eqref`. */
  spellNumbers(): { formulas: number; links: number; undo: () => boolean } {
    const { state } = this.view
    const { edits, formulas, links } = spellOut(state.doc, this.inlineOptions(), this.headings, equationsOf(state))
    if (edits.length) this.keepPlace(() => this.change(edits))
    return { formulas, links, undo: this.undoing() }
  }
  /** Takes the last step back, but says no once the text has changed again. */
  private undoing(): () => boolean {
    const { doc } = this.view.state
    return () => this.view.state.doc === doc && !this.source && !this.peeking && undo(this.view.state, this.view.dispatch)
  }
  private numbered(): Numbered[] { const { state } = this.view; return collectNumbered(state.doc, this.inlineOptions(), this.things(), equationsOf(state)) }
  /** The figure, table or formula that the text speaks of at a point of the window. */
  mentionAt(x: number, y: number): { mention: Mention; to: Numbered; range: Range } | null {
    if (this.source) return null
    const { view } = this
    const at = view.posAtCoords({ left: x, top: y })
    const mention = at && mentionAt(view.state.doc, this.inlineOptions(), at.pos)
    if (!mention) return null
    const range = document.createRange()
    const [a, b] = [view.domAtPos(mention.from, 1), view.domAtPos(mention.to, -1)]
    range.setStart(a.node, a.offset)
    range.setEnd(b.node, b.offset)
    if (![...range.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 2)) return null
    const stale = staleMentions(view.state).find((s) => s.from === mention.from)
    if (stale && stale.now === null || !stale && mention.foreign) return null
    const to = findNumbered(this.numbered(), stale ? { kind: stale.kind, number: stale.now! } : mention)
    return to ? { mention, to, range } : null
  }
  /** What has a number, by itself, for a look at it from elsewhere. */
  async figureHtml({ kind, number, pos }: Numbered): Promise<{ text: string; html: string }> {
    const { state } = this.view
    const equations = equationsOf(state)
    let node = state.doc.nodeAt(pos)
    let list = equations.list.filter((x) => x.pos === pos)
    // Of several lines only the one that is meant.
    const line = kind === 'formula' && linesOf({ ...equations, list }).find((x) => x.plan.rows.length > 1 && withoutBrackets(x.shown) === withoutBrackets(number))
    if (line) [node, list] = [n.math_block.create(null, schema.text(onlyLine(line))), []]
    const text = kind === 'formula' ? '' : this.things().find((x) => x.pos === pos && x.number.endsWith(number))?.text ?? ''
    if (!node) return { text, html: '' }
    return { text, html: await docToHtml(schema.node('doc', null, [node]), { ...this.htmlOptions(false, (s) => this.src(s)), equations: { ...equations, list, all: equations.all && !line }, pictures: { captions: false, numbers: false, ground: (s) => (this.host.settings().picturesOnPaper ? knownGround(this.src(s)) ?? null : null) } }) }
  }
  markIssues(issues: Issue[], now: Issue | null): void {
    const { state } = this.view
    if (!this.peeking && (issues.length || hasMarks(state))) this.view.dispatch(markIssues(state.tr, issues, now))
  }
  /** Changes the text without taking the focus; one step for undoing. */
  change(edits: { from: number; to: number; text: string }[]): void {
    const tr = closeHistory(this.view.state.tr)
    for (const e of [...edits].sort((a, b) => b.from - a.from)) if (e.text) tr.insertText(e.text, e.from, e.to); else tr.delete(e.from, e.to)
    this.view.dispatch(tr)
    // A few letters in a table are no reason to set all of it anew.
    this.origin = originFollowed(this.origin, tr.before, tr.doc, edits)
    this.view.dispatch(closeHistory(this.view.state.tr))
  }
  /** The block that something on the page belongs to: a diagram, a formula, a table. */
  blockShowing(el: Element): { pos: number; node: PMNode } | null {
    const dom = el.closest('.md-end-block, figure.md-table-fig, table')
    if (!dom || !this.view.dom.contains(dom)) return null
    const $pos = this.view.state.doc.resolve(this.view.posAtDOM(dom, 0))
    if ($pos.nodeAfter && this.view.nodeDOM($pos.pos) === dom) return { pos: $pos.pos, node: $pos.nodeAfter }
    for (let d = $pos.depth; d > 0; d--) { const pos = $pos.before(d); const own = this.view.nodeDOM(pos); if (own instanceof Element && own.contains(dom)) return { pos, node: $pos.node(d) } }
    return null
  }
  /** Changes the source of a diagram on the page, in one step for undoing. Only what is different is written anew. */
  changeSource(drawing: Element, change: (code: string) => string): boolean {
    const at = this.blockShowing(drawing)
    if (!at || at.node.type !== n.fence) return false
    const old = at.node.textContent
    const text = change(old)
    if (text === old) return false
    let [from, end] = [0, 0]
    while (from < Math.min(old.length, text.length) && old[from] === text[from]) from++
    while (end < Math.min(old.length, text.length) - from && old.at(-1 - end) === text.at(-1 - end)) end++
    this.keepPlace(() => this.change([{ from: at.pos + 1 + from, to: at.pos + 1 + old.length - end, text: text.slice(from, text.length - end) }]))
    return true
  }
  private renumber(tr: Transaction, ignored: (x: Issue) => boolean): { count: number; ignored: string[] } {
    const list = this.numberIssues().filter((x) => atOnce(x) && !ignored(x))
    for (const e of list.flatMap((x) => x.edits).sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
    return { count: list.length, ignored: [] }
  }
  /** Puts right all of a kind that proofreading finds, in one step for undoing. `undo` says no once the text has changed again. */
  putRight(rule: Rule, choice: ReadonlyMap<string, string>, ignored: (x: Issue) => boolean): { count: number; ignored: string[]; undo: () => boolean } {
    const tr = closeHistory(this.view.state.tr)
    const done = rule === 'number' ? this.renumber(tr, ignored) : putRight(tr, rule, this.inlineOptions(), choice, ignored)
    if (done.count) {
      this.keepPlace(() => this.view.dispatch(tr))
      this.view.dispatch(closeHistory(this.view.state.tr))
    }
    return { ...done, undo: this.undoing() }
  }
  /** Brings a place in the text into view, unless it is there. The caret stays where it is, since it would show the signs around it. */
  showPlace(pos: number): void {
    this.offscreen.drawAround(this.view.state.doc.resolve(pos).index(0))
    const { node } = this.view.domAtPos(pos)
    // The source of a picture or a note is out of sight, but beside it stands what is shown for it.
    let el = node instanceof Element ? node : node.parentElement!
    const seen = (x: Element | null) => (x?.getClientRects().length ? x : null)
    if (seen(el)) { const at = this.view.coordsAtPos(pos); if (at.bottom > at.top) { this.bring(at, node); return } }
    while (!seen(el)) el = seen(el.nextElementSibling) ?? seen(el.previousElementSibling) ?? el.parentElement!
    this.bring(el.getBoundingClientRect(), el)
  }
  private bring(at: { top: number; bottom: number }, node: Node): void {
    const { content } = this
    const room = content.getBoundingClientRect()
    if (at.top < room.top + this.cover + 30 || at.bottom > room.bottom - 60) {
      content.scrollTo({ top: content.scrollTop + at.top - room.top - this.cover - room.height / 3 })
      this.offscreen.aimAt(node)
    }
    this.offscreen.arrived()
  }
  /** Pictures, tables, formulas and open tasks. */
  things(): Thing[] {
    const { pictureCaptions, numberAllMath } = this.host.settings()
    const doc = this.source && this.sourceDoc || this.view.state.doc
    const shown = doc === this.view.state.doc
    const equations = shown ? equationsOf(this.view.state) : collectEquations(doc, numberAllMath)
    const things = collectThings(doc, this.inlineOptions(), { captions: pictureCaptions, diagrams: drawnBy(this.host.settings()), equations, figures: shown ? figuresIn(this.view.state) : undefined })
    return this.source && this.sourceOrigin ? this.withOffsets(things, this.sourceOrigin) : things
  }
  showThing(i: number): void {
    if (this.source) {
      if (this.sourceTimer) this.readSource()
      this.toLine(this.things()[i]?.offset ?? 0)
      return
    }
    const to = this.things()[i]
    if (!to) return
    // Somebody who goes to a task wants to write something about it; in other blocks the caret would open the source.
    if (to.kind === 'task' && !this.peeking) {
      this.view.dispatch(this.view.state.tr.setSelection(Selection.near(this.view.state.doc.resolve(to.pos + 1 + (this.view.state.doc.nodeAt(to.pos)!.firstChild?.nodeSize ?? 1) - 1), -1)))
      this.view.focus()
    }
    this.showBlock(to.pos)
  }
  /** The links that may lead to other documents. */
  docLinks(): DocLink[] {
    const links = collectDocLinks(this.source && this.sourceDoc || this.view.state.doc, this.inlineOptions())
    return this.source && this.sourceOrigin ? this.withOffsets(links, this.sourceOrigin) : links
  }
  /** Goes to one of them, by its index, and shows for a moment which one it is. The caret stays. */
  showDocLink(i: number): void {
    if (this.source && this.sourceTimer) this.readSource()
    const to = this.docLinks()[i]
    if (!to) return
    if (this.source) { this.toLine(to.offset ?? 0); this.pointAtLine(to.offset ?? 0) } else this.pointAtLink(to.pos)
  }
  private withOffsets<T extends { pos: number }>(headings: T[], origin: Origin): (T & { offset?: number })[] {
    let at = 0
    let pos = 0
    let i = 0
    return headings.map((h) => {
      for (; i < origin.blocks.length && pos + origin.blocks[i].node.nodeSize <= h.pos; i++) { at += origin.blocks[i].sep.length + origin.blocks[i].src.length; pos += origin.blocks[i].node.nodeSize }
      const b = origin.blocks[i]
      if (!b) return h
      const inside = h.pos === pos ? 0 : b.src.lastIndexOf('\n', Math.max(0, offsetInBlock(b.node, b.src, h.pos + 1 - pos) - 1)) + 1
      return { ...h, offset: at + b.sep.length + inside }
    })
  }

  /** The document, in source mode as it was read last. */
  get document(): PMNode { return this.peeking && this.peeked ? this.peeked.doc : (this.source && this.sourceDoc) || this.view.state.doc }

  jumpToHeading(i: number): void {
    let h = this.headings[i]
    if (!h) return
    if (!this.source) { this.jumpToPos(h.pos + 1); return }
    // The text may have changed since its headings were read.
    if (this.sourceTimer) { this.readSource(); h = this.headings.find((x) => x.id === h.id) ?? h }
    this.toLine(h.offset ?? 0)
  }
  private toLine(offset: number): void {
    const at = Math.min(offset, this.source!.state.doc.length)
    this.source!.dispatch({ selection: { anchor: at }, effects: CM.scrollIntoView(at, { y: 'start', yMargin: 20 }) })
    this.source!.focus()
  }

  /** Index of the heading the caret is under, or -1. */
  currentHeading(): number {
    if (this.source) { const at = this.source.state.selection.main.head; return this.headings.findLastIndex((h) => (h.offset ?? Infinity) <= at) }
    const pos = this.view.state.selection.from
    return this.headings.findLastIndex((h) => h.pos < pos)
  }

  /** What the part of an address after `#` leads to: a heading, a figure or table by its caption, or a formula by its label. */
  leadsTo(id: string): { heading: Heading } | { figure: Named } | { formula: string; pos: number } | null {
    const page = this.document
    const equations = this.source ? collectEquations(page, this.host.settings().numberAllMath) : equationsOf(this.view.state)
    const to = leadTo(id, this.headings, this.placesOf(page, equations).named)
    if (to) return to
    const want = readable(id).toLowerCase()
    const formula = [...equations.labels].find(([label]) => equationId(label).toLowerCase() === want)
    return formula ? { formula: formula[1].shown, pos: formula[1].pos } : null
  }
  jumpTo(id: string): boolean {
    if (this.sourceTimer) this.readSource()
    const to = this.leadsTo(id)
    if (!to) return false
    if ('heading' in to) { this.jumpToHeading(this.headings.indexOf(to.heading)); return true }
    const pos = 'figure' in to ? to.figure.pos : to.pos
    if (this.source) this.toLine(this.things().find((x) => x.pos === pos)?.offset ?? 0)
    else this.showBlock(pos)
    return true
  }
  /** The formula with a label, drawn. */
  formula(label: string): string {
    const eqs = equationsOf(this.view.state)
    const to = eqs.labels.get(label)
    const at = to && equationAt(eqs, to.pos)
    const line = at && linesOf({ ...eqs, list: [at] }).find((x) => x.plan.rows.length > 1 && x.row.labels.includes(label))
    return to ? renderMath(withRefs(line ? onlyLine(line) : texOf(eqs, at, to.node.textContent), eqs.labels), true, true) : ''
  }
  /** Brings a block into view and points at it. The caret stays where it is: in the block it would open its source. */
  showBlock(pos: number): void {
    const { view, content } = this
    this.offscreen.drawAround(view.state.doc.resolve(pos).index(0))
    const el = view.nodeDOM(pos)
    if (!(el instanceof HTMLElement)) return
    const [box, room] = [el.getBoundingClientRect(), content.getBoundingClientRect()]
    const free = room.height - this.cover - box.height
    content.scrollTo({ top: content.scrollTop + box.top - room.top - this.cover - Math.max(30, Math.min(free / 2, room.height / 3)) })
    this.offscreen.aimAt(el)
    this.offscreen.arrived()
    // No class, which would be a change to the document for ProseMirror.
    el.animate([{ backgroundColor: 'color-mix(in srgb, var(--primary-color) 22%, transparent)' }, { backgroundColor: 'color-mix(in srgb, var(--primary-color) 0%, transparent)' }], { duration: 1600, easing: 'ease-in' })
  }
  jumpToPos(pos: number): void {
    const { state } = this.view
    this.view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(Math.min(pos, state.doc.content.size)))))
    this.view.focus()
    const { $from } = this.view.state.selection
    this.offscreen.drawAround($from.index(0))
    // A code block only draws the lines in view, so it has to say where the line will be.
    const code = isSourceBlock($from.parent) ? CM.findFromDOM(this.view.nodeDOM($from.before()) as HTMLElement) : null
    const top = (code ? code.documentTop + code.lineBlockAt(Math.min($from.parentOffset, code.state.doc.length)).top : this.view.coordsAtPos($from.pos).top) - this.content.getBoundingClientRect().top
    this.content.scrollTo({ top: this.content.scrollTop + top - 30 - this.cover })
    this.offscreen.aimAt(this.view.domAtPos($from.pos).node)
    this.offscreen.arrived()
  }
  /**
   * Goes a page further, as somebody reads: two lines of the last page stay in view, and the caret comes along. The
   * browser would move the caret and let the page follow it, which was anything from nothing to more than a page.
   */
  page(by: 1 | -1, extend = false): boolean {
    if (this.source) return false
    const { content, view } = this
    const line = this.lineHeight
    const box = content.getBoundingClientRect()
    const top = box.top + this.cover
    const { head, anchor, $head } = view.state.selection
    const caret = isSourceBlock($head.parent) ? null : view.coordsAtPos(head)
    const moved = this.turn(by)
    const go = (to: number) => {
      const { doc, tr } = view.state
      view.dispatch(tr.setSelection(extend ? TextSelection.between(doc.resolve(anchor), doc.resolve(to)) : Selection.near(doc.resolve(to), by)).setMeta('pointer', true))
      if (!view.hasFocus() || document.activeElement?.closest('.cm-editor')) view.focus()
    }
    if (Math.abs(moved) < 1) { go((by > 0 ? Selection.atEnd(view.state.doc) : Selection.atStart(view.state.doc)).head); return true }
    // Where it stood on the screen, or the nearest line of text to that.
    const [low, high] = [top + line, box.top + content.clientHeight - line]
    const middle = this.typewriter ? (low + high) / 2 : Math.min(high, Math.max(low, caret ? (caret.top + caret.bottom) / 2 : low))
    const at = this.textNear(middle, caret?.left)
    // Nothing but a long piece of code: the caret waits where it is.
    if (at !== null) go(at)
    return true
  }
  private get lineHeight(): number { return parseFloat(getComputedStyle(this.view.dom).lineHeight) || 28 }
  /** Moves the text by pages without two lines, or by so many lines. Returns by how many pixels it did. */
  turn(pages: number, lines = 0): number {
    const { content, offscreen } = this
    const line = this.lineHeight
    const { top } = content.getBoundingClientRect()
    offscreen.drawAround(offscreen.firstBelow(pages + lines > 0 ? top + content.clientHeight : top + this.cover))
    const from = content.scrollTop
    offscreen.scrollBy(pages * (content.clientHeight - this.cover - 2 * line) + lines * line)
    return content.scrollTop - from
  }
  /** The place in the text nearest to a height in the window. Code, formulas and diagrams are none, because they would open. */
  private textNear(middle: number, x?: number): number | null {
    const { content, view } = this
    const line = this.lineHeight
    const box = content.getBoundingClientRect()
    const top = box.top + this.cover
    const [low, high] = [top + line, box.top + content.clientHeight - line]
    const left = x ?? view.dom.getBoundingClientRect().left + parseFloat(getComputedStyle(view.dom).paddingLeft) + 1
    for (let away = 0; away < high - low; away += line / 2) {
      for (const y of away ? [middle + away, middle - away] : [middle]) {
        if (y < low || y > high) continue
        const at = view.posAtCoords({ left, top: y })
        // Beside a line, as at the name of a note, it is the line that is meant.
        const $place = at && view.state.doc.resolve(at.pos)
        const $at = $place && !$place.parent.isTextblock ? Selection.near($place, 1).$head : $place
        if (!$at?.parent.isTextblock || isSourceBlock($at.parent)) continue
        const c = view.coordsAtPos($at.pos)
        if (c.top >= top && c.bottom <= box.top + content.clientHeight) return $at.pos
      }
    }
    return null
  }

  /** Begins or ends reading. The caret waits where it is, but whoever has read on goes on writing where they are now. */
  setReader(on: boolean): void {
    if (this.reader === on || this.source || this.peeking) return
    const { view, content } = this
    this.reader = on
    lockSourceBlocks()
    refreshCaret(view)
    this.margin.placeSoon()
    if (on) { (document.activeElement as HTMLElement | null)?.blur(); return }
    const { top } = content.getBoundingClientRect()
    const el = view.dom.children[view.state.selection.$head.index(0)]?.getBoundingClientRect()
    if (el && (el.bottom < top || el.top > top + content.clientHeight)) {
      const at = this.textNear(top + this.lineHeight)
      if (at !== null) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at))).setMeta('pointer', true))
    }
    view.focus()
  }
  /** How far a line of the window is in the document: the block it crosses, and which part of that is above it. */
  blockAt(y: number): { block: number; above: number } {
    const all = this.view.dom.children
    const block = Math.min(this.offscreen.firstBelow(y), this.view.state.doc.childCount - 1)
    const { top, height } = all[block].getBoundingClientRect()
    return { block, above: Math.min(1, Math.max(0, (y - top) / (height || 1))) }
  }
  /** Brings a block to the upper edge of the window, or the place in it that is so far down. */
  showTop(block: number, above: number): void {
    if (!block && !above) { this.content.scrollTop = 0; return }
    this.offscreen.drawAround(block)
    const { top, height } = this.view.dom.children[block].getBoundingClientRect()
    this.offscreen.scrollBy(top + above * height - this.content.getBoundingClientRect().top - (above ? 0 : 24))
  }
  /** The middle of the first line of text that ends below a height in the window, if there is one near. */
  lineBelow(y: number): number | null {
    const { view } = this
    const left = view.dom.getBoundingClientRect().left + parseFloat(getComputedStyle(view.dom).paddingLeft) + 4
    for (let down = 0; down < 72; down += 8) {
      const at = view.posAtCoords({ left, top: y + down })
      if (!at || !view.state.doc.resolve(at.pos).parent.isTextblock) continue
      const { top, bottom } = view.coordsAtPos(at.pos)
      if (bottom > y && top < y + 80) return (top + bottom) / 2
    }
    return null
  }
  /** Brings the selection into view while something else has the focus. */
  reveal(): void {
    const { $from } = this.view.state.selection
    this.offscreen.drawAround($from.index(0))
    const c = this.view.coordsAtPos($from.pos)
    const box = this.content.getBoundingClientRect()
    if (c.top < box.top + 60 || c.bottom > box.bottom - 40) this.content.scrollBy({ top: c.top - box.top - box.height / 3 })
    this.offscreen.aimAt(this.view.domAtPos($from.pos).node)
    this.offscreen.arrived()
  }
  /** Moves to a zero-based source line, e.g. from a folder search result. */
  jumpToLine(line: number): void {
    if (this.source) {
      const l = this.source.state.doc.line(Math.min(line + 1, this.source.state.doc.lines))
      this.source.dispatch({ selection: { anchor: l.from }, effects: CM.scrollIntoView(l.from, { y: 'center' }) })
      this.source.focus()
      return
    }
    this.jumpToOffset(offsetOfLine(this.getText(), line))
  }

  /**
   * Goes to a link that was found in the file, and shows for a moment which one it is. The text here may be another one by
   * now, so the same link is looked for, as near to that place as there is one.
   */
  jumpToLink(line: number, { source, at }: { source: string; at: number }): void {
    const text = this.source ? this.source.state.doc.toString() : this.getText()
    const want = offsetOfLine(text, line) + at
    const [before, after] = [text.lastIndexOf(source, want), text.indexOf(source, want)]
    const found = before < 0 || after >= 0 && after - want < want - before ? after : before
    if (found < 0) { this.jumpToLine(line); return }
    if (this.source) {
      this.source.dispatch({ selection: { anchor: found }, effects: CM.scrollIntoView(found, { y: 'center' }) })
      this.source.focus()
      this.pointAtLine(found)
      return
    }
    // The caret goes to the beginning of the line: in the link it would show its signs.
    this.jumpToOffset(text.lastIndexOf('\n', found - 1) + 1)
    this.pointAtLink(this.posOfOffset(found))
  }
  /** In source mode. The line is drawn when the view has gone there. */
  private pointAtLine(offset: number): void {
    this.source!.requestMeasure({
      read: (v) => { const { node } = v.domAtPos(Math.min(offset, v.state.doc.length)); return (node instanceof Element ? node : node.parentElement)?.closest('.cm-line') },
      write: (row) => { if (row) pointAt(row) }
    })
  }
  private pointAtLink(pos: number): void {
    const { view } = this
    const $pos = view.state.doc.resolve(pos)
    this.offscreen.drawAround($pos.index(0))
    // One in a block of HTML has the place of the block.
    const block = $pos.depth && $pos.parent.isTextblock ? view.nodeDOM($pos.before()) : view.nodeDOM(pos)
    if (!(block instanceof HTMLElement)) return
    // By its words, since the signs in front of them are hidden and have no place on the page.
    // With formatting in it, it consists of several elements.
    const from = pos - $pos.start()
    const link = $pos.parent.isTextblock ? nodesAt(parseInline($pos.parent.textContent, this.inlineOptions()), from, from + 1).find((x) => x.from === from && (x.type === 'link' || x.type === 'html')) : undefined
    const parts = link ? [...block.querySelectorAll('[data-href]')].filter((x) => { const at = view.posAtDOM(x, 0) - $pos.start(); return at >= link.openEnd && at < link.closeStart && x.getBoundingClientRect().width > 0 }) : []
    if (!parts.length) parts.push(block)
    this.bring(parts[0].getBoundingClientRect(), parts[0])
    parts.forEach(pointAt)
  }

  centerCaret(): void {
    requestAnimationFrame(() => {
      const block = this.view.state.selection.$head.index(0)
      this.offscreen.drawAround(block)
      this.offscreen.drawNew(block)
      const active = document.activeElement?.closest('.cm-editor') ? window.getSelection()?.getRangeAt(0).getBoundingClientRect() : null
      const { head } = this.view.state.selection
      const here = this.view.coordsAtPos(head)
      // Behind the source of a picture that would be the picture.
      const c = active?.height ? active : here.bottom - here.top > 3 * this.lineHeight ? this.view.coordsAtPos(head, -1) : here
      const box = this.content.getBoundingClientRect()
      this.content.scrollBy({ top: (c.top + c.bottom) / 2 - box.top - box.height / 2 })
    })
  }

  /** Runs a command as an undo step of its own, or with `joined` as part of the one just before. */
  /** Everything on the page. Where nothing can be written the library takes over what the browser has selected, but loses a table, a list or code at the end by that; so it is told as well. */
  selectAll(): boolean {
    if (!this.view.editable) getSelection()!.selectAllChildren(this.view.dom)
    return this.run(selectAll)
  }
  /** Nothing is selected any more, on a page that is only read. */
  selectNone(): void {
    const { state } = this.view
    if (!state.selection.empty) this.view.dispatch(state.tr.setSelection(Selection.near(state.selection.$from)))
    getSelection()!.removeAllRanges()
  }
  run(cmd: Command, joined = false): boolean {
    const ok = cmd(this.view.state, (tr) => {
      if (joined || !tr.docChanged) { this.view.dispatch(tr); return }
      this.view.dispatch(closeHistory(tr))
      this.view.dispatch(closeHistory(this.view.state.tr))
    }, this.view)
    this.view.focus()
    return ok
  }

  private movePlaces(map: (at: number) => number): void {
    for (const p of this.places) [p.from, p.to] = [map(p.from), map(p.to)]
  }
  /** Notes where something belongs that is not there yet. The function returned puts it there, whatever has been typed or selected meanwhile. */
  reserve(pos?: number): (text: string | string[]) => void {
    const put = this.reserved(pos)
    return (text) => this.fromOutside(() => put([text].flat()))
  }
  private reserved(pos?: number): (text: string[]) => void {
    const selection = () => { const { from, to } = this.source ? this.source.state.selection.main : this.view.state.selection; return { from, to, lost: false } }
    const caret = selection()
    const place = pos === undefined ? caret : { from: pos, to: pos, lost: false }
    this.places.add(caret).add(place)
    return (text) => {
      this.places.delete(caret)
      this.places.delete(place)
      if (!text.join('')) return
      const now = selection()
      if (!caret.lost && now.from === caret.from && now.to === caret.to) { this.insertAt(text, pos === undefined ? undefined : place.to); return }
      // The caret is with something else by now, and stays there. Between page and source mode nothing tells where the place was.
      const to = place.lost ? now.to : place.to
      if (this.source) { this.source.dispatch({ changes: { from: to, insert: this.lined(this.source, to, text) } }); return }
      const { state } = this.view
      const { tr } = state
      const $to = state.doc.resolve(to)
      if ($to.parent.isTextblock && !isSourceBlock($to.parent)) this.fill(tr, to, text)
      else {
        const at = $to.depth ? $to.after(1) : to
        this.fill(tr.insert(at, n.paragraph.create()), at + 1, text)
      }
      this.view.dispatch(closeHistory(tr.setSelection(state.selection.map(tr.doc, tr.mapping))))
      this.view.dispatch(closeHistory(this.view.state.tr))
    }
  }

  /** Puts a text at a place. Several, as pictures are that come together, get a paragraph each where nothing else stands, or none of them would have a caption. Returns the end. */
  private fill(tr: Transaction, at: number, text: string[]): number {
    const $at = tr.doc.resolve(at)
    const alone = $at.parent.type === n.paragraph && !$at.parent.content.size && !ancestor($at, (x) => x.type === n.list_item)
    const [first, ...more] = alone ? text : [text.join(' ')]
    tr.insertText(first, at)
    if (more.length) tr.insert(at + first.length + 1, more.map((x) => n.paragraph.create(null, schema.text(x))))
    return at + first.length + more.reduce((sum, x) => sum + x.length + 2, 0)
  }
  /** The same in source mode. */
  private lined(cm: CM, at: number, text: string[]): string { return text.join(cm.state.doc.lineAt(at).text.trim() ? ' ' : '\n\n') }

  insertAt(text: string | string[], pos?: number): void {
    const parts = [text].flat()
    if (!this.source && pos === undefined) behindPicked(this.view)
    if (this.source) { this.source.dispatch(this.source.state.replaceSelection(this.lined(this.source, this.source.state.selection.main.from, parts))); this.source.focus(); return }
    const { state } = this.view
    let tr = state.tr
    let at = Math.min(pos ?? state.selection.from, state.doc.content.size)
    const $p = state.doc.resolve(at)
    if (isSourceBlock($p.parent) || !$p.parent.isTextblock) {
      at = $p.depth ? $p.after(1) : at
      tr = tr.insert(at, n.paragraph.create())
      at++
    } else if (pos === undefined) tr = tr.deleteSelection()
    const end = this.fill(tr, at, parts)
    this.view.dispatch(closeHistory(tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView()))
    this.view.dispatch(closeHistory(this.view.state.tr))
    this.view.focus()
  }

  selectedNode(): PMNode | null {
    const s = this.view.state.selection
    return s instanceof NodeSelection ? s.node : null
  }

  focus(): void { (this.source ?? this.view).focus() }

  /** Re-reads settings, theme and paths everywhere they affect rendering. */
  refresh(): void {
    if (!this.peeking) this.shownKey = this.host.docKey()
    this.look++
    // They were drawn with the settings of before.
    for (const view of this.kept.values()) view.destroy()
    this.kept.clear()
    refreshLive(this.view)
    refreshSourceBlocks()
    this.offscreen.measureSoon()
    this.margin.placeSoon()
    this.updateHeadings()
    this.view.dom.spellcheck = this.host.settings().spellcheck
    this.source?.dispatch({ effects: this.sourceOptions.reconfigure(this.sourceExtensions()) })
  }

  // Source mode ---------------------------------------------------------------------------------

  private sourceExtensions() {
    const s = this.host.settings()
    return [indentUnit.of(' '.repeat(s.indentSize)), CMState.tabSize.of(s.indentSize), CM.contentAttributes.of({ spellcheck: String(s.spellcheck) })]
  }

  /** Top-level block containing a text offset, with its document position and start offset. */
  /** Moves to an offset in the document's Markdown. */
  private jumpToOffset(target: number): void { this.jumpToPos(this.posOfOffset(target)) }
  /** The place on the page of one in the Markdown. */
  private posOfOffset(target: number): number {
    const { origin } = serializeMarkdown(this.view.state.doc, this.origin, this.serializeOptions())
    let text = 0
    let pos = 0
    let last = { pos: 0, start: 0, src: '', node: this.view.state.doc.firstChild! }
    for (const b of origin.blocks) {
      const start = text + b.sep.length
      if (start > target) break
      last = { pos, start, src: b.src, node: b.node }
      text = start + b.src.length
      pos += b.node.nodeSize
    }
    return last.pos + posInBlock(last.node, last.src, Math.min(target - last.start, last.src.length))
  }

  toggleSource(): boolean {
    if (this.source) this.leaveSource()
    else this.enterSource()
    this.focus()
    this.host.onChange(false)
    return !!this.source
  }

  private enterSource(): void {
    const { state } = this.view
    const { text, origin } = serializeMarkdown(state.doc, this.origin, this.serializeOptions())
    this.origin = origin
    const index = state.selection.$from.index(0)
    let at = 0
    for (let i = 0; i <= index && i < origin.blocks.length; i++) at += origin.blocks[i].sep.length + (i < index ? origin.blocks[i].src.length : 0)
    const $f = state.selection.$from
    const block = origin.blocks[index]
    if ($f.depth && block) at += offsetInBlock(block.node, block.src, $f.pos - $f.before(1))
    // Carry an unsaved state across: in source mode "dirty" is a text comparison.
    if (!this.dirty) this.savedText = text
    this.openSource(CMState.create({
      doc: text,
      selection: { anchor: Math.min(at, text.length) },
      extensions: [
        cmKeymap.of([indentWithTab, ...historyKeymap, ...defaultKeymap.filter((k) => !/^(Mod|Alt)-/.test(k.key ?? '') || /Arrow|Home|End|Backspace|Delete|Mod-a/.test(k.key!))]),
        cmHistory(), CM.lineWrapping, cmSearch({ top: true }),
        cmMarkdown({ base: markdownLanguage, codeLanguages: languages, extensions: sourceMath }),
        syntaxHighlighting(cmHighlighter),
        this.sourceOptions.of(this.sourceExtensions()),
        CM.updateListener.of((u) => { if (u.docChanged) { this.movePlaces((at) => u.changes.mapPos(at, -1)); clearTimeout(this.sourceTimer); this.sourceTimer = window.setTimeout(() => this.readSource(), 300) } if (u.docChanged || u.selectionSet) this.host.onChange(u.docChanged) })
      ]
    }))
    this.source!.dispatch({ effects: CM.scrollIntoView(Math.min(at, text.length), { y: 'center' }) })
    this.sourceOrigin = origin
    this.headings = this.withOffsets(this.headings, origin)
    this.host.onHeadings(this.headings)
  }

  private openSource(state: CMState): void {
    for (const p of this.places) p.lost = true
    this.content.hidden = true
    this.sourceHost.hidden = false
    this.source = new CM({ parent: this.sourceHost, state })
  }
  private closeSource(cm: CM): void {
    for (const p of this.places) p.lost = true
    this.source = null
    this.sourceDoc = this.sourceOrigin = null
    clearTimeout(this.sourceTimer)
    this.sourceTimer = 0
    cm.destroy()
    this.sourceHost.hidden = true
    this.content.hidden = false
  }

  private leaveSource(): void {
    const cm = this.source
    if (!cm) return
    const text = cm.state.doc.toString()
    const head = cm.state.selection.main.head
    const wasDirty = text !== this.savedText
    this.closeSource(cm)
    // The new text gets its origin only when it is there.
    this.linkMode = 'wait'
    try { this.replaceText(text) } finally { this.linkMode = 'user' }
    this.updateHeadings()
    if (!wasDirty) this.savedDoc = this.view.state.doc
    // The text differs from the file although it reads as the same document, so no document counts as saved.
    else if (this.view.state.doc.eq(this.savedDoc)) this.savedDoc = parseMarkdown('\u0000').doc
    this.jumpToOffset(head)
    this.view.dispatch(followNow(this.view.state))
  }
}

/** Puts `now` in the place of the blocks `was`, but leaves those alone that are in both. Returns where a position is afterwards. */
function replaceBlocks(tr: Transaction, start: number, was: readonly PMNode[], now: readonly PMNode[]): (at: number) => number {
  const known = new Map<string, PMNode[]>()
  /** Equal blocks become the same one. */
  const only = (x: PMNode): PMNode => {
    const key = x.type.name + x.textContent
    const list = known.get(key) ?? []
    if (!list.length) known.set(key, list)
    return list.find((y) => y.eq(x)) ?? (list.push(x), x)
  }
  const kept = [...common(was.map(only), now.map(only)), [was.length, now.length]]
  /** In the document of before: where a change begins and ends, how much longer all is behind it, and the blocks. */
  const parts: { from: number; to: number; shift: number; old: readonly PMNode[]; fresh: readonly PMNode[] }[] = []
  let [i, k, pos, shift] = [0, 0, start, 0]
  const size = (list: readonly PMNode[]) => list.reduce((s, x) => s + x.nodeSize, 0)
  for (const [x, y] of kept) {
    const [old, fresh] = [was.slice(i, x), now.slice(k, y)]
    if (old.length || fresh.length) { parts.push({ from: pos, to: pos + size(old), shift, old, fresh }); shift += size(fresh) - size(old) }
    pos += size(old) + (was[x]?.nodeSize ?? 0)
    ;[i, k] = [x + 1, y + 1]
  }
  for (const p of [...parts].reverse()) tr.replaceWith(p.from, p.to, p.fresh)
  return (at) => {
    const p = parts.findLast((x) => x.from <= at)
    if (!p) return at
    if (at >= p.to) return at + p.shift + size(p.fresh) - size(p.old)
    // In a block that has changed: at the same words.
    let from = p.from
    let index = 0
    while (from + p.old[index].nodeSize <= at) from += p.old[index++].nodeSize
    const old = p.old[index]
    const alike = (x: PMNode) => { const [s, t] = [old.textContent, x.textContent]; let n = 0; while (n < s.length && s[n] === t[n]) n++; let m = 0; while (m < Math.min(s.length, t.length) - n && s.at(-1 - m) === t.at(-1 - m)) m++; return x.type === old.type ? n + m : -1 }
    const to = p.fresh.length === p.old.length ? index : p.fresh.reduce((best, x, n) => (alike(x) > alike(p.fresh[best]) ? n : best), 0)
    const next = p.fresh[to]
    const base = p.from + p.shift + size(p.fresh.slice(0, to))
    if (!next) return base
    const inside = at - from - 1
    const first = old.content.findDiffStart(next.content)
    const last = old.content.findDiffEnd(next.content)
    if (first === null || !last || inside <= first) return base + 1 + inside
    return base + 1 + (inside >= last.a ? inside + last.b - last.a : first)
  }
}

/** `doc` with those blocks of `old` that are equal, at the start and at the end. */
function sameBlocks(old: PMNode, doc: PMNode): PMNode {
  const [was, now] = [old.children, [...doc.children]]
  let a = 0
  while (a < was.length && a < now.length && was[a].eq(now[a])) { now[a] = was[a]; a++ }
  for (let i = was.length, k = now.length; i > a && k > a && was[i - 1].eq(now[k - 1]);) now[--k] = was[--i]
  return doc.copy(Fragment.from(now))
}

function offsetOfLine(text: string, line: number): number {
  let at = 0
  for (let i = 0; i < line; i++) {
    const next = text.indexOf('\n', at)
    if (next < 0) break
    at = next + 1
  }
  return at
}
