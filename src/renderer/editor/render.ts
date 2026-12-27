/** Renders math, diagrams and raw HTML. Everything here returns sanitized or library-generated markup. */
import DOMPurify from 'dompurify'
import katex from 'katex'
import 'katex/contrib/mhchem'
import { escapeHtml } from './entities'
import { resolveSrc, type PathContext } from './paths'
import { tr } from '../../shared/i18n'
import { mapSrcset } from '../../shared/sources'

const mathCache = new Map<string, string>()

/**
 * With `page`, for the editor itself, there is no MathML beside the formula. The stylesheet that Chromium adds as soon as
 * there is any has rules with `:nth-child`, by which every Enter restyles all blocks that follow. See also offscreen.ts.
 */
export function renderMath(tex: string, display: boolean, page = false): string {
  const key = (page ? 'P' : '') + (display ? 'D' : 'I') + tex
  let html = mathCache.get(key)
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, output: page ? 'html' : 'htmlAndMathml' })
    } catch (e) {
      html = `<span class="md-math-error">${escapeHtml(tex)}<br>${escapeHtml((e as Error).message.replace(/^KaTeX parse error: /, ''))}</span>`
    }
    if (mathCache.size > 5000) mathCache.clear()
    mathCache.set(key, html)
  }
  return html
}

const diagramCache = new Map<string, string>()
let serial = 0
/** Mermaid keeps global state, so renders run one at a time. */
let queue: Promise<unknown> = Promise.resolve()

/** js-sequence-diagrams source -> Mermaid. */
export function sequenceToMermaid(code: string): string {
  const out = ['sequenceDiagram']
  for (const raw of code.split('\n')) {
    const line = raw.trim()
    let m: RegExpExecArray | null
    if (!line || line.startsWith('#')) continue
    if ((m = /^title:\s*(.+)$/i.exec(line))) out.splice(0, 0, '---', `title: ${JSON.stringify(m[1])}`, '---')
    else if ((m = /^participant\s+(.+)$/i.exec(line))) out.push(`participant ${m[1]}`)
    else if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line))) out.push(`Note ${m[1].toLowerCase()} ${m[2].trim()}: ${m[3].replace(/\\n/g, '<br/>')}`)
    else if ((m = /^(.+?)\s*(--?>>?)\s*([^:]+):\s*(.*)$/.exec(line))) {
      const arrow = { '->': '->>', '-->': '-->>', '->>': '-)', '-->>': '--)' }[m[2]]
      out.push(`${m[1]}${arrow}${m[3].trim()}: ${m[4].replace(/\\n/g, '<br/>')}`)
    } else out.push(line)
  }
  return out.join('\n')
}

/** Named, not inherited: Mermaid measures its labels at the end of the page, and they would not fit in the font of the place where the diagram stands. */
const DIAGRAM_FONT = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'

export function renderDiagram(lang: string, code: string, dark: boolean): Promise<string> {
  const key = `${lang}|${dark}|${code}`
  const cached = diagramCache.get(key)
  if (cached !== undefined) return Promise.resolve(cached)
  const keep = (svg: string) => {
    if (diagramCache.size > 300) diagramCache.clear()
    diagramCache.set(key, svg)
    return svg
  }
  // Takes a few milliseconds, and need not wait for those that take long.
  if (lang === 'wavedrom') return import('./wave').then(({ drawWave }) => keep(purify.sanitize(drawWave(code), { USE_PROFILES: { svg: true } })))
  const job = queue.then(async () => {
    let svg: string
    if (lang === 'flow' || lang === 'flowchart') {
      const flowchart = (await import('flowchart.js')).default
      const host = document.createElement('div')
      host.style.cssText = 'position:absolute;left:-10000px;top:0'
      document.body.append(host)
      try {
        const color = dark ? '#ccc' : '#333'
        flowchart.parse(code).drawSVG(host, { 'line-width': 1.5, 'font-size': 14, 'line-color': color, 'element-color': color, 'font-color': color, fill: 'transparent', 'yes-text': 'yes', 'no-text': 'no', 'arrow-end': 'block' })
        // The heads of the arrows are references to one shape, and those do not get through below.
        for (const use of host.querySelectorAll<SVGUseElement>('marker > use')) {
          const shape = host.querySelector(`[id="${use.href.baseVal.slice(1)}"]`)?.cloneNode(true) as Element | undefined
          if (!shape) continue
          shape.removeAttribute('id')
          for (const { name, value } of use.attributes) if (!/href$/.test(name)) shape.setAttribute(name, value)
          use.replaceWith(shape)
        }
        // Unlike Mermaid, flowchart.js passes links on unchecked.
        svg = purify.sanitize(host.innerHTML, { USE_PROFILES: { svg: true, svgFilters: true } }).replace('<svg ', '<svg class="md-flow" ')
      } finally { host.remove() }
    } else {
      const { default: mermaid } = await import('mermaid')
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: DIAGRAM_FONT, suppressErrorRendering: true,
        // As wide as the text is. It would take the whole screen, and be shrunk with its letters.
        gantt: { useWidth: 720 },
        // Every group would have a colour of its own, whatever the page looks like.
        themeVariables: { borderColorArray: [], bkgColorArray: [] }
      })
      svg = (await mermaid.render(`mermaid-${++serial}`, lang === 'sequence' ? sequenceToMermaid(code) : code)).svg
      // Drawn in the colours of the page (content.css), unless the author has chosen others.
      if (!/\btheme(?:Variables|CSS)?["']?\s*:/.test(code)) svg = svg.replace('<svg ', '<svg data-paper ')
    }
    return keep(svg)
  })
  queue = job.catch(() => {})
  return job
}

/** A diagram as a picture on white, for formats that cannot take the drawing itself. `css`: the stylesheet it takes its colours from. */
export async function diagramPicture(lang: string, code: string, css: string): Promise<{ src: string; width: number } | null> {
  const svg = new DOMParser().parseFromString(await renderDiagram(lang, code, false), 'text/html').querySelector('svg')
  if (!svg) return null
  const [, , w, h] = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const [width, height] = [w || parseFloat(svg.getAttribute('width') ?? ''), h || parseFloat(svg.getAttribute('height') ?? '')]
  if (!(width > 0 && height > 0)) return null
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  svg.style.maxWidth = ''
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = css
  svg.prepend(style)
  const picture = new Image()
  // As an address of its own kind, not a blob: what a page has drawn from that may not be read again when there is HTML in it.
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
  await picture.decode()
  const canvas = document.createElement('canvas')
  // Sharp on paper, but within what a canvas can hold.
  const scale = Math.min(3, 8000 / width, 8000 / height)
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const paint = canvas.getContext('2d')!
  paint.fillStyle = '#fff'
  paint.fillRect(0, 0, canvas.width, canvas.height)
  paint.drawImage(picture, 0, 0, canvas.width, canvas.height)
  return { src: canvas.toDataURL('image/png'), width: Math.round(width) }
}

const purify = DOMPurify()
purify.addHook('afterSanitizeAttributes', (el) => {
  if (el.tagName === 'IFRAME') {
    el.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation')
    if (!/^https:/i.test(el.getAttribute('src') ?? '')) el.removeAttribute('src')
  }
})

// Pictures of this computer: `src` was set by us, or is a path the author wrote.
purify.addHook('uponSanitizeAttribute', (el, data) => {
  if (/^(?:src|srcset|poster)$/.test(data.attrName) && /^(?:IMG|VIDEO|AUDIO|SOURCE)$/.test(el.tagName) && /^(?:cinnabar:\/\/file\/|file:|[a-z]:[\\/])/i.test(data.attrValue)) data.forceKeepAttr = true
})

/** `whole` keeps every id: in a finished document they are link targets, and no script of ours reads them. */
export function sanitizeHtml(html: string, whole = false): string {
  return purify.sanitize(html, { SANITIZE_DOM: !whole, ADD_TAGS: ['iframe'], ADD_ATTR: ['allowfullscreen', 'frameborder', 'scrolling', 'target', 'align'], FORBID_TAGS: ['style', 'form'], ALLOW_UNKNOWN_PROTOCOLS: false })
}

/** Allows only presentational declarations in a user-written `style` attribute. */
export function safeStyle(css: string): string {
  const probe = document.createElement('span')
  probe.style.cssText = css
  for (const p of ['position', 'inset', 'top', 'left', 'right', 'bottom', 'z-index', 'pointer-events', 'background-image']) probe.style.removeProperty(p)
  return probe.style.cssText
}

/** Sanitized HTML with local media rewritten to loadable URLs. */
export function renderHtmlBlock(html: string, ctx: PathContext): DocumentFragment {
  const t = document.createElement('template')
  // Addresses first: cleaning would take the `C:` of a Windows path for a protocol.
  t.innerHTML = html
  for (const el of t.content.querySelectorAll('img,video,audio,source')) for (const name of ['src', 'poster', 'srcset']) {
    const value = el.getAttribute(name)
    if (value !== null) el.setAttribute(name, name === 'srcset' ? mapSrcset(value, (s) => resolveSrc(s, ctx)) : resolveSrc(value, ctx))
  }
  const clean = document.createElement('template')
  clean.innerHTML = sanitizeHtml(t.innerHTML)
  return clean.content
}

export const mathPlaceholder = () => tr('<空公式块>', '<Empty Math Block>')
