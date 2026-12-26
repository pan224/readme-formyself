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

/** Puts the stylesheet of a theme into the page. `loaded` tells whether it arrived; if not, the element is gone again. */
export function themeLink(id: string, media = 'all'): { link: HTMLLinkElement; loaded: Promise<boolean> } {
  const link = h('link', { id: 'theme', data: { id }, rel: 'stylesheet', media, href: `cinnabar://theme/${encodeURIComponent(id)}.css?v=${Date.now()}` })
  const loaded = new Promise<boolean>((done) => {
    link.onload = () => done(true)
    link.onerror = () => { link.remove(); done(false) }
  })
  document.head.append(link)
  return { link, loaded }
}

/** The seal that stands for unsaved text is put down on the paper, and its ink fades (app.css). */
export function pressSeal(el: HTMLElement): void {
  el.classList.remove('pressed')
  // Or it would go on with the last time.
  void el.offsetWidth
  el.classList.add('pressed')
  setTimeout(() => el.classList.remove('pressed'), 1000)
}

/**
 * From day to night and back. The new look is there at once, below a veil in the colour of the old paper that lifts
 * by and by. The transitions the browser offers for this swallow every click as long as they last.
 * `change` tells whether it has become night or day.
 */
export function fade(change: () => boolean): void {
  const old = getComputedStyle(document.body).backgroundColor
  if (!change() || document.visibilityState !== 'visible' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  document.querySelector('.veil')?.remove()
  const veil = h('div', { className: 'veil', ariaHidden: 'true' })
  veil.style.background = old
  document.body.append(veil)
  const lift = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'cubic-bezier(.3, 0, .5, 1)' })
  lift.onfinish = lift.oncancel = () => veil.remove()
}

/** Runs `fn` when no call has come for `ms`, and at the latest `most` after the first one. `flush` runs it now if it is still to come. */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number, most = Infinity): ((...a: A) => void) & { cancel(): void; flush(): void } {
  let t = 0
  let first = 0
  let waiting: (() => void) | null = null
  const run = (...a: A) => {
    clearTimeout(t)
    const now = performance.now()
    first ||= now
    waiting = () => { first = 0; waiting = null; fn(...a) }
    t = window.setTimeout(waiting, Math.min(ms, Math.max(0, first + most - now)))
  }
  run.cancel = () => { clearTimeout(t); first = 0; waiting = null }
  run.flush = () => { clearTimeout(t); waiting?.() }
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
  fold: '<path d="m4 4 4 4-4 4M8.500 4l4 4-4 4"/>',
  unfold: '<path d="m12 4-4 4 4 4M7.500 4l-4 4 4 4"/>',
  menu: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>',
  reader: '<path d="M8 4.200C6.500 3 4.300 2.800 2 3v9.500c2.300-.2 4.500 0 6 1.200 1.500-1.200 3.700-1.400 6-1.200V3c-2.300-.2-4.500 0-6 1.200zM8 4.200v9.500"/>',
  back: '<path d="M6.500 3.500 3 7l3.500 3.500M3 7h6.500a3 3 0 0 1 0 6H7"/>',
  sidebar: '<path d="M2 3h12v10H2zM6 3v10"/>',
  theme: '<path d="M8 1.800c2.500 3 4.200 5.200 4.200 7.600a4.200 4.200 0 0 1-8.400 0C3.800 7 5.500 4.800 8 1.800z"/><path d="M6 9.800A2.100 2.100 0 0 0 8 11.700"/>',
  toolbox: '<path d="M2 3h12v10H2zM10 3v10M11.600 6h.8M11.600 8.500h.8"/>',
  'align-left': '<path d="M2.500 3.500h11M2.500 6.500h7M2.500 9.500h11M2.500 12.500h7"/>',
  'align-center': '<path d="M2.500 3.500h11M4.500 6.500h7M2.500 9.500h11M4.500 12.500h7"/>',
  'align-right': '<path d="M2.500 3.500h11M6.500 6.500h7M2.500 9.500h11M6.500 12.500h7"/>',
  bulletList: '<path d="M6 4h8M6 8h8M6 12h8"/><path d="M2.800 4h.01M2.800 8h.01M2.800 12h.01" stroke-width="2.4" stroke-linecap="round"/>',
  orderedList: '<path d="M7 4h7M7 8h7M7 12h7M2.200 3.200 3.300 2.500v4M2 9.800c.3-.9 2-.9 2 .1 0 .9-2 1.800-2 2.800h2.200"/>',
  taskList: '<path d="M2 2.800h3.400v3.400H2zM2 9.800h3.400v3.400H2zM8 4.500h6M8 11.500h6"/>',
  quote: '<path d="M3 3v10M6.500 4.500H14M6.500 8H14M6.500 11.500h5"/>',
  indent: '<path d="M2.500 3.500h11M7.500 6.500h6M7.500 9.500h6M2.500 12.500h11M2.500 6l2 2-2 2"/>',
  outdent: '<path d="M2.500 3.500h11M7.500 6.500h6M7.500 9.500h6M2.500 12.500h11M4.500 6l-2 2 2 2"/>',
  link: '<path d="m6.600 9.400 2.800-2.800M7.300 4.700l1.400-1.400a2.830 2.830 0 0 1 4 4l-1.400 1.400M8.700 11.300l-1.400 1.400a2.830 2.830 0 0 1-4-4l1.400-1.400"/>',
  image: '<path d="M2 3h12v10H2zM2 11l3.500-3.500 3 3 2-2L14 12"/><circle cx="10.500" cy="6" r="1"/>',
  diagram: '<path d="M5.500 2h5v3.500h-5zM1.500 10.500h5V14h-5zM9.500 10.500h5V14h-5zM8 5.500V8M4 10.500V8h8v2.500"/>',
  wave: '<path d="M1.500 6V2.500h3.200V6h3.200V2.500h3.200V6h3.400"/><path d="M1.500 9.500h3l1.200 4h3l1.200-4h4.600M4.500 13.500h-3M9.900 13.500h4.600M4.500 13.500l1.200-4h3l1.200 4"/>',
  vcd: '<path d="M8 1.500v5.300M5.700 4.700 8 7l2.300-2.300"/><path d="M1.500 14v-3.700h3.300V14h3.200v-3.700h3.300V14h3.200"/>',
  table: '<path d="M2 3h12v10H2zM2 6.500h12M2 9.800h12M6 3v10M10 3v10"/>',
  codeBlock: '<path d="M2 3h12v10H2zM6 6 4.200 8 6 10M10 6l1.800 2L10 10"/>',
  formula: '<path d="M12.500 4.800V3h-9L8 8l-4.500 5h9v-1.800"/>',
  footnote: '<path d="M2 4.500h6M2 8h8M2 11.500h11M11.200 3.200l1.300-.8v4.400"/>',
  remark: '<path d="M2.500 3h11v8H8.300l-3 2.500V11H2.500z"/><path d="M5.200 5.900h5.600M5.200 8.200h3.600"/>',
  proof: '<path d="M2.500 3.500h8M2.500 6.500h6M2.500 9.500h3.500"/><path d="m7.800 10.300 2.200 2.200 3.800-5.500"/>',
  alert: '<path d="M2 3h12v10H2z"/><path d="M8 5.400v3.200"/><path d="M8 10.700h.01" stroke-width="1.9" stroke-linecap="round"/>',
  docLink: '<path d="M7 14H4V2h5l3 3v2.500M9 2v3h3"/><path d="M8 11.500h5.500M11.500 9.300l2.200 2.200-2.200 2.200"/>',
  formulaRef: '<path d="M4.500 3c-2 3-2 7 0 10M11.500 3c2 3 2 7 0 10M6.800 6.300 8.300 5.300V11"/>',
  hr: '<path d="M2 8h12"/><path d="M4 4h8M4 12h8" opacity=".45"/>',
  toc: '<path d="M2.500 4h7M4.500 8h5M4.500 12h5M12.500 4h1M12.500 8h1M12.500 12h1"/>',
  clear: '<path d="m9.500 3 4 4-6 6H5L2.500 10.500zM6 6.500l4 4M7.500 13h6"/>',
  source: '<path d="m5.5 4.5-3.5 3.5 3.5 3.500M10.5 4.500l3.5 3.5-3.5 3.5"/>'
}
const icons = new Map<string, HTMLElement>()
export function icon(name: keyof typeof paths): HTMLElement {
  let s = icons.get(name)
  if (!s) {
    s = h('span', { className: 'icon' })
    s.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3">${paths[name]}</svg>`
    icons.set(name, s)
  }
  // The file tree needs two for each of thousands of rows: copying is quicker than reading the markup again.
  return s.cloneNode(true) as HTMLElement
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
/** Another line for a message that is still there, which then stays a little longer. */
export function toastMore(el: HTMLElement, message: string, action: { label: string; run: () => void }, ms = 9000): void {
  if (!el.isConnected) return
  el.append(h('div', null, message, h('button', { onclick: () => { el.remove(); action.run() } }, action.label)))
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.remove(), ms)
}
export function toast(message: string, action?: { label: string; run: () => void }, ms = action ? 6000 : 3500): HTMLElement {
  document.querySelector('.md-toast')?.remove()
  const el = h('div', { className: 'md-toast', role: 'status' }, message, action && h('button', { onclick: () => { el.remove(); action.run() } }, action.label))
  document.body.append(el)
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.remove(), ms)
  return el
}
