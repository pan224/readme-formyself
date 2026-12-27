/**
 * Reading: nothing but the text, somewhat larger, which no hand can change. A line above it says where one is, and a
 * thread at the edge, in place of the scroll bar, shows how far one has come and leads to the chapters.
 * What it does to the document is in `Editor.setReader`.
 */
import { tr } from '../../shared/i18n'
import { leadsToDoc } from '../editor/doc-links'
import type { Editor, Place } from '../editor/editor'
import type { Heading } from '../editor/headings'
import { codeOfDrawing } from '../editor/nodeviews'
import { $, h, icon } from './dom'
import { FigureView } from './figure'
import type { Measured, Offer } from './wave-cursor'
import { wordsOf } from './stats'

/** How much larger the text is. */
export const LARGER = 1.19
/** A picture takes a while as well, though there are no words in it. */
const LEAST = 12
const LINES = 3

export interface Spot { tab: string; place: Place | null }
export interface ReaderHost {
  editor: Editor
  name(): string
  /** Words a minute. */
  speed(): number
  theme(): string
  /** What can be done with something measured on a timing diagram. */
  offers(): Offer[]
  leave(): void
  follow(address: string): void
  here(): Spot
  goBack(spot: Spot): void
  /** The key that begins and ends it. */
  key: string
}

/** The level of the chapters. A heading that stands alone above all others is the title. */
export function chapterLevel(headings: { level: number }[]): number {
  const top = Math.min(...headings.map((x) => x.level))
  const below = headings.filter((x) => x.level > top)
  return headings.filter((x) => x.level === top).length === 1 && below.length ? Math.min(...below.map((x) => x.level)) : top
}

export class Reader {
  on = false
  private name = h('b')
  private chapter = h('span', { className: 'reader-chapter' })
  private progress = h('span', { className: 'reader-progress' })
  private returns = h('button', { type: 'button', hidden: true, title: tr('回到点链接之前的位置 (Backspace)', 'Back to where the link was (Backspace)'), onclick: () => this.back() }, icon('back'))
  private bar: HTMLElement
  private done = h('i', { className: 'thread-done' })
  private ticks = h('div')
  private list = h('nav', { className: 'thread-list', hidden: true, ariaLabel: tr('章节', 'Chapters') })
  private thread = h('aside', { id: 'reader-thread', hidden: true }, h('div', { className: 'thread-line' }, this.ticks, this.done), this.list)
  private figure: FigureView
  private spots: Spot[] = []
  private frame = 0
  private timer = 0
  private headings: Heading[] = []
  /** How many words there are before each block, and at the end all of them. */
  private sums: number[] = [0]
  private counted: unknown = null
  private now = -1

  constructor(main: HTMLElement, private content: HTMLElement, private host: ReaderHost) {
    this.figure = new FigureView(() => host.theme(), () => host.offers())
    this.bar = h('header', { id: 'reader-bar', hidden: true, onmousedown: (e: Event) => e.preventDefault() },
      h('button', { type: 'button', title: tr('回到编辑', 'Back to writing') + (host.key || ' (Esc)'), onclick: () => host.leave() }, icon('reader')),
      this.returns, h('div', { className: 'reader-where' }, this.name, this.chapter), this.progress)
    $('main').before(this.bar)
    main.append(this.thread)
    content.addEventListener('scroll', (e) => { if (this.on && e.target === content) this.soon() }, { passive: true })
    new ResizeObserver(() => { if (this.on) this.soon() }).observe(content)
    content.addEventListener('click', (e) => this.click(e), true)
    this.thread.addEventListener('mousedown', (e) => e.preventDefault())
    this.thread.addEventListener('mouseenter', () => { this.timer = window.setTimeout(() => this.showList(true), 120) })
    this.thread.addEventListener('mouseleave', () => this.showList(false))
    this.thread.querySelector('.thread-line')!.addEventListener('click', (e) => {
      // Beside the names one can go anywhere, as with a scroll bar.
      const { top, height } = (e.currentTarget as Element).getBoundingClientRect()
      const words = this.sums.at(-1)! * ((e as MouseEvent).clientY - top) / height
      const block = Math.max(0, this.sums.findLastIndex((x) => x <= words))
      const near = this.headings.findLast((x) => this.blockOf(x) <= block)
      this.host.editor.showTop(Math.min(block, this.sums.length - 2), near && this.blockOf(near) === block ? 0 : (words - this.sums[block]) / Math.max(1, this.sums[block + 1] - this.sums[block]))
    })
  }

  show(on: boolean): void {
    this.on = on
    this.bar.hidden = this.thread.hidden = !on
    this.spots = []
    this.returns.hidden = true
    this.showList(false)
    this.figure.close()
    if (on) this.changed()
  }

  /** The document, its headings or its name are others now. */
  changed(): void {
    if (!this.on) return
    this.headings = this.host.editor.headings
    this.soon()
  }
  private soon(): void { this.frame ||= requestAnimationFrame(() => { this.frame = 0; if (this.on) this.update() }) }

  private blockOf(x: Heading): number { return this.host.editor.document.resolve(Math.min(x.pos, this.host.editor.document.content.size)).index(0) }
  private count(): void {
    const { editor } = this.host
    const { document: doc, headings } = editor
    if (doc === this.counted) return
    this.counted = doc
    const opts = editor.inlineOptions()
    this.sums = [0]
    doc.forEach((block) => { this.sums.push(this.sums.at(-1)! + Math.max(LEAST, wordsOf(block, opts))) })
    this.headings = headings
    const [all, level] = [this.sums.at(-1)!, headings.length ? chapterLevel(headings) : 0]
    const shown = headings.filter((x) => x.level <= level + 1)
    this.ticks.replaceChildren(...headings.filter((x) => x.level === level).map((x) => { const tick = h('i'); tick.style.top = `${100 * this.sums[this.blockOf(x)] / all}%`; return tick }))
    this.list.replaceChildren(...shown.map((x) => {
      const row = h('button', { type: 'button', data: { at: String(headings.indexOf(x)) }, onclick: () => { this.remember(); editor.showTop(this.blockOf(x), 0); this.showList(false) } }, x.text || tr('（无标题）', '(untitled)'))
      if (x.level > level) row.classList.add('lower')
      return row
    }))
    this.now = -1
  }

  private update(): void {
    const { host: { editor }, content } = this
    this.count()
    const { headings, sums } = this
    const { top } = content.getBoundingClientRect()
    const most = content.scrollHeight - content.clientHeight
    const share = most > 1 ? Math.min(1, Math.max(0, content.scrollTop / most)) : 1
    // What is being read is at the top of the window in the beginning, and at its foot in the end.
    const { block, above } = editor.blockAt(top + share * content.clientHeight)
    const words = share === 1 ? sums.at(-1)! : sums[block] + (sums[block + 1] - sums[block]) * above
    const part = words / (sums.at(-1) || 1)
    const line = editor.blockAt(top + Math.max(90, share * content.clientHeight)).block
    this.now = headings.findLastIndex((x) => this.blockOf(x) <= line)
    const level = headings.length ? chapterLevel(headings) : 0
    const chapter = headings.slice(0, this.now + 1).findLast((x) => x.level <= level)
    this.name.textContent = this.host.name().replace(/\.(?:md|markdown|mdown|mkd|txt)$/i, '')
    this.chapter.textContent = chapter && chapter.level === level ? chapter.text : ''
    const minutes = (sums.at(-1)! - words) / Math.max(1, this.host.speed())
    this.progress.textContent = most <= 1 ? '' : tr(`读到 ${Math.round(100 * part)}%`, `${Math.round(100 * part)}% read`) + (part > .995 ? '' : '\u2003' + (minutes < 1 ? tr('余下不到 1 分钟', 'less than a minute left') : tr(`余下约 ${Math.round(minutes)} 分钟`, `about ${Math.round(minutes)} min left`)))
    this.thread.classList.toggle('none', most <= 1)
    this.done.style.height = `${100 * part}%`
    this.point()
  }
  /** Shows in the list which chapter it is. */
  private point(): void {
    if (this.list.hidden) return
    const rows = [...this.list.children] as HTMLElement[]
    const here = rows.findLast((x) => Number(x.dataset.at) <= this.now)
    for (const x of rows) x.classList.toggle('now', x === here)
  }
  private showList(on: boolean): void {
    clearTimeout(this.timer)
    if (on && !this.list.children.length || this.list.hidden === !on) return
    this.list.hidden = !on
    this.point()
    if (on) this.list.querySelector('.now')?.scrollIntoView({ block: 'center' })
  }

  /** Before something leads away from here. */
  remember(): void {
    this.spots.push(this.host.here())
    this.returns.hidden = false
  }
  private back(): void {
    const spot = this.spots.pop()
    this.returns.hidden = !this.spots.length
    if (spot) this.host.goBack(spot)
  }

  /** There is no caret to be placed by a click, so a link is followed by it, and a picture comes nearer. */
  private click(e: MouseEvent): void {
    if (!this.on || e.button || e.ctrlKey || e.metaKey || !getSelection()!.isCollapsed) return
    const target = e.target as Element
    const link = target.closest<HTMLElement>('#write [data-href], .md-htmlblock a[href]')
    if (link) {
      const address = link.dataset.href ?? link.getAttribute('href')!
      e.preventDefault()
      e.stopPropagation()
      if (address.startsWith('#') || leadsToDoc(address)) this.remember()
      this.host.follow(address)
      return
    }
    if (target.closest('.md-toc a')) { this.remember(); return }
    const figure = target.closest('.md-image img, .md-htmlblock img') ?? target.closest('.md-fences .md-preview')?.querySelector(':scope > svg, :scope > * > svg')
    if (figure && !figure.closest('.md-img-error')) void this.figure.open(figure, codeOfDrawing(figure))
  }

  /** Whether a key means something here. */
  /** On the diagram that is enlarged. */
  get measured(): Measured | null { return this.figure.measured }
  key(e: KeyboardEvent): boolean {
    const { editor } = this.host
    const { ctrlKey, altKey, shiftKey, key } = e
    if (this.figure.isOpen && (key === 'Escape' || !ctrlKey && !altKey && [' ', 'Enter', 'PageDown', 'PageUp'].includes(key))) { if (key === 'Escape') this.figure.back(); else this.figure.close(); return true }
    if (ctrlKey && !altKey && !shiftKey && key.toLowerCase() === 'a') { getSelection()!.selectAllChildren(editor.view.dom); return true }
    if (altKey && !ctrlKey && key === 'ArrowLeft' || !altKey && !ctrlKey && key === 'Backspace') { this.back(); return true }
    if (ctrlKey || altKey || e.metaKey) return false
    if (key === 'Escape') {
      if (!getSelection()!.isCollapsed) { getSelection()!.removeAllRanges(); return true }
      this.host.leave()
      return true
    }
    if (key === ' ' || key === 'PageDown' || key === 'PageUp') { this.page(key === 'PageUp' || key === ' ' && shiftKey ? -1 : 1); return true }
    if (key === 'ArrowDown' || key === 'ArrowUp') { editor.turn(0, key === 'ArrowDown' ? LINES : -LINES); return true }
    if (key === 'ArrowRight' || key === 'ArrowLeft') { this.step(key === 'ArrowRight' ? 1 : -1); return true }
    if (key === 'Home') { editor.showTop(0, 0); return true }
    if (key === 'End') { editor.showTop(this.sums.length - 2, 1); return true }
    return key === 'Tab'
  }
  private page(by: 1 | -1): void {
    const { content, host: { editor } } = this
    const { top } = content.getBoundingClientRect()
    const moved = editor.turn(by)
    if (moved <= 0) return
    // Beside the first line that was not to be seen as a whole before.
    const y = editor.lineBelow(top + content.clientHeight - moved + 2)
    if (y === null) return
    const here = h('i', { className: 'reader-here' })
    const { dom } = editor.view
    here.style.top = `${y - top + content.scrollTop}px`
    here.style.left = `${Math.max(4, dom.offsetLeft + parseFloat(getComputedStyle(dom).paddingLeft) - 34)}px`
    content.querySelector('.reader-here')?.remove()
    content.append(here)
    here.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: .5 }, { opacity: 0 }], 2400).onfinish = () => here.remove()
  }
  private step(by: 1 | -1): void {
    const { editor } = this.host
    if (!this.headings.length) return
    const level = chapterLevel(this.headings)
    const chapters = this.headings.filter((x) => x.level <= level).map((x) => this.blockOf(x))
    const { top } = this.content.getBoundingClientRect()
    // The one that is at the top already is where one is.
    const at = editor.blockAt(top + 40)
    const to = by > 0 ? chapters.find((x) => x > at.block) : chapters.findLast((x) => x < at.block || x === at.block && editor.blockAt(top).block > x)
    if (to !== undefined) editor.showTop(to, 0)
  }
}
