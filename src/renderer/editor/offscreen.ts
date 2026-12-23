/**
 * Long documents: blocks out of view are not styled, laid out or painted (`.md-long` in editor.css), so that opening
 * one and changing its width cost what is on screen, not what is in the file.
 *
 * A block that was never drawn has an estimated height. To keep the scroll bar and jumps exact, every block is drawn
 * once in idle time, some at a time; the browser remembers the heights from then on.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { ownRule } from '../ui/dom'
import { n } from './schema'

const LONG = 15_000
/** Text flows around such a block, into the ones after it; each of those would become a box of its own. */
const FLOATS = /\balign\s*=\s*["']?(?:left|right)|\bfloat\s*:/i
const isLong = (doc: PMNode): boolean => doc.content.size > LONG && !doc.children.some((c) => c.type === n.html_block && FLOATS.test(c.textContent))

export class Offscreen {
  /** The blocks to draw although they may be out of view. */
  private drawn = ownRule('#write > :nth-child(0)')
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
  private resized: ResizeObserver

  constructor(private container: HTMLElement, private dom: HTMLElement) {
    this.drawn.style.setProperty('content-visibility', 'visible', 'important')
    this.resized = new ResizeObserver(() => {
      const width = this.dom.offsetWidth
      if (width && width !== this.width) this.measureSoon()
      this.width = width || this.width
    })
    this.resized.observe(dom)
    container.addEventListener('load', () => this.measureSoon(), true)
    document.fonts.addEventListener('loadingdone', () => this.measureSoon())
  }

  get isLong(): boolean { return this.long }
  /** The document is now in another element. */
  use(dom: HTMLElement): void {
    this.resized.disconnect()
    this.dom = dom
    this.resized.observe(dom)
  }

  /** To be called before `doc` is shown, so that it is not laid out as a whole first. */
  show(doc: PMNode): void {
    this.long = isLong(doc)
    this.container.classList.toggle('md-long', this.long)
    this.measureSoon()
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
    const range = `:nth-child(n+${Math.max(0, from) + 1}):nth-child(-n+${Math.max(0, to)})`
    this.drawn.selectorText = `#write > ${range}, #write > blockquote${range} > *`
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
      this.draw(0, 0)
      return
    }
    const start = performance.now()
    this.steady(() => this.draw(this.next, this.next + this.batch))
    this.next += this.batch
    // Every step has a fixed cost too, so very small ones would take long in all.
    this.batch = Math.max(20, Math.round(this.batch * Math.min(3, 25 / Math.max(1, performance.now() - start))))
    // The browser notes the heights at the end of the frame.
    requestAnimationFrame(() => requestIdleCallback(() => this.measure(run), { timeout: 500 }))
  }
}
