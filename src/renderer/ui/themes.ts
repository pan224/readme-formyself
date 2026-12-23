/** Theme swatches: a corner of each theme's paper with one character in its ink. */
import type { ThemeInfo } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h } from './dom'

/** A single-choice list of swatches. Arrow keys move and choose, as in any radio group. */
export function themeSwatches(themes: ThemeInfo[], current: string, pick: (id: string) => void, id?: string): HTMLElement {
  const choose = (el: HTMLElement) => {
    for (const x of group.querySelectorAll<HTMLElement>('.swatch')) { const on = x === el; x.ariaChecked = String(on); x.tabIndex = on ? 0 : -1 }
    pick(el.dataset.theme!)
  }
  const known = themes.some((t) => t.id === current)
  const group = h('div', { className: 'swatches', role: 'radiogroup', ariaLabel: tr('主题', 'Theme'), id }, ...themes.map((t, i) => {
    const paper = h('span', { className: 'swatch-paper', ariaHidden: 'true' }, h('span', { className: 'swatch-glyph' }, tr('永', 'Ag')), h('span', { className: 'swatch-caret' }))
    for (const [k, v] of Object.entries(t.vars)) paper.style.setProperty(k, v)
    if (t.heading) paper.style.setProperty('--swatch-ink', t.heading)
    return h('button', {
      type: 'button', className: 'swatch', role: 'radio', ariaChecked: String(t.id === current), tabIndex: t.id === current || (!known && !i) ? 0 : -1, data: { theme: t.id },
      onclick: (e: Event) => choose(e.currentTarget as HTMLElement)
    }, paper, h('span', { className: 'swatch-name' }, t.label))
  }))
  group.addEventListener('keydown', (e) => {
    const all = [...group.querySelectorAll<HTMLElement>('.swatch')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const perRow = all.filter((x) => x.offsetTop === all[0].offsetTop).length
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow, ArrowUp: -perRow }[e.key]
    if (at < 0 || !by) return
    e.preventDefault()
    const next = all[Math.max(0, Math.min(all.length - 1, at + by))]
    next.focus()
    choose(next)
  })
  return group
}

interface PanelHost {
  current(): string
  pick(id: string): void
  fontSize(): number
  setFontSize(n: number): void
  closed(): void
}

/** The panel above the status bar for changing theme and text size while looking at the document. */
export async function toggleThemePanel(anchor: HTMLElement, host: PanelHost): Promise<void> {
  const old = document.getElementById('theme-panel')
  if (old) { old.dispatchEvent(new Event('dismiss')); return }
  const themes = await window.mojian.themes()
  if (document.getElementById('theme-panel')) return
  const size = h('output', null, String(host.fontSize()))
  const resize = (by: number) => { host.setFontSize(Math.max(10, Math.min(32, host.fontSize() + by))); size.textContent = String(host.fontSize()) }
  const outside = (e: MouseEvent) => { const at = e.target as Node; if (!panel.contains(at) && !anchor.contains(at)) dismiss() }
  const dismiss = () => { panel.remove(); window.removeEventListener('mousedown', outside, true); anchor.classList.remove('on'); host.closed() }
  const panel = h('div', { id: 'theme-panel', role: 'dialog', ariaLabel: tr('主题与字号', 'Theme and text size'), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); dismiss() } } },
    themeSwatches(themes, host.current(), host.pick),
    h('div', { className: 'theme-size' }, h('span', null, tr('字号', 'Text size')),
      h('button', { type: 'button', ariaLabel: tr('减小字号', 'Smaller text'), onclick: () => resize(-1) }, '−'), size,
      h('button', { type: 'button', ariaLabel: tr('增大字号', 'Larger text'), onclick: () => resize(1) }, '+')))
  panel.addEventListener('dismiss', dismiss)
  window.addEventListener('mousedown', outside, true)
  anchor.classList.add('on')
  document.body.append(panel)
  panel.querySelector<HTMLElement>('.swatch[tabindex="0"]')?.focus()
}
