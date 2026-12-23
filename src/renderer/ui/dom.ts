type Child = Node | string | null | undefined | false
type Props = Record<string, unknown>

/** Creates an element: `on*` keys become listeners, `data` a dataset, everything else a property or attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v as EventListener)
    else if (k === 'data') Object.assign(el.dataset, v)
    else if (k in el && k !== 'list') (el as unknown as Props)[k] = v
    else el.setAttribute(k, String(v))
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false))
  return el
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T

/** A style rule for script to change, for elements whose attributes are not ours to set, such as the blocks of the document. */
export function ownRule(selector: string): CSSStyleRule {
  const sheet = new CSSStyleSheet()
  sheet.insertRule(`${selector} {}`)
  document.adoptedStyleSheets.push(sheet)
  return sheet.cssRules[0] as CSSStyleRule
}

/** Puts the stylesheet of a theme into the page. `loaded` tells whether it arrived; if not, the element is gone again. */
export function themeLink(id: string): { link: HTMLLinkElement; loaded: Promise<boolean> } {
  const link = h('link', { id: 'theme', data: { id }, rel: 'stylesheet', href: `cinnabar://theme/${encodeURIComponent(id)}.css?v=${Date.now()}` })
  const loaded = new Promise<boolean>((done) => {
    link.onload = () => done(true)
    link.onerror = () => { link.remove(); done(false) }
  })
  document.head.append(link)
  return { link, loaded }
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { cancel(): void } {
  let t = 0
  const run = (...a: A) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms) }
  run.cancel = () => clearTimeout(t)
  return run
}

/** Inline SVG icons, 16x16, stroke = currentColor. */
const paths: Record<string, string> = {
  search: '<circle cx="7" cy="7" r="4.3"/><path d="m10.3 10.3 3.7 3.7"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  tree: '<path d="M3 3v8.500h3M3 6.500h3M8.5 6.500H13M8.5 11.500H13M5 3h5"/>',
  list: '<path d="M3 4h10M3 8h10M3 12h10"/>',
  more: '<path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.4" stroke-linecap="round"/>',
  close: '<path d="m4 4 8 8M12 4l-8 8"/>',
  up: '<path d="m4 10 4-4 4 4"/>',
  down: '<path d="m4 6 4 4 4-4"/>',
  chevron: '<path d="m6 4 4 4-4 4"/>',
  folder: '<path d="M2 4.500h4.200l1.3 1.500H14v6.500H2z"/>',
  file: '<path d="M4 2h5l3 3v9H4zM9 2v3h3"/>',
  sidebar: '<path d="M2 3h12v10H2zM6 3v10"/>',
  theme: '<path d="M8 1.800c2.500 3 4.200 5.200 4.200 7.600a4.200 4.200 0 0 1-8.400 0C3.800 7 5.500 4.800 8 1.800z"/><path d="M6 9.800A2.100 2.100 0 0 0 8 11.700"/>',
  source: '<path d="m5.5 4.5-3.5 3.5 3.5 3.500M10.5 4.500l3.5 3.5-3.5 3.5"/>'
}
export function icon(name: keyof typeof paths): HTMLElement {
  const s = h('span', { className: 'icon' })
  s.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3">${paths[name]}</svg>`
  return s
}

/** Small modal form. Resolves with the field values, or null when dismissed. */
export function ask(title: string, fields: { id: string; label: string; value: string; type?: string; min?: number; max?: number }[], ok: string, cancel: string): Promise<Record<string, string> | null> {
  return new Promise((done) => {
    const inputs = fields.map((f) => h('input', { id: `ask-${f.id}`, type: f.type ?? 'text', value: f.value, min: f.min, max: f.max }))
    const finish = (v: Record<string, string> | null) => { dialog.close(); dialog.remove(); done(v) }
    const submit = () => finish(Object.fromEntries(fields.map((f, i) => [f.id, inputs[i].value])))
    const dialog = h('dialog', { className: 'md-dialog', oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); submit() } },
        h('h3', null, title),
        ...fields.map((f, i) => h('label', null, h('span', null, f.label), inputs[i])),
        h('div', { className: 'md-dialog-buttons' },
          h('button', { type: 'button', onclick: () => finish(null) }, cancel), h('button', { type: 'submit', className: 'primary' }, ok))))
    document.body.append(dialog)
    dialog.showModal()
    inputs[0]?.select()
  })
}

let toastTimer = 0
export function toast(message: string, action?: { label: string; run: () => void }, ms = action ? 6000 : 3500): void {
  document.querySelector('.md-toast')?.remove()
  const el = h('div', { className: 'md-toast', role: 'status' }, message, action && h('button', { onclick: () => { el.remove(); action.run() } }, action.label))
  document.body.append(el)
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.remove(), ms)
}
