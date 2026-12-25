/**
 * Long documents: blocks out of view are not styled, laid out or painted (`.md-long` in editor.css), so that opening
 * one and changing its width cost what is on screen, not what is in the file.
 *
 * A block that was never drawn has an estimated height. To keep the scroll bar and jumps exact, every block is drawn
 * once in idle time, some at a time; the browser remembers the heights from then on.
 *
 * This is also what keeps the text in its place while something above it changes its height, in documents of any
 * length. The browser could do that too, but only to whole pixels, and not after `top` has changed.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { complete } from './later'
import { n } from './schema'

const LONG = 15_000
/** From so many new blocks on, those out of view are drawn later, as when a document is opened. */
const MANY = 60
/** For how long after turning the wheel or typing no block is drawn ahead, in milliseconds. */
const PAUSE = 300
/** While more blocks than this are selected nothing is drawn ahead. */
const MUCH = 100
/** Text flows around such a block, into the ones after it; each of those would become a box of its own. */
const FLOATS = /\balign\s*=\s*["']?(?:left|right)|\bfloat\s*:/i
export const isLong = (doc: PMNode): boolean => doc.content.size > LONG && !doc.children.some((c) => c.type === n.html_block && FLOATS.test(c.textContent))

/** The blocks that editor.css leaves out while they are out of view, at the top level or in a quote. */
const SKIPPED = 'p, .tight, .md-table-fig, .md-math-block, .md-fences'
/** What can be much taller than the window, so that the place in it is that of something inside. */
const TALL = 'ul, ol, li, blockquote, .md-table-fig, table, thead, tbody'

/** The place that is kept: how far `el` is below the upper edge of the window. */
interface Held {
  el: Element
  offset: number
  height: number
  /** The edge cuts through `el`, and as much of it is to stay above the edge as was, whatever its height is by now. */
  share: boolean
  /** Of the document, by which it is known that lines wrap anew. */
  width: number
  scrolled: number
  /** Changes with the zoom, and then the scroll position does as well. */
  ratio: number
}

/** The node that ProseMirror has drawn as this element, or undefined if a later release keeps it elsewhere; all is measured again then. */
const nodeOf = (el: Element): PMNode | undefined => (el as { pmViewDesc?: { node?: PMNode } }).pmViewDesc?.node

/** How many blocks there are between those at the beginning and at the end that are the same in both. */
function changed(doc: PMNode, before: PMNode): number {
  const [a, b] = [doc.children, before.children]
  let from = 0
  while (from < a.length && a[from] === b[from]) from++
  let end = 0
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return Math.max(a.length, b.length) - from - end
}

const unmark = (el: HTMLElement): void => {
  el.style.removeProperty('content-visibility')
  if (!el.getAttribute('style')) el.removeAttribute('style')
}

export class Offscreen {
  /** The blocks to draw although they may be out of view. Marked one by one: for a changed rule the browser goes through the whole document. */
  private drawn: HTMLElement[] = []
  private long = false
  /** Every height is known for the present width. */
  private exact = true
  /** The blocks whose height the browser has noted, with what was in them then. */
  private known = new WeakMap<Element, PMNode>()
  private next = 0
  private batch = 40
  private timer = 0
  private run = 0
  /** The blocks that were drawn last. */
  private step: Element[] = []
  private width = 0
  /** What rounding has kept from the scroll position; the document stands that much higher instead. */
  private rounded = 0
  /** What is first in view, or the block of the caret after a jump there. It stays in its place on the screen. */
  private held: Held | null = null
  /** Where the last jump went, until the reader does something else. */
  private aim: Element | null = null
  /** Source mode was on when there was something to measure. */
  private paused = false
  /** Much was selected then, see `muchSelected`. */
  private waits = false
  /** When the reader last turned the wheel or typed. */
  private used = 0
  private resized: ResizeObserver
  /** Blocks may still wait for their content, see later.ts. */
  private waiting = false

  /** `unnoticed` runs a change of the page that the editor must not take for one of the text. */
  constructor(private container: HTMLElement, private dom: HTMLElement, private unnoticed: (change: () => void) => void) {
    this.resized = new ResizeObserver(() => {
      const width = this.dom.offsetWidth
      // Comes after the layout of a frame and before it is painted, so what has moved is back in its place unseen.
      this.settle()
      if (width && width !== this.width) this.measureSoon()
      else if (width && this.paused) this.measureSoon(false)
      this.width = width || this.width
    })
    this.resized.observe(dom)
    container.addEventListener('load', (e) => {
      const block = [...this.dom.children].find((x) => x.contains(e.target as Node))
      if (block) this.known.delete(block)
      this.measureSoon(false)
    }, true)
    // Before the frame is drawn that shows the new place.
    container.addEventListener('scroll', (e) => {
      if (e.target !== container) return
      if (!this.held || this.gone()) this.hold()
      this.completeView()
      this.settle()
    })
    document.addEventListener('selectionchange', () => { if (this.waits && !this.muchSelected) this.measureSoon(false) })
    container.style.overflowAnchor = 'none'
    container.addEventListener('wheel', () => { this.aim = null }, { capture: true, passive: true })
    // What comes next may change the text or the window: whatever is first in view then is to stay.
    for (const what of ['keydown', 'pointerdown']) window.addEventListener(what, () => { this.aim = null; this.settle(); this.hold() }, { capture: true, passive: true })
    // Not the scroll bar: whoever jumps with it is better off with real heights there.
    for (const what of ['wheel', 'keydown']) container.addEventListener(what, () => { this.used = performance.now() }, { capture: true, passive: true })
    // Whatever else brings a block into view: the browser starts well before it is there. But it also draws what is
    // selected, wherever that is, and completing all of a document after Ctrl+A would take most of a minute.
    container.addEventListener('contentvisibilityautostatechange', (e) => {
      if (!this.waiting || (e as ContentVisibilityAutoStateChangeEvent).skipped) return
      const block = (e.target as Element).getBoundingClientRect()
      const { top, bottom, height } = container.getBoundingClientRect()
      if (block.bottom > top - height && block.top < bottom + height) complete(e.target as Element)
    }, true)
    document.fonts.addEventListener('loadingdone', () => this.measureSoon())
  }

  get isLong(): boolean { return this.long }
  /** The document is now in another element. */
  use(dom: HTMLElement): void {
    this.resized.disconnect()
    for (const el of this.drawn) unmark(el)
    this.drawn = []
    this.lift(0)
    this.dom = dom
    dom.style.removeProperty('top')
    // The browser forgets the heights of what is taken out of the page.
    this.known = new WeakMap()
    this.resized.observe(dom)
  }

  /**
   * Moves the text by so many pixels, exactly. The browser rounds scroll positions to pixels of the screen, and with
   * each rounding the lines would jump up or down by one; so the rest is made up for by the place of the document.
   */
  scrollBy(by: number, share = false): void {
    this.move(by)
    this.aim = null
    this.hold()
    if (this.held && share) this.held.share = true
  }
  private move(by: number): void {
    const want = this.container.scrollTop + this.rounded + by
    this.container.scrollTop = want
    const rest = want - this.container.scrollTop
    this.lift(Math.abs(rest) < 1 ? rest : 0)
  }
  private lift(by: number): void {
    if (by === this.rounded) return
    this.rounded = by
    this.unnoticed(() => { this.dom.style.top = by ? `${-by}px` : '' })
  }

  /** The text around this node was just brought into view, and is to stay there. */
  aimAt(node: Node): void { this.aim = (node instanceof Element ? node : node.parentElement)?.closest('p, li, tr, #write > *') ?? null }

  /** To be called when the view has gone to `aimAt`, before anything can change there. */
  arrived(): void { if (this.aim) this.hold() }

  /** Notes what is in view, and has it stay there from now on whatever happens above it. */
  private hold(): void {
    this.held = null
    const { container, dom } = this
    if (!dom.offsetWidth || container.scrollTop <= 0) return
    const { top, bottom } = container.getBoundingClientRect()
    let box: DOMRect | undefined
    let el: Element | undefined = this.aim && dom.contains(this.aim) ? this.aim : undefined
    if (el) { box = el.getBoundingClientRect(); if (box.bottom <= top || box.top >= bottom) el = undefined }
    if (!el) {
      el = dom.children[this.firstBelow(top)]
      if (!el) return
      box = el.getBoundingClientRect()
      while (box.top < top && el.matches(TALL)) {
        const inner: Element | undefined = el.children[this.firstBelow(top, el.children)]
        const of = inner?.getBoundingClientRect()
        if (!of?.height || of.bottom <= top || of.top >= bottom) break
        el = inner!
        box = of
      }
    }
    this.held = { el, offset: box!.top - top, height: box!.height, share: false, width: dom.offsetWidth, scrolled: container.scrollTop, ratio: devicePixelRatio }
  }
  /** Somebody has gone elsewhere, and the event that tells of it may still be to come. */
  private gone(): boolean {
    const { held, container: c } = this
    if (!held || c.scrollTop === held.scrolled || devicePixelRatio !== held.ratio) return false
    // Not if the document has become so short that the browser had to go up.
    return c.scrollTop > held.scrolled || c.scrollTop < c.scrollHeight - c.clientHeight - 1
  }
  private settle(): void {
    const { held, container, dom } = this
    if (!held || !dom.offsetWidth) return
    if (!dom.contains(held.el) || this.gone()) { this.hold(); return }
    const away = () => {
      const { top, height } = held.el.getBoundingClientRect()
      const share = held.offset < 0 && held.height && (held.share || dom.offsetWidth !== held.width) ? height / held.height : 1
      return top - container.getBoundingClientRect().top - held.offset * share
    }
    const by = away()
    if (Math.abs(by) > 0.01) {
      this.move(by)
      // The end of the document is in the way. While heights are coming in, that can change.
      if (this.exact && Math.abs(away()) > 1) { this.hold(); return }
    }
    held.scrolled = container.scrollTop
    held.ratio = devicePixelRatio
  }
  /** Runs a change of the layout, and keeps the text where it is. */
  keep(change: () => void): void {
    this.settle()
    if (!this.held) this.hold()
    if (this.held) this.held.share = true
    change()
    this.settle()
    this.measureSoon()
  }
  /** The first block that ends below a line. */
  private firstBelow(y: number, all = this.dom.children): number {
    let from = 0
    for (let to = all.length; from < to;) { const mid = (from + to) >> 1; if (all[mid].getBoundingClientRect().bottom <= y) from = mid + 1; else to = mid }
    return from
  }

  /** To be called before `doc` is shown, so that it is not laid out as a whole first. */
  show(doc: PMNode): void {
    this.long = isLong(doc)
    this.container.classList.toggle('md-long', this.long)
    if (this.long) this.waiting = true
    else if (this.waiting) { complete(this.dom); this.waiting = false }
    this.lift(0)
    this.aim = null
    this.measureSoon(false)
    // Where to be in it is still to be said.
    this.held = null
  }
  /** After a long document was built: completes what is in view, the blocks that are always drawn, and those that will not be measured again. */
  built(): void {
    if (!this.long) return
    for (const el of this.dom.children) {
      if (this.isKnown(el)) complete(el)
      else if (el.tagName === 'BLOCKQUOTE') { for (const x of el.children) if (!x.matches(SKIPPED)) complete(x) } else if (!el.matches(SKIPPED)) complete(el)
    }
    this.completeView()
  }
  /** Completes the blocks in the window and one window above and below. */
  private completeView(): void {
    if (!this.waiting || !this.dom.offsetWidth) return
    const all = this.dom.children
    const { top, height } = this.container.getBoundingClientRect()
    // With their content the blocks have other heights, so others may be in view then.
    for (let round = 0; round < 5; round++) {
      const from = this.firstBelow(top - height)
      let to = from
      while (to < all.length && all[to].getBoundingClientRect().top < top + 2 * height) to++
      let some = false
      for (let i = from; i < to; i++) some = complete(all[i]) || some
      if (!some) return
    }
  }
  /**
   * To be called before an edit is shown. If it brings many blocks, as pasting a long text or undoing does, they are built
   * as in a document that is opened, with `buildLong` and `built`; then this returns true.
   */
  coming(doc: PMNode, before: PMNode): boolean {
    if (doc === before || !isLong(doc) || changed(doc, before) < MANY) return false
    // Before the blocks are there: if all of them are selected, the browser takes seconds to leave them out afterwards.
    if (!this.long) this.show(doc)
    else { this.waiting = true; this.measureSoon(false) }
    return true
  }
  /** After an edit. */
  edited(doc: PMNode, before: PMNode): void {
    if (doc.childCount !== before.childCount && isLong(doc) !== this.long) this.show(doc)
    else if (this.long && changed(doc, before) > 3) this.measureSoon(false)
  }

  /** Gives the blocks around a top-level block their real height now, for a scroll position that has to be right. */
  drawAround(block: number): void {
    if (this.exact) return
    const all = this.dom.children
    const { top, bottom } = this.container.getBoundingClientRect()
    const box = all[block]?.getBoundingClientRect()
    // Whoever asks is about to go there. If it is in view already, they may stay where they are.
    const stay = !!box && box.bottom > top && box.top < bottom
    if (stay) this.steady(() => this.drawFrom(block))
    else { this.held = null; this.drawFrom(block) }
  }
  /** The same for a block that has only just been made, and for those beside it, in a document whose heights are known otherwise. */
  drawNew(block: number): void {
    if (!this.long || !this.exact) return
    const near = [...this.dom.children].slice(Math.max(0, block - 1), block + 2)
    if (!near.every((el) => this.isKnown(el))) this.steady(() => this.draw(block - 1, block + 2))
  }
  private drawFrom(block: number): void {
    const all = this.dom.children
    // The browser draws what is within one and a half windows from the edge, and would do so only in the next frame.
    const reach = 1.6 * window.innerHeight
    let [from, to] = [block - 30, block + 10]
    for (;;) {
      this.draw(from, to)
      const [first, last] = [all[Math.max(0, from)], all[Math.min(to, all.length) - 1]]
      const at = all[Math.min(Math.max(0, block), all.length - 1)]?.getBoundingClientRect().top
      if (at === undefined || !reach) return
      const [above, below] = [from > 0 && at - first.getBoundingClientRect().top < reach, to < all.length && last.getBoundingClientRect().bottom - at < reach + window.innerHeight]
      if (!above && !below) return
      if (above) from -= 20
      if (below) to += 20
    }
  }

  /** Makes a change that gives blocks their real height, without moving what is on the screen. */
  private steady(change: () => void): void {
    this.settle()
    if (!this.held) this.hold()
    change()
    void this.dom.offsetHeight
    this.settle()
  }

  /**
   * Whether all of the document is selected, or much of it, as after undoing a change of all. The browser draws the whole
   * selection in every frame then, so that each step here holds up the page for a third of a second.
   */
  private get muchSelected(): boolean {
    const s = document.getSelection()
    if (!s || s.isCollapsed) return false
    const all: Node[] = [...this.dom.childNodes]
    const index = (node: Node | null, offset: number): number => {
      if (node === this.dom) return offset
      while (node && node.parentNode !== this.dom) node = node.parentNode
      return node ? all.indexOf(node) : -1
    }
    const [a, b] = [index(s.anchorNode, s.anchorOffset), index(s.focusNode, s.focusOffset)]
    return a >= 0 && b >= 0 && Math.abs(a - b) > MUCH
  }
  private isKnown(el: Element): boolean { const node = nodeOf(el); return !!node && this.known.get(el) === node }
  /** `measuring`: only what is not known yet, and nothing in view, because a block that changes over may lose or win a fraction of a pixel. */
  private draw(from: number, to: number, measuring = false): void {
    const all = this.dom.children
    let next: HTMLElement[] = []
    for (let i = Math.max(0, from); i < Math.min(to, all.length); i++) if (!measuring || !this.isKnown(all[i])) next.push(...(all[i].tagName === 'BLOCKQUOTE' ? all[i].children : [all[i]]) as Iterable<HTMLElement>)
    if (!next.length && !this.drawn.length) return
    if (this.waiting) for (const el of next) complete(el)
    if (measuring) {
      const { top, bottom } = this.container.getBoundingClientRect()
      const seen = (el: HTMLElement) => { const box = el.getBoundingClientRect(); return box.bottom > top && box.top < bottom }
      const old = new Set(this.drawn)
      next = [...next.filter((el) => old.has(el) || !seen(el)), ...this.drawn.filter((el) => el.isConnected && !next.includes(el) && seen(el))]
    }
    const keep = new Set(next)
    this.unnoticed(() => {
      for (const el of this.drawn) if (!keep.has(el)) unmark(el)
      for (const el of next) el.style.setProperty('content-visibility', 'visible', 'important')
    })
    this.drawn = next
  }

  /** To be called when something has changed the heights, of all blocks or of some; changes of width, pictures and fonts are noticed here. */
  measureSoon(all = true): void {
    clearTimeout(this.timer)
    if (all) this.known = new WeakMap()
    this.run++
    this.step = []
    this.exact = !this.long
    this.paused = this.waits = false
    if (!this.held) this.hold()
    if (this.long) this.timer = window.setTimeout(() => { this.next = 0; this.batch = 40; this.measure(this.run) }, 250)
  }
  private measure(run: number): void {
    if (run !== this.run) return
    const blocks = this.dom.children
    const count = blocks.length
    // Those of the last step have been through a frame.
    for (const el of this.step) { const node = nodeOf(el); if (node) this.known.set(el, node) }
    this.step = []
    while (this.next < count && this.isKnown(blocks[this.next])) this.next++
    // In source mode there is nothing to see. This starts again on the way back.
    if (this.next >= count || !this.dom.offsetWidth) {
      this.exact = this.next >= count
      if (this.exact) this.waiting = false
      this.paused = !this.exact
      this.steady(() => this.draw(0, 0, true))
      return
    }
    if (this.muchSelected) { this.waits = true; return }
    const start = performance.now()
    // Each step holds up the page, so they wait while somebody turns the wheel or types.
    const wait = this.used + PAUSE - start
    if (wait > 0) { this.timer = window.setTimeout(() => this.measure(run), wait); return }
    this.steady(() => this.draw(this.next, this.next + this.batch, true))
    this.step = [...blocks].slice(this.next, this.next + this.batch)
    this.next += this.batch
    // Every step has a fixed cost too, which grows with the document, so very small ones would take long in all.
    // Its time is taken afterwards: a code editor gets its colours only when this function has returned, which takes longer than the rest.
    setTimeout(() => { this.batch = Math.max(12, Math.round(this.batch * Math.min(3, 25 / Math.max(1, performance.now() - start)))) })
    // The browser notes the heights at the end of the frame.
    requestAnimationFrame(() => requestIdleCallback(() => this.measure(run), { timeout: 500 }))
  }
}
