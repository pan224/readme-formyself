/** Choosing how the document looks: day or night, theme, width and size of the text. */
import type { Settings, ThemeInfo } from '../../shared/types'
import { tr } from '../../shared/i18n'
import { h } from './dom'

/** A single-choice list of swatches: a corner of each theme's paper with one character in its ink. Arrow keys move and choose, as in any radio group. */
function themeSwatches(themes: ThemeInfo[], current: string, pick: (id: string) => void, id: string, label: string): { el: HTMLElement; show(id: string): void } {
  /** Says what the theme is like that is pointed at, or else the one that is chosen. */
  const about = h('span', { className: 'theme-about', role: 'status' })
  const tell = (el?: Element | null) => { about.textContent = themes.find((t) => t.id === ((el?.closest('.swatch') ?? group.querySelector('[aria-checked=true]')) as HTMLElement | null)?.dataset.theme)?.about ?? '' }
  const choose = (el: HTMLElement) => {
    for (const x of group.querySelectorAll<HTMLElement>('.swatch')) { const on = x === el; x.ariaChecked = String(on); x.tabIndex = on ? 0 : -1 }
    pick(el.dataset.theme!)
  }
  const known = themes.some((t) => t.id === current)
  const swatches = themes.map((t, i) => {
    const paper = h('span', { className: 'swatch-paper', ariaHidden: 'true' }, h('span', { className: 'swatch-glyph' }, tr('永', 'Ag')), h('span', { className: 'swatch-caret' }))
    for (const [k, v] of Object.entries(t.vars)) paper.style.setProperty(k, v)
    if (t.heading) paper.style.setProperty('--swatch-ink', t.heading)
    return h('button', {
      type: 'button', className: 'swatch', role: 'radio', ariaChecked: String(t.id === current), tabIndex: t.id === current || (!known && !i) ? 0 : -1, data: { theme: t.id },
      onclick: (e: Event) => choose(e.currentTarget as HTMLElement)
    }, paper, h('span', { className: 'swatch-name' }, t.label))
  })
  const names = [...new Set(themes.map((t) => t.group))]
  const group = h('div', { className: 'swatches', role: 'radiogroup', ariaLabel: label, id }, ...names.map((name) => {
    const own = swatches.filter((_, i) => themes[i].group === name)
    const box = h('div', { className: 'swatch-group' }, names.length > 1 && h('div', { className: 'swatch-kind' }, name || tr('自己的', 'Your Own')), ...own)
    // Those of the user can be any number.
    box.style.gridColumn = name ? `span ${own.length}` : '1 / -1'
    return box
  }))
  group.addEventListener('mouseover', (e) => tell(e.target as Element))
  group.addEventListener('mouseleave', () => tell())
  group.addEventListener('focusin', (e) => tell(e.target as Element))
  group.addEventListener('focusout', () => tell())
  group.addEventListener('keydown', (e) => {
    const all = [...group.querySelectorAll<HTMLElement>('.swatch')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[e.key]
    if (at < 0 || !by) return
    e.preventDefault()
    const box = (x: HTMLElement) => x.getBoundingClientRect()
    const here = box(all[at])
    /** In the next row the one that is nearest. */
    const across = () => all.filter((x) => (box(x).top - here.top) * by > 10).sort((a, b) => Math.abs(box(a).top - here.top) - Math.abs(box(b).top - here.top) || Math.abs(box(a).left - here.left) - Math.abs(box(b).left - here.left))[0]
    const next = (Math.abs(by) === 1 ? all[at + by] : across()) ?? all[at]
    next.focus()
    choose(next)
  })
  tell()
  const show = (id: string) => {
    const known = swatches.some((x) => x.dataset.theme === id)
    swatches.forEach((x, k) => { const on = x.dataset.theme === id; x.ariaChecked = String(on); x.tabIndex = on || (!known && !k) ? 0 : -1 })
    if (!group.matches(':hover')) tell()
  }
  return { el: h('div', null, h('h4', null, label, about), group), show }
}

/**
 * The switch between day, night and the system's choice, with the themes for each.
 * Every choice goes to the main process; `update` shows the settings that come back.
 */
export function themeChooser(themes: ThemeInfo[], settings: () => Settings): { el: HTMLElement; update(): void } {
  const { cinnabar } = window
  const modes = ([['light', tr('白天', 'Day')], ['dark', tr('黑夜', 'Night')], ['system', tr('跟随系统', 'System')]] as const).map(([mode, label]) =>
    h('button', { type: 'button', role: 'radio', data: { mode }, onclick: () => cinnabar.mainCommand('colorMode', mode) }, label))
  const bar = h('div', { className: 'mode-switch', role: 'radiogroup', ariaLabel: tr('白天或黑夜', 'Day or night') }, ...modes)
  bar.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!by) return
    e.preventDefault()
    const next = modes[(modes.indexOf(document.activeElement as HTMLButtonElement) + by + modes.length) % modes.length]
    next.focus()
    next.click()
  })
  const pick = (id: string) => cinnabar.mainCommand('theme', id)
  const s = settings()
  const day = tr('白天的主题', 'Day themes')
  const night = tr('黑夜的主题', 'Night themes')
  const groups = [themeSwatches(themes.filter((t) => !t.dark), s.theme, pick, 'day-themes', day), themeSwatches(themes.filter((t) => t.dark), s.darkTheme, pick, 'night-themes', night)]
  const update = () => {
    const now = settings()
    for (const b of modes) { const on = b.dataset.mode === now.colorMode; b.ariaChecked = String(on); b.tabIndex = on ? 0 : -1 }
    groups.forEach((g, i) => g.show(i ? now.darkTheme : now.theme))
  }
  update()
  return { el: h('div', { className: 'theme-chooser' }, bar, ...groups.map((g) => g.el)), update }
}

export interface PanelHost {
  settings(): Settings
  fontSize(n: number): void
  /** `last` is false while the slider is still being dragged. */
  textWidth(percent: number, last: boolean): void
  /** Width of the text on screen, in percent of the space it has. */
  shownWidth(): number
  closed(): void
}
export interface ThemePanel { update(): void; close(): void }

/** The panel above the status bar for changing the look of the document while seeing it. */
export async function openThemePanel(anchor: HTMLElement, host: PanelHost): Promise<ThemePanel> {
  const chooser = themeChooser(await window.cinnabar.themes(), host.settings)
  const size = h('output')
  const resize = (by: number) => { host.fontSize(Math.max(10, Math.min(32, host.settings().fontSize + by))); update() }
  const slider = h('input', { type: 'range', id: 'text-width', min: 40, max: 100, step: 1, ariaLabel: tr('正文宽度', 'Text width') })
  slider.oninput = () => { host.textWidth(Number(slider.value), false); update() }
  slider.onchange = () => host.textWidth(Number(slider.value), true)
  const width = h('output')
  const reset = h('button', { type: 'button', onclick: () => { host.textWidth(0, true); update() } }, tr('按主题', 'Theme’s own'))
  const update = () => {
    const s = host.settings()
    chooser.update()
    size.textContent = String(s.fontSize)
    const shown = s.textWidth || host.shownWidth()
    slider.value = String(shown)
    width.textContent = `${shown}%`
    reset.disabled = !s.textWidth
  }
  const outside = (e: MouseEvent) => { const at = e.target as Node; if (!panel.contains(at) && !anchor.contains(at)) close() }
  // Also when the focus has gone back to the text by Tab.
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  const close = () => { panel.remove(); window.removeEventListener('mousedown', outside, true); window.removeEventListener('keydown', escape, true); anchor.classList.remove('on'); host.closed() }
  const panel = h('div', { id: 'theme-panel', role: 'dialog', ariaLabel: tr('主题、宽度与字号', 'Theme, width and text size') },
    chooser.el,
    h('div', { className: 'panel-row' }, h('label', { htmlFor: 'text-width' }, tr('正文宽度', 'Text width')), slider, width, reset),
    h('div', { className: 'panel-row' }, h('span', null, tr('字号', 'Text size')), h('span', { className: 'panel-gap' }),
      h('button', { type: 'button', ariaLabel: tr('减小字号', 'Smaller text'), onclick: () => resize(-1) }, '−'), size,
      h('button', { type: 'button', ariaLabel: tr('增大字号', 'Larger text'), onclick: () => resize(1) }, '+')))
  window.addEventListener('mousedown', outside, true)
  window.addEventListener('keydown', escape, true)
  anchor.classList.add('on')
  document.body.append(panel)
  update()
  panel.querySelector<HTMLElement>('.mode-switch [tabindex="0"]')?.focus()
  return { update, close }
}
