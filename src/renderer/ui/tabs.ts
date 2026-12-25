/** The row of tabs above the text. A window with a single document has none. */
import { basename, dirname } from '../editor/paths'
import { tr } from '../../shared/i18n'
import { h, icon, pressSeal } from './dom'

export interface TabLook {
  id: string
  name: string
  path: string | null
  unsaved: boolean
  /** The next file clicked in the side bar takes its place. */
  temp: boolean
}
export interface TabHost {
  show(id: string): void
  close(id: string): void
  /** It is to stay, although it was opened by a mere click. */
  keep(id: string): void
  menu(id: string): void
  /** They were dragged into this order. */
  order(ids: string[]): void
}

/** For files of the same name: as much of their folders as tells them apart. */
export function folderHints(paths: (string | null)[]): string[] {
  const folders = paths.map((p) => (p ? dirname(p).split(/[\\/]/).filter(Boolean) : []))
  const last = (i: number, n: number) => folders[i].slice(-n).join('\\')
  return paths.map((p, i) => {
    const same = paths.flatMap((q, k) => (p && q && k !== i && basename(q).toLowerCase() === basename(p).toLowerCase() ? [k] : []))
    if (!same.length) return ''
    let n = 1
    while (n < folders[i].length && same.some((k) => last(k, n).toLowerCase() === last(i, n).toLowerCase())) n++
    return last(i, n)
  })
}

/** Further than this with the button held down is a drag, not a click. */
const DRAG = 5

export class TabBar {
  private tabs = new Map<string, HTMLElement>()
  private drawn = ''
  private dragging = false

  constructor(private root: HTMLElement, private host: TabHost) {
    root.role = 'tablist'
    root.addEventListener('wheel', (e) => { if (!e.deltaX) root.scrollLeft += e.deltaY }, { passive: true })
    // Its clicks leave the caret in the text. The middle button would begin to scroll.
    root.addEventListener('mousedown', (e) => e.preventDefault())
  }

  set(looks: TabLook[], shown: string): void {
    const key = JSON.stringify([looks, shown])
    if (key === this.drawn) return
    this.drawn = key
    this.root.hidden = looks.length < 2
    const hints = folderHints(looks.map((t) => t.path))
    for (const [id, el] of this.tabs) if (!looks.some((t) => t.id === id)) { el.remove(); this.tabs.delete(id) }
    looks.forEach((t, i) => {
      const el = this.tabs.get(t.id) ?? this.make(t.id)
      const [label, button] = el.children as unknown as [HTMLElement, HTMLElement]
      label.replaceChildren(t.name.replace(/\.(md|markdown)$/i, ''), ...(hints[i] ? [h('small', null, hints[i])] : []))
      el.title = (t.path ?? t.name) + (t.temp ? '\n' + tr('临时打开：在侧边栏点别的文件会取代它，双击这里可保留', 'Opened for the time being: the next file clicked in the side bar takes its place. Double-click to keep it.') : '')
      el.ariaSelected = String(t.id === shown)
      el.classList.toggle('temp', t.temp)
      if (t.unsaved && !el.classList.contains('unsaved')) el.classList.remove('pressed')
      el.classList.toggle('unsaved', t.unsaved)
      button.ariaLabel = t.unsaved ? tr('关闭（有未保存的更改）', 'Close (unsaved changes)') : tr('关闭', 'Close')
      if (this.dragging ? !el.isConnected : this.root.children[i] !== el) this.root.insertBefore(el, this.root.children[i] ?? null)
    })
    if (!this.dragging) this.tabs.get(shown)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /** The document has been saved. */
  press(id: string): void { const el = this.tabs.get(id); if (el) pressSeal(el) }

  private make(id: string): HTMLElement {
    const el = h('div', {
      className: 'tab', role: 'tab', data: { id },
      onpointerdown: (e: PointerEvent) => { if (e.button === 0) { this.host.show(id); this.drag(el, e) } },
      onauxclick: (e: MouseEvent) => { if (e.button === 1) this.host.close(id) },
      ondblclick: () => this.host.keep(id),
      oncontextmenu: (e: Event) => { e.preventDefault(); this.host.menu(id) }
    }, h('span', { className: 'tab-name' }), h('button', {
      className: 'tab-close', type: 'button', tabIndex: -1, onpointerdown: (e: Event) => e.stopPropagation(), ondblclick: (e: Event) => e.stopPropagation(), onclick: () => this.host.close(id)
    }, icon('close')))
    this.tabs.set(id, el)
    return el
  }

  private drag(el: HTMLElement, down: PointerEvent): void {
    let from = down.clientX
    // The title bar undoes the zoom of the page.
    const scale = el.getBoundingClientRect().width / el.offsetWidth || 1
    const move = (e: PointerEvent) => {
      if (!this.dragging && Math.abs(e.clientX - from) < DRAG) return
      this.dragging = true
      el.classList.add('dragged')
      const place = () => {
        const { left, right } = this.root.getBoundingClientRect()
        el.style.transform = ''
        const at = el.getBoundingClientRect()
        el.style.transform = `translateX(${Math.max(left - at.left, Math.min(e.clientX - from, right - at.right)) / scale}px)`
      }
      place()
      const me = el.getBoundingClientRect()
      const middle = (x: Element) => { const r = x.getBoundingClientRect(); return (r.left + r.right) / 2 }
      const [before, after] = [el.previousElementSibling, el.nextElementSibling]
      const old = el.offsetLeft
      // The other tab goes to the other side of this one.
      if (after && me.right > middle(after)) el.before(after)
      else if (before && me.left < middle(before)) el.after(before)
      else return
      from += (el.offsetLeft - old) * scale
      place()
    }
    const up = () => {
      for (const what of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(what, up)
      window.removeEventListener('pointermove', move)
      if (!this.dragging) return
      this.dragging = false
      el.classList.remove('dragged')
      el.style.transform = ''
      this.host.order([...this.root.children].map((x) => (x as HTMLElement).dataset.id!))
    }
    window.addEventListener('pointermove', move)
    for (const what of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(what, up)
  }
}
