/** What links this document with another one, in a card beside the side bar. To look at it changes nothing: only its buttons lead somewhere, and they say so. */
import { tr } from '../../shared/i18n'
import { h, icon } from './dom'

export interface LinkPlace {
  /** The headings it stands below. */
  chapters: string[]
  text: string
  start: number
  end: number
  /** The part that the link names. */
  part: string
  lost: boolean
  go(): void
}
export interface LinkedDoc {
  path: string
  name: string
  lost: boolean
  /** Opens it, or offers to make it. */
  open(): void
  /** Where it leads here, and where this document leads there. */
  from: LinkPlace[]
  to: LinkPlace[]
}

export class LinkCard {
  readonly el = h('div', { id: 'link-card', role: 'dialog', hidden: true, tabIndex: -1 })
  private row: HTMLElement | null = null
  /** It stays until one clicks elsewhere, instead of only as long as the mouse is there. */
  private pinned = false
  private timer = 0

  constructor(private side: HTMLElement) {
    document.body.append(this.el)
    this.el.addEventListener('mouseenter', () => clearTimeout(this.timer))
    this.el.addEventListener('mouseleave', () => this.leave())
    this.el.addEventListener('mousedown', () => { this.pinned = true })
    window.addEventListener('mousedown', (e) => { const at = e.target as Node; if (!this.el.hidden && !this.el.contains(at) && !this.row?.contains(at)) this.hide() }, true)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.el.hidden || !this.pinned) return
      e.stopPropagation()
      e.preventDefault()
      const { row } = this
      const inside = this.el.contains(document.activeElement)
      this.hide()
      if (inside) row?.focus()
    }, true)
  }
  get path(): string | null { return this.el.hidden ? null : this.row?.dataset.path ?? null }

  /** The mouse has come to a row. On its way to the card it may pass others. */
  hover(row: HTMLElement, doc: LinkedDoc): void {
    clearTimeout(this.timer)
    if (this.pinned || row === this.row && !this.el.hidden) return
    this.timer = window.setTimeout(() => this.show(row, doc), 180)
  }
  leave(): void {
    clearTimeout(this.timer)
    if (!this.pinned) this.timer = window.setTimeout(() => this.hide(), 260)
  }
  /** A click keeps the card, another one puts it away. */
  click(row: HTMLElement, doc: LinkedDoc, byKey: boolean): void {
    clearTimeout(this.timer)
    if (this.pinned && row === this.row) { this.hide(); return }
    this.show(row, doc)
    this.pinned = true
    if (byKey) this.el.querySelector('button')?.focus()
  }
  /** The list has been drawn anew. */
  renew(row: HTMLElement, doc: LinkedDoc): void {
    const { scrollTop } = this.el
    this.show(row, doc)
    this.el.scrollTop = scrollTop
  }
  hide(): void {
    clearTimeout(this.timer)
    this.el.hidden = true
    this.pinned = false
    this.row?.classList.remove('active')
    this.row = null
  }

  private show(row: HTMLElement, doc: LinkedDoc): void {
    this.row?.classList.remove('active')
    this.row = row
    row.classList.add('active')
    const act = (label: string, run: () => void) => h('button', { type: 'button', onclick: () => { this.hide(); run() } }, label)
    const places = (list: LinkPlace[], title: string, label: string, lost: (part: string) => string) => list.length ? [
      h('h4', null, title),
      ...list.map((x) => h('div', { className: 'link-place' },
        h('div', { className: 'link-chapter' }, x.chapters.join(' › ') || tr('开头', 'Beginning')), act(label, x.go),
        h('div', { className: 'link-text' }, x.text.slice(0, x.start), h('mark', null, x.text.slice(x.start, x.end)), x.text.slice(x.end)),
        x.part && h('div', { className: x.lost ? 'link-part link-lost' : 'link-part' }, x.lost ? lost(x.part) : tr(`指向“${x.part}”`, `To “${x.part}”`))))
    ] : []
    const { from, to } = doc
    this.el.ariaLabel = doc.name
    this.el.replaceChildren(
      h('header', null, icon('file'), h('h3', { title: doc.path }, doc.name), doc.lost && h('span', { className: 'link-lost' }, tr('找不到这个文件', 'This file is missing')), act(doc.lost ? tr('新建…', 'Create…') : tr('打开这篇', 'Open'), doc.open)),
      ...places(from, tr(`它有 ${from.length} 处提到本文`, `It links here ${from.length === 1 ? 'once' : `${from.length} times`}`), tr('打开这里', 'Open there'), (part) => tr(`本文里没有“${part}”`, `There is no “${part}” here`)),
      ...places(to, tr(`本文有 ${to.length} 处提到它`, `This document links to it ${to.length === 1 ? 'once' : `${to.length} times`}`), tr('跳到这里', 'Go there'), (part) => tr(`那篇里没有“${part}”`, `It has no “${part}”`)))
    this.el.hidden = false
    this.el.scrollTop = 0
    const box = this.side.getBoundingClientRect()
    const { offsetWidth: w, offsetHeight: tall } = this.el
    this.el.style.left = `${Math.max(8, Math.min(box.right + 6, innerWidth - w - 8))}px`
    this.el.style.top = `${Math.max(8, Math.min(row.getBoundingClientRect().top - 12, innerHeight - tall - 34))}px`
  }
}
