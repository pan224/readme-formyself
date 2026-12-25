/** Title bar with the menu bar, drawn by the page so that both follow the theme. The menu itself is built by the main process. */
import type { MenuNode } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { $, h, icon, pressSeal } from './dom'

/** What Windows needs for its buttons, what must stay free to move the window by, and what a tab wants. */
const [CORNER, HANDLE, TAB] = [138, 48, 118]

interface Panel { el: HTMLElement; nodes: MenuNode[]; path: number[]; index: number }

export class MenuBar {
  private roots: MenuNode[] = []
  private names = h('div', { className: 'menu-names', role: 'menubar' })
  /** All of the menus behind one button, when tabs need the room. */
  private all = h('button', { className: 'menu-name menu-all', type: 'button', tabIndex: -1, ariaHasPopup: 'menu', title: tr('菜单 (Alt)', 'Menu (Alt)'), onmousedown: () => { if (this.panels.length) this.close(); else void this.openAll() } }, icon('menu'))
  private name = h('span')
  private title = h('div', { className: 'titlebar-title' }, this.name)
  private panels: Panel[] = []
  /** The highlighted top-level entry, or -1 while the menu bar is idle. */
  private current = -1
  private altOnly = false
  private hoverTimer = 0
  private request = 0

  constructor(private bar: HTMLElement, private hasShortcut: (e: KeyboardEvent) => boolean) {
    bar.append(h('div', { className: 'menu-place' }, this.names, this.all), this.title, h('div', { className: 'titlebar-buttons' }))
    new ResizeObserver(() => this.fit()).observe(bar)
    // Keep the caret and selection of the editor: the menu acts on them.
    bar.addEventListener('mousedown', (e) => e.preventDefault())
    window.addEventListener('mousedown', (e) => { this.altOnly = false; if (!(e.target as Element).closest?.('.menu-place, .menu-panel')) this.close() }, true)
    window.addEventListener('blur', () => { this.altOnly = false; this.close() })
    window.addEventListener('resize', () => this.close())
    window.addEventListener('keydown', (e) => this.onKey(e), true)
    window.addEventListener('keyup', (e) => {
      if (e.key !== 'Alt' || !this.altOnly) return
      this.altOnly = false
      e.preventDefault()
      if (this.current >= 0) this.close()
      else this.highlight(0)
    }, true)
    void this.load()
  }

  setTitle(name: string, dirty: boolean): void {
    // Even the same text would make the browser draw a frame, and this comes after every key.
    if (this.name.textContent !== name) this.name.textContent = name
    if (dirty && !this.title.classList.contains('dirty')) this.title.classList.remove('pressed')
    this.title.classList.toggle('dirty', dirty)
  }
  /** The document has been saved. */
  press(): void { pressSeal(this.title) }

  /** Reads the menu again, for example after the language changed. */
  async load(): Promise<void> {
    this.roots = await window.cinnabar.menu()
    this.names.replaceChildren(...this.roots.map((r, i) => h('button', {
      type: 'button', tabIndex: -1, role: 'menuitem', ariaHasPopup: 'menu', className: 'menu-name',
      onmousedown: () => { if (this.current === i && this.panels.length) this.close(); else void this.open(i) },
      onmouseenter: () => { if (this.current >= 0 && this.current !== i && this.panels.length) void this.open(i) }
    }, r.label)))
    this.names.classList.remove('gone')
    this.width = this.names.offsetWidth
    this.fit()
    this.highlight(this.current)
  }

  private width = 0
  private count = 0
  private get compact(): boolean { return this.names.classList.contains('gone') }
  /** So many tabs stand beside the menus. */
  setTabs(count: number): void { if (count !== this.count) { this.count = count; this.fit() } }
  private fit(): void {
    // Not in the window just now, as in full screen.
    if (!this.bar.offsetWidth) return
    const room = this.bar.offsetWidth - this.width - CORNER - HANDLE
    this.names.classList.toggle('gone', room < Math.min(this.count, 4) * TAB)
  }

  private highlight(i: number): void {
    this.current = i
    this.bar.classList.toggle('menu-open', i >= 0)
    this.all.classList.toggle('active', i >= 0)
    ;[...this.names.children].forEach((el, k) => el.classList.toggle('active', k === i))
  }

  close(): void {
    this.request++
    clearTimeout(this.hoverTimer)
    this.trim(0)
    if (this.current >= 0) this.highlight(-1)
  }

  private trim(depth: number): void { for (const p of this.panels.splice(depth)) p.el.remove() }

  private async open(i: number, selectFirst = false): Promise<void> {
    const request = ++this.request
    this.trim(0)
    this.highlight(i)
    // Read it afresh: check marks and recent files change.
    const roots = await window.cinnabar.menu()
    if (request !== this.request) return
    this.roots = roots
    const at = (this.compact ? this.all : this.names.children[i]).getBoundingClientRect()
    this.show(roots[i].items, [i], at.left, at.bottom, selectFirst)
  }
  /** The menus one below the other. */
  private async openAll(selectFirst = false): Promise<void> {
    const request = ++this.request
    this.trim(0)
    this.highlight(0)
    const roots = await window.cinnabar.menu()
    if (request !== this.request) return
    this.roots = roots
    const at = this.all.getBoundingClientRect()
    this.show(roots, [], at.left, at.bottom, selectFirst)
  }

  private show(nodes: MenuNode[], path: number[], x: number, y: number, selectFirst: boolean, flipAt?: number): void {
    const el = h('div', { className: 'menu-panel', role: 'menu' })
    const panel: Panel = { el, nodes, path, index: -1 }
    const depth = this.panels.length
    nodes.forEach((node, i) => {
      if (node.type === 'separator') { el.append(h('div', { className: 'menu-separator', role: 'separator' })); return }
      el.append(h('div', {
        className: `menu-item${node.enabled ? '' : ' disabled'}${node.checked ? ' checked ' + node.type : ''}`, role: node.type === 'normal' || node.type === 'submenu' ? 'menuitem' : `menuitem${node.type}`,
        ariaChecked: node.type === 'checkbox' || node.type === 'radio' ? String(node.checked) : null, ariaDisabled: String(!node.enabled), data: { index: String(i) },
        onmousemove: () => {
          if (panel.index === i) return
          this.select(panel, i)
          clearTimeout(this.hoverTimer)
          // A short delay lets the pointer cross other entries on its way into a submenu.
          this.hoverTimer = window.setTimeout(() => { if (panel.index === i) { this.trim(depth + 1); if (node.type === 'submenu' && node.enabled) this.enter(panel, false) } }, 160)
        },
        onclick: () => this.choose(panel, i)
      }, h('span', { className: 'menu-label' }, node.label), node.type === 'submenu' ? icon('chevron') : h('span', { className: 'menu-key' }, node.key)))
    })
    this.bar.append(el)
    this.panels.push(panel)
    // The bar undoes the page zoom, so lengths set inside it are smaller than those measured from outside.
    const scale = el.getBoundingClientRect().width / el.offsetWidth || 1
    const box = el.getBoundingClientRect()
    if (x + box.width > innerWidth - 4) x = Math.max(4, (flipAt ?? innerWidth - 4) - box.width)
    y = Math.max(4, Math.min(y, innerHeight - box.height - 6))
    Object.assign(el.style, { left: `${x / scale}px`, top: `${y / scale}px` })
    if (selectFirst) this.step(panel, 1)
  }

  private item(panel: Panel, i: number): HTMLElement | null { return panel.el.querySelector(`[data-index="${i}"]`) }

  private select(panel: Panel, i: number): void {
    this.item(panel, panel.index)?.classList.remove('active')
    panel.index = i
    const el = this.item(panel, i)
    el?.classList.add('active')
    el?.scrollIntoView({ block: 'nearest' })
  }

  private step(panel: Panel, by: number): void {
    const { nodes } = panel
    let i = panel.index < 0 && by < 0 ? nodes.length : panel.index
    for (let k = 0; k < nodes.length; k++) {
      i = (i + by + nodes.length) % nodes.length
      if (nodes[i].type !== 'separator' && nodes[i].enabled) { this.select(panel, i); return }
    }
  }

  private enter(panel: Panel, selectFirst: boolean): void {
    const at = this.item(panel, panel.index)!.getBoundingClientRect()
    this.trim(this.panels.indexOf(panel) + 1)
    this.show(panel.nodes[panel.index].items, [...panel.path, panel.index], at.right - 2, at.top - 5, selectFirst, at.left + 2)
  }

  private choose(panel: Panel, i: number): void {
    const node = panel.nodes[i]
    if (!node?.enabled || node.type === 'separator') return
    this.select(panel, i)
    if (node.type === 'submenu') { this.enter(panel, false); return }
    this.close()
    window.cinnabar.menuClick([...panel.path, i])
  }

  private onKey(e: KeyboardEvent): void {
    this.altOnly = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey
    if (e.isComposing) return
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation() }
    if (this.current < 0) {
      const i = e.altKey && !e.ctrlKey && !e.shiftKey && !this.hasShortcut(e) ? this.roots.findIndex((r) => r.mnemonic && `Key${r.mnemonic.toUpperCase()}` === e.code) : -1
      if (i >= 0) { stop(); void this.open(i, true) }
      return
    }
    if (e.key === 'Alt' || e.key === 'Shift' || e.key === 'Control') return
    stop()
    const panel = this.panels.at(-1)
    const begin = () => void (this.compact ? this.openAll(true) : this.open(this.current, true))
    const turn = (by: number) => {
      // There is nothing beside a list of all menus.
      if (panel ? !panel.path.length : this.compact) return
      const next = (this.current + by + this.roots.length) % this.roots.length
      if (this.panels.length) void this.open(next, true)
      else this.highlight(next)
    }
    if (e.key === 'Escape') { if (this.panels.length > 1) this.trim(this.panels.length - 1); else this.close() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (panel) this.step(panel, e.key === 'ArrowDown' ? 1 : -1); else begin() }
    else if (e.key === 'ArrowRight') { if (panel?.nodes[panel.index]?.type === 'submenu' && panel.nodes[panel.index].enabled) this.enter(panel, true); else turn(1) }
    else if (e.key === 'ArrowLeft') { if (this.panels.length > 1) this.trim(this.panels.length - 1); else turn(-1) }
    else if (e.key === 'Enter' || e.key === ' ') {
      if (!panel) begin()
      else if (panel.nodes[panel.index]?.type === 'submenu') this.enter(panel, true)
      else this.choose(panel, panel.index)
    } else if (!panel) {
      const i = this.roots.findIndex((r) => `Key${r.mnemonic.toUpperCase()}` === e.code)
      if (i >= 0) void this.open(i, true)
    }
  }
}

/** Tells the main process which colours the corner buttons need. */
export function reportFrame(dark: boolean): void {
  const at = $('titlebar') ?? document.body
  const style = getComputedStyle(at)
  const clear = /^(transparent|rgba\(.*, 0\))$/
  const color = clear.test(style.backgroundColor) ? getComputedStyle(document.body).backgroundColor : style.backgroundColor
  window.cinnabar.setFrame({ dark, color, symbol: style.color })
}
