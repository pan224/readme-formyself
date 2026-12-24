/**
 * Long documents: blocks out of view are not styled, laid out or painted (`.md-long` in editor.css), so that opening
 * one and changing its width cost what is on screen, not what is in the file.
 *
 * A block that was never drawn has an estimated height. To keep the scroll bar and jumps exact, every block is drawn
 * once in idle time, some at a time; the browser remembers the heights from then on.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { complete } from './later'
import { n } from './schema'

const LONG = 15_000
/** For how long after turning the wheel or typing no block is drawn ahead, in milliseconds. */
const PAUSE = 300
/** Text flows around such a block, into the ones after it; each of those would become a box of its own. */
const FLOATS = /\balign\s*=\s*["']?(?:left|right)|\bfloat\s*:/i
export const isLong = (doc: PMNode): boolean => doc.content.size > LONG && !doc.children.some((c) => c.type === n.html_block && FLOATS.test(c.textContent))

/** The blocks that editor.css leaves out while they are out of view, at the top level or in a quote. */
const SKIPPED = 'p, .tight, .md-table-fig, .md-math-block, .md-fences'

/** The node that ProseMirror has drawn as this element, or undefined if a later release keeps it elsewhere; all is measured again then. */
const nodeOf = (el: Element): PMNode | undefined => (el as { pmViewDesc?: { node?: PMNode } }).pmViewDesc?.node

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
  /** While heights are coming in: the first block in view and where it is in the document. It stays in its place on the screen. */
  private held: { el: Element; at: number; scrolled: number } | null = null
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
      this.width = width || this.width
    })
    this.resized.observe(dom)
    container.addEventListener('load', (e) => {
      const block = [...this.dom.children].find((x) => x.contains(e.target as Node))
      if (block) this.known.delete(block)
      this.measureSoon(false)
    }, true)
    // Before the frame is drawn that shows the new place.
    container.addEventListener('scroll', (e) => { if (e.target === container) { this.hold(); this.completeView(); this.settle() } })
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
  scrollBy(by: number): void {
    const want = this.container.scrollTop + this.rounded + by
    this.container.scrollTop = want
    const rest = want - this.container.scrollTop
    this.lift(Math.abs(rest) < 1 ? rest : 0)
    this.hold()
  }
  private lift(by: number): void {
    if (by === this.rounded) return
    this.rounded = by
    this.unnoticed(() => { this.dom.style.top = by ? `${-by}px` : '' })
  }

  private position(el: Element): number { return el.getBoundingClientRect().top - this.container.getBoundingClientRect().top + this.container.scrollTop + this.rounded }
  /** Notes which block is first in view, and has it stay there from now on whatever happens above it. */
  private hold(): void {
    this.held = null
    if (this.exact || !this.dom.offsetWidth || this.container.scrollTop <= 0) return
    const el = this.dom.children[this.firstBelow(this.container.getBoundingClientRect().top)]
    if (el) this.held = { el, at: this.position(el), scrolled: this.container.scrollTop }
  }
  private settle(): void {
    if (!this.held) return
    const { el, at, scrolled } = this.held
    // Somebody has gone elsewhere, and the event that tells of it is still to come.
    if (this.container.scrollTop !== scrolled) { this.hold(); return }
    const by = el.parentNode === this.dom && this.dom.offsetWidth ? this.position(el) - at : 0
    if (by) this.scrollBy(by)
  }
  /** The first block that ends below a line. */
  private firstBelow(y: number): number {
    const all = this.dom.children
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
    this.measureSoon(false)
    // Where to be in it is still to be said.
    this.held = null
  }
  /** After a long document was built: completes what is in view, and the blocks that are always drawn. */
  built(): void {
    if (!this.long) return
    for (const el of this.dom.children) {
      if (el.tagName === 'BLOCKQUOTE') { for (const x of el.children) if (!x.matches(SKIPPED)) complete(x) } else if (!el.matches(SKIPPED)) complete(el)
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
  /** After an edit. */
  edited(doc: PMNode, before: PMNode): void {
    if (doc.childCount !== before.childCount && isLong(doc) !== this.long) this.show(doc)
    else if (Math.abs(doc.childCount - before.childCount) > 3) this.measureSoon(false)
  }

  /** Gives the blocks around a top-level block their real height now, for a scroll position that has to be right. */
  drawAround(block: number): void {
    if (this.exact) return
    // Whoever asks is about to go there.
    this.held = null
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
    this.anchor()
    if (!this.held) this.hold()
    if (this.long) this.timer = window.setTimeout(() => { this.next = 0; this.batch = 40; this.measure(this.run) }, 250)
  }
  /** The browser keeps the text in its place as well, but only to whole pixels. */
  private anchor(): void { this.container.style.overflowAnchor = this.exact ? '' : 'none'; if (this.exact) this.held = null }
  private measure(run: number): void {
    if (run !== this.run) return
    const blocks = this.dom.children
    const count = blocks.length
    // Those of the last step have been through a frame.
    for (const el of this.step) { const node = nodeOf(el); if (node) this.known.set(el, node) }
    this.step = []
    while (this.next < count && this.isKnown(blocks[this.next])) this.next++
    // In source mode there is nothing to see; the change of size on the way back starts this again.
    if (this.next >= count || !this.dom.offsetWidth) {
      this.exact = this.next >= count
      if (this.exact) this.waiting = false
      this.steady(() => this.draw(0, 0, true))
      this.anchor()
      return
    }
    const start = performance.now()
    // Each step holds up the page, so they wait while somebody turns the wheel or types.
    const wait = this.used + PAUSE - start
    if (wait > 0) { this.timer = window.setTimeout(() => this.measure(run), wait); return }
    this.steady(() => this.draw(this.next, this.next + this.batch, true))
    this.step = [...blocks].slice(this.next, this.next + this.batch)
    this.next += this.batch
    // Every step has a fixed cost too, which grows with the document, so very small ones would take long in all.
    this.batch = Math.max(40, Math.round(this.batch * Math.min(3, 25 / Math.max(1, performance.now() - start))))
    // The browser notes the heights at the end of the frame.
    requestAnimationFrame(() => requestIdleCallback(() => this.measure(run), { timeout: 500 }))
  }
}
