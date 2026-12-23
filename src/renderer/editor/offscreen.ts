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
  private next = 0
  private batch = 40
  private timer = 0
  private run = 0
  private width = 0
  /** What rounding has kept from the scroll position so far. */
  private rounded = 0
  /** When the reader last turned the wheel or typed. */
  private used = 0
  private resized: ResizeObserver
  /** Blocks may still wait for their content, see later.ts. */
  private waiting = false

  /** `unnoticed` runs a change of the page that the editor must not take for one of the text. */
  constructor(private container: HTMLElement, private dom: HTMLElement, private unnoticed: (change: () => void) => void) {
    this.resized = new ResizeObserver(() => {
      const width = this.dom.offsetWidth
      if (width && width !== this.width) this.measureSoon()
      this.width = width || this.width
    })
    this.resized.observe(dom)
    container.addEventListener('load', () => this.measureSoon(), true)
    // Before the frame is drawn that shows the new place.
    container.addEventListener('scroll', (e) => { if (e.target === container) this.completeView() })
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
    this.dom = dom
    this.resized.observe(dom)
  }

  /** To be called before `doc` is shown, so that it is not laid out as a whole first. */
  show(doc: PMNode): void {
    this.long = isLong(doc)
    this.container.classList.toggle('md-long', this.long)
    if (this.long) this.waiting = true
    else if (this.waiting) { complete(this.dom); this.waiting = false }
    this.measureSoon()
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
      let from = 0
      for (let to = all.length; from < to;) { const mid = (from + to) >> 1; if (all[mid].getBoundingClientRect().bottom < top - height) from = mid + 1; else to = mid }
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
    else if (Math.abs(doc.childCount - before.childCount) > 3) this.measureSoon()
  }

  /** Gives the blocks around a top-level block their real height now, for a scroll position that has to be right. */
  drawAround(block: number): void {
    if (this.exact) return
    this.draw(block - 30, block + 10)
  }

  /** Makes a change that gives blocks their real height, without moving what is on the screen. */
  private steady(change: () => void): void {
    const edge = this.container.getBoundingClientRect().top
    const top = this.container.scrollTop > 0 ? [...this.dom.children].find((el) => el.getBoundingClientRect().bottom > edge) : undefined
    const before = top?.getBoundingClientRect().top ?? 0
    change()
    if (!top) { void this.dom.offsetHeight; return }
    // The browser rounds scroll positions; over many steps that would add up to some pixels.
    const want = this.container.scrollTop + top.getBoundingClientRect().top - before + this.rounded
    this.container.scrollTop = want
    const rest = want - this.container.scrollTop
    this.rounded = Math.abs(rest) < 1 ? rest : 0
  }

  private draw(from: number, to: number): void {
    const all = this.dom.children
    const next: HTMLElement[] = []
    for (let i = Math.max(0, from); i < Math.min(to, all.length); i++) next.push(...(all[i].tagName === 'BLOCKQUOTE' ? all[i].children : [all[i]]) as Iterable<HTMLElement>)
    if (!next.length && !this.drawn.length) return
    if (this.waiting) for (const el of next) complete(el)
    const keep = new Set(next)
    this.unnoticed(() => {
      for (const el of this.drawn) if (!keep.has(el)) unmark(el)
      for (const el of next) el.style.setProperty('content-visibility', 'visible', 'important')
    })
    this.drawn = next
  }

  /** To be called when something has changed the heights; changes of width, pictures and fonts are noticed here. */
  measureSoon(): void {
    clearTimeout(this.timer)
    this.run++
    this.exact = !this.long
    if (this.long) this.timer = window.setTimeout(() => { this.next = 0; this.batch = 40; this.measure(this.run) }, 250)
  }
  private measure(run: number): void {
    if (run !== this.run) return
    const count = this.dom.children.length
    // In source mode there is nothing to see; the change of size on the way back starts this again.
    if (this.next >= count || !this.dom.offsetWidth) {
      this.exact = this.next >= count
      if (this.exact) this.waiting = false
      this.draw(0, 0)
      return
    }
    const start = performance.now()
    // Each step holds up the page, so they wait while somebody turns the wheel or types.
    const wait = this.used + PAUSE - start
    if (wait > 0) { this.timer = window.setTimeout(() => this.measure(run), wait); return }
    this.steady(() => this.draw(this.next, this.next + this.batch))
    this.next += this.batch
    // Every step has a fixed cost too, which grows with the document, so very small ones would take long in all.
    this.batch = Math.max(40, Math.round(this.batch * Math.min(3, 25 / Math.max(1, performance.now() - start))))
    // The browser notes the heights at the end of the frame.
    requestAnimationFrame(() => requestIdleCallback(() => this.measure(run), { timeout: 500 }))
  }
}
