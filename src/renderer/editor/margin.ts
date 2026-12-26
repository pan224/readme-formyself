/**
 * Notes beside the text: what the author says to the author, in the cinnabar of an old proof reader's brush, and the
 * footnotes. In the file the first are comments (`<!-- … -->`), of which a ring is left in the text. Where the window
 * has no room beside the text there is only the ring.
 *
 * The notes stand in a layer of their own, not in the text, so nothing in it moves because of them. Only those near
 * the window are there: asking where something is in a block out of view would lay that block out.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { TextSelection, type Command } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { tr } from '../../shared/i18n'
import { nodesAt, parseInline, type InlineNode, type InlineOptions } from './inline'
import { treeAt, type LiveContext } from './live'
import { perBlock } from './per-block'
import { REMARK_DRAWN, remarkOf } from './remarks'
import { hasInline, n } from './schema'

/** Wider than this they are no longer read at a glance, and narrower they are all line breaks. The text makes way for the one in the middle. */
const [WIDEST, WANTED, NARROWEST] = [262, 224, 176]
/** Between the text and its notes, between them and the edge, and from one to the next. */
const [GAP, EDGE, APART] = [30, 18, 12]
const ANCHORS = '.md-remark, .md-remark-src, sup.md-footnote[data-ref]'

export interface MarginHost {
  view(): EditorView
  inlineOptions(): InlineOptions
  /** Notes are wanted, and there is a page to have them on. */
  on(): boolean
  /** Nothing can be changed. */
  fixed(): boolean
  /** An earlier version is in view: the text stays where it was. */
  still(): boolean
  render(paragraph: string): string
  openLink(href: string): void
  /** Changes the page without the editor taking it for an edit. */
  unnoticed(change: () => void): void
}

const has = (list: InlineNode[], text: string): boolean => list.some((x) => x.type === 'footnote' || (x.type === 'comment' && remarkOf(text.slice(x.from, x.to)) !== null) || has(x.children, text))
/** What a block has to do with notes: whether there is one to show beside it, and the footnotes it holds. */
const notesIn = perBlock((block, opts) => {
  let beside = false
  const notes: PMNode[] = []
  const look = (x: PMNode) => {
    if (x.type === n.footnote_def) notes.push(x)
    if (x.type === n.html_block) beside ||= remarkOf(x.textContent) !== null
    else if (x.isTextblock && !x.type.spec.code && !beside && /<!--|\[\^/.test(x.textContent)) beside = has(parseInline(x.textContent, opts), x.textContent)
  }
  look(block)
  if (!block.isTextblock) block.descendants((x) => { look(x); return !x.isTextblock })
  return { beside, notes }
})

export class Margin {
  private layer = document.createElement('aside')
  private frame = 0
  private resized = new ResizeObserver(() => this.place())
  private shown = new Map<string, HTMLElement[]>()
  private beside = new Map<Element, HTMLElement>()
  /** For which blocks and which width it was done last. */
  private done = ''

  constructor(private content: HTMLElement, private host: MarginHost) {
    this.layer.id = 'margin'
    this.layer.ariaLabel = tr('页边的批注和脚注', 'Notes in the margin')
    content.append(this.layer)
    this.resized.observe(content)
    content.addEventListener('scroll', (e) => { if (e.target === content && this.layer.dataset.on) this.placeSoon(false) }, { passive: true })
    content.addEventListener(REMARK_DRAWN, () => this.placeSoon())
    for (const [what, on] of [['mouseover', true], ['mouseout', false]] as const) content.addEventListener(what, (e) => this.point(e.target as Element, on))
    this.layer.addEventListener('mousedown', (e) => e.preventDefault())
    this.layer.addEventListener('click', (e) => this.click(e))
    this.layer.addEventListener('dblclick', (e) => { const at = this.of(e.target as Element)?.[0]; if (at?.matches('sup')) this.goToNote(at as HTMLElement) })
  }

  /** The document is now in this element. */
  use(dom: HTMLElement): void { this.resized.disconnect(); this.resized.observe(this.content); this.resized.observe(dom); this.done = '' }
  /** Whether a note is beside the text, so that it need not be shown in another way. */
  has(anchor: Element): boolean { return this.beside.has(anchor) }

  /** `changed`: also if the same blocks are in view as the last time. */
  placeSoon(changed = true): void {
    if (changed) this.done = ''
    this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.place(!changed && !!this.done, !this.done) })
  }

  place(onlyIfOthers = false, edited = false): void {
    const { host, content, layer } = this
    const view = host.view()
    const write = view.dom
    const opts = host.on() ? host.inlineOptions() : null
    const blocks: number[] = []
    const defs = new Map<string, PMNode>()
    if (opts) view.state.doc.forEach((block, _pos, i) => {
      const { beside, notes } = notesIn(block, opts)
      if (beside) blocks.push(i)
      for (const x of notes) if (!defs.has(x.attrs.label)) defs.set(x.attrs.label, x)
    })
    const width = write.offsetWidth
    if (opts && !width) return
    const was = layer.dataset.on
    const before = write.offsetLeft
    const room = blocks.length || (host.still() && layer.dataset.on) ? this.makeRoom(write, width) : null
    if (!room) this.clear(write)
    // The first note of a document moves the text, and so does taking away the last one: slowly enough to be followed.
    if (edited && was !== (room ? 'true' : undefined) && !matchMedia('(prefers-reduced-motion: reduce)').matches) write.animate([{ translate: `${before - write.offsetLeft}px` }, { translate: '0' }], { duration: 180, easing: 'ease-out' })
    if (!room) return

    const box = content.getBoundingClientRect()
    const near = blocks.filter((i) => { const r = write.children[i]?.getBoundingClientRect(); return r && r.bottom > box.top - box.height && r.top < box.bottom + box.height })
    const key = `${near} ${room.left} ${room.width}`
    if (onlyIfOthers && key === this.done) return
    this.done = key
    layer.dataset.on = 'true'
    layer.style.left = `${room.left}px`
    layer.style.width = `${room.width}px`

    // Those that were there already are used again: a formula in one takes time to draw.
    const old = this.shown
    this.shown = new Map()
    this.beside.clear()
    const list: { el: HTMLElement; at: number }[] = []
    /** Where each footnote stands. */
    const seen = new Map<string, { el: HTMLElement; at: number }>()
    const down = content.scrollTop - box.top
    for (const i of near) {
      let last: Element | null = null
      for (const a of write.children[i].querySelectorAll<HTMLElement>(ANCHORS)) {
        const label = a.dataset.ref
        const def = label === undefined ? null : defs.get(label)
        const note = label === undefined ? a.dataset.note! : label
        // The source of a comment can be in several pieces.
        if (label !== undefined ? !def : a.matches('.md-remark-src') && last?.nextSibling === a && (last as HTMLElement).dataset.note === note) { last = a; continue }
        last = a
        const r = a.getBoundingClientRect()
        const middle = (r.top + r.bottom) / 2 + down
        // A footnote that is meant twice in short order is there once.
        const before = def && seen.get(note)
        if (before && middle - before.at < box.height / 2) { this.beside.set(a, before.el); continue }
        const id = `${host.fixed()} ${label === undefined ? 'z' : 'f'} ${note}`
        let el = old.get(id)?.shift()
        if (!el || (def && drawnOf.get(el) !== def)) el = def ? this.footnote(note, def) : this.remark(note)
        this.shown.set(id, [...this.shown.get(id) ?? [], el])
        this.beside.set(a, el)
        el.classList.toggle('now', a.matches('.md-remark-src'))
        if (def) seen.set(note, { el, at: middle })
        list.push({ el, at: middle + (def ? -9 : a.matches('.md-remark') ? -7 : -13) })
      }
    }
    const keep = new Set(list.map((x) => x.el))
    for (const x of [...layer.children]) if (!keep.has(x as HTMLElement)) x.remove()
    list.forEach(({ el }, i) => { if (layer.children[i] !== el) layer.insertBefore(el, layer.children[i] ?? null) })
    const heights = list.map(({ el }) => el.offsetHeight)
    // Each beside its place, or below the one before it. At the end of the document they move up instead.
    let floor = 0
    const tops = list.map(({ at }, i) => { const top = Math.max(at, floor); floor = top + heights[i] + APART; return top })
    let limit = write.offsetTop + write.offsetHeight
    for (let i = tops.length - 1; i >= 0 && tops[i] + heights[i] > limit; i--) { tops[i] = Math.max(0, limit - heights[i]); limit = tops[i] - APART }
    list.forEach(({ el }, i) => { el.style.top = `${tops[i]}px` })
  }

  /** Where the notes go. The text makes way to the left, but it keeps its width, so its lines stay as they are. */
  private makeRoom(write: HTMLElement, width: number): { left: number; width: number } | null {
    const all = this.content.clientWidth
    const inner = parseFloat(getComputedStyle(write).paddingRight) || 0
    const free = (all - width) / 2
    const most = all - width + inner - GAP - EDGE
    if (most < NARROWEST) return null
    const own = Math.min(WIDEST, most, Math.max(WANTED, free + inner - GAP - EDGE))
    const shift = Math.max(0, own + GAP + EDGE - inner - free)
    this.moveTo(write, shift ? `${free - shift}px` : '')
    return { left: free - shift + width - inner + GAP, width: own }
  }
  private moveTo(write: HTMLElement, left: string): void { if (write.style.marginLeft !== left) this.host.unnoticed(() => { write.style.marginLeft = left }) }
  private clear(write: HTMLElement): void {
    this.moveTo(write, '')
    if (!this.layer.dataset.on) return
    delete this.layer.dataset.on
    this.layer.replaceChildren()
    this.shown.clear()
    this.beside.clear()
    this.done = ''
  }

  private remark(text: string): HTMLElement {
    const el = document.createElement('div')
    el.className = 'margin-remark'
    const words = document.createElement('p')
    words.textContent = text
    el.append(words)
    if (this.host.fixed()) return el
    el.title = tr('单击修改', 'Click to change')
    const done = document.createElement('button')
    done.type = 'button'
    done.title = tr('处理好了，删掉这条批注', 'Done: take this note away')
    done.ariaLabel = done.title
    el.append(done)
    return el
  }
  private footnote(label: string, def: PMNode): HTMLElement {
    const el = document.createElement('div')
    el.className = 'margin-footnote'
    const number = document.createElement('b')
    number.textContent = label
    const inert = document.createElement('template')
    def.descendants((x) => { if (x.isTextblock) inert.innerHTML += `<p>${x.type.spec.code ? '' : this.host.render(x.textContent)}</p>`; return !x.isTextblock })
    // The browser's stylesheet for these would slow down every edit, see renderMath.
    for (const x of inert.content.querySelectorAll('.katex-mathml')) x.remove()
    el.append(number, inert.content)
    if (!this.host.fixed()) el.title = tr('双击到脚注原文去修改', 'Double-click to go to the note and change it')
    drawnOf.set(el, def)
    return el
  }

  /** A note, and what it belongs to. */
  private of(target: Element): [Element, HTMLElement] | null {
    const note = target.closest<HTMLElement>('#margin > *')
    for (const pair of this.beside) if (note ? pair[1] === note : pair[0] === target.closest(ANCHORS)) return pair
    return null
  }
  private point(target: Element, on: boolean): void {
    const pair = this.beside.size && this.of(target)
    if (!pair) return
    pair[1].classList.toggle('on', on)
    this.host.unnoticed(() => pair[0].classList.toggle('md-pointed', on))
  }
  private click(e: MouseEvent): void {
    const target = e.target as Element
    const href = target.closest('a')?.getAttribute('href')
    if (href) { e.preventDefault(); this.host.openLink(href); return }
    const pair = this.of(target)
    if (!pair || !pair[1].matches('.margin-remark') || this.host.fixed()) return
    if (target.closest('button')) removeRemark(this.host.view(), pair[0], this.host.inlineOptions())
    else editRemark(this.host.view(), pair[0], this.host.inlineOptions())
  }
  private goToNote(anchor: HTMLElement): void {
    const view = this.host.view()
    let to = -1
    view.state.doc.descendants((x, pos) => { if (to < 0 && x.type === n.footnote_def && x.attrs.label === anchor.dataset.ref) to = pos + x.nodeSize - 2; return to < 0 && !x.isTextblock })
    if (to < 0 || this.host.fixed()) return
    view.focus()
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(to), -1)).scrollIntoView())
  }
}
/** What each footnote was drawn from. */
const drawnOf = new WeakMap<HTMLElement, PMNode>()

/** Where the comment is that an element of the page belongs to. */
function sourceOf(view: EditorView, anchor: Element, opts: InlineOptions): { from: number; to: number; block: boolean } | null {
  const own = anchor.closest('.md-htmlblock')
  const $pos = view.state.doc.resolve(view.posAtDOM(own ?? anchor, 0))
  if (own) return $pos.parent.type === n.html_block ? { from: $pos.before(), to: $pos.after(), block: true } : null
  const [start, at] = [$pos.start(), $pos.parentOffset]
  const x = $pos.parent.isTextblock && nodesAt(parseInline($pos.parent.textContent, opts), at).find((x) => x.type === 'comment' && (x.to === at || x.from === at))
  return x ? { from: start + x.from, to: start + x.to, block: false } : null
}
function editRemark(view: EditorView, anchor: Element, opts: InlineOptions): void {
  const at = sourceOf(view, anchor, opts)
  if (!at) return
  const { doc, tr } = view.state
  const text = at.block ? doc.nodeAt(at.from)!.textContent : doc.textBetween(at.from, at.to)
  const words = text.replace(/\s*-->\s*$/, '').length
  view.focus()
  view.dispatch(tr.setSelection(TextSelection.create(doc, at.from + (at.block ? 1 : 0) + words)))
}
function removeRemark(view: EditorView, anchor: Element, opts: InlineOptions): void {
  const at = sourceOf(view, anchor, opts)
  if (!at) return
  const { doc, tr } = view.state
  const $at = doc.resolve(at.from)
  const alone = ({ parent }: typeof $at) => parent.childCount === 1
  if (at.block) view.dispatch(alone($at) ? tr.replaceWith(at.from, at.to, n.paragraph.create()) : tr.delete(at.from, at.to))
  else {
    const text = $at.parent.textContent
    const [from, to] = [at.from - $at.start(), at.to - $at.start()]
    // The blank that set it apart goes with it.
    const blank = text[from - 1] === ' ' && (to === text.length || text[to] === ' ')
    if (!(text.slice(0, from) + text.slice(to)).trim() && $at.parent.type === n.paragraph && !alone(doc.resolve($at.before()))) view.dispatch(tr.delete($at.before(), $at.after()))
    else view.dispatch(tr.delete(at.from - (blank ? 1 : 0), at.to))
  }
}

export const NEW_REMARK = '<!--  -->'
/** Begins a note at the caret, or behind what is selected. */
/** The next place where something can be written: not in code, in a formula or in the address of a link. */
function behind(tree: InlineNode[], at: number): number {
  return nodesAt(tree, at).filter((x) => x.from < at && at < x.to && ['code', 'math', 'link', 'image', 'autolink', 'url', 'footnote', 'ref', 'comment', 'htmltag', 'entity', 'emoji'].includes(x.type)).at(-1)?.to ?? at
}

/** Writes what brings a list to choose from up, such as `[[`, with the caret where that is asked for. */
export const insertAsk = (ctx: LiveContext, sign: string, end = ''): Command => (state, dispatch) => {
  const { $from, $to } = state.selection
  if (!$from.sameParent($to) || !hasInline($to.parent)) return false
  const at = $to.start() + behind(treeAt(state, $to.parent, ctx), $to.parentOffset)
  const tr = state.tr.insertText(sign + end, at)
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + sign.length)).scrollIntoView())
  return true
}

export const insertRemark = (ctx: LiveContext): Command => (state, dispatch) => {
  const { $to } = state.selection
  const { parent } = $to
  if (!hasInline(parent)) return false
  const select = (tr: typeof state.tr, at: number) => dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 5)).scrollIntoView())
  // At the beginning of a line it would make HTML of the whole paragraph.
  if (!parent.content.size && parent.type === n.paragraph) { select(state.tr.replaceWith($to.before(), $to.after(), n.html_block.create(null, state.schema.text(NEW_REMARK))), $to.before() + 1); return true }
  let at = behind(treeAt(state, parent, ctx), $to.parentOffset)
  if (!parent.textContent.slice(0, at).trim()) at = parent.content.size
  select(state.tr.insertText(NEW_REMARK, $to.start() + at), $to.start() + at)
  return true
}
/** Enter ends a note. In the text it would cut it in two, and half of it would be read by everybody. */
export const leaveRemark = (ctx: LiveContext): Command => (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || !hasInline($from.parent)) return false
  const at = $from.parentOffset
  const x = nodesAt(treeAt(state, $from.parent, ctx), at).find((x) => x.type === 'comment' && x.from < at && at < x.to)
  if (!x) return false
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start() + x.to)).scrollIntoView())
  return true
}
