/** Builds standalone HTML for export, printing and conversion. */
import katexCss from 'katex/dist/katex.min.css?raw'
import type { ExportFormat, Settings } from '../../shared/types'
import type { Editor } from '../editor/editor'
import { escapeHtml } from '../editor/entities'
import { isPicture } from '../editor/image-refs'
import { docToHtml } from '../editor/html'
import { drawnBy } from '../editor/diagrams'
import { groundOf, knownGround } from '../editor/paper'
import { diagramPicture } from '../editor/render'
import { localFile } from '../editor/paths'
import { n, schema } from '../editor/schema'
import type { Node as PMNode } from 'prosemirror-model'
import contentCss from '../styles/content.css?raw'
import exportCss from '../styles/export.css?raw'
import { drawSeal } from './seal'
import { tr } from '../../shared/i18n'

const fontUrls = import.meta.glob('/../../node_modules/katex/dist/fonts/*.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>

let embedded: Promise<string> | null = null
/** KaTeX CSS with its fonts inlined, so an exported file works anywhere. */
function mathCss(): Promise<string> {
  return embedded ??= (async () => {
    const data = new Map<string, string>()
    await Promise.all(Object.entries(fontUrls).map(async ([path, url]) => {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      data.set(path.replace(/^.*\//, ''), btoa(bin))
    }))
    return katexCss.replace(/src:url\(fonts\/([^)]+\.woff2)\)[^;}]*/g, (_m, f) => `src:url(data:font/woff2;base64,${data.get(f)}) format("woff2")`)
  })()
}

const dataUrl = async (url: string): Promise<string | null> => {
  const r = await fetch(url).catch(() => null)
  if (!r?.ok) return null
  const blob = await r.blob()
  // A whole Chinese font would make every exported page tens of megabytes.
  if (blob.size > 4_000_000) return null
  return new Promise((done) => { const f = new FileReader(); f.onload = () => done(String(f.result)); f.readAsDataURL(blob) })
}

/** A theme's CSS with what it refers to: imported sheets put in place, pictures and fonts as full addresses or as data. */
async function themeStyles(id: string, embed: boolean): Promise<{ imports: string; css: string }> {
  const remote: string[] = []
  const load = async (css: string, base: string, depth: number): Promise<string> => {
    css = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const parts: Promise<string>[] = []
    const put = (p: Promise<string>) => `\0${parts.push(p) - 1}\0`
    css = css.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/gi, (_m, href, media) => {
      if (/^(?:https?:)?\/\//i.test(href)) { remote.push(`@import url("${href}") ${media};`); return '' }
      if (depth > 4) return ''
      const url = new URL(href, base).href
      return put(fetch(url).then((r) => (r.ok ? r.text() : ''), () => '').then((text) => load(text, url, depth + 1)).then((text) => (media.trim() ? `@media ${media} {${text}}` : text)))
    })
    css = css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (m, a, b, c) => {
      const href = a ?? b ?? c
      if (!href || /^(?:data:|#|https?:|\/\/)/i.test(href)) return m
      const url = new URL(href, base).href
      return embed ? put(dataUrl(url).then((data) => `url("${data ?? 'about:blank'}")`)) : `url("${url}")`
    })
    const done = await Promise.all(parts)
    return css.replace(/\0(\d+)\0/g, (_m, i) => done[Number(i)])
  }
  const css = await load(await window.cinnabar.themeCss(id), `cinnabar://theme/${encodeURIComponent(id)}.css`, 0)
  return { imports: remote.join('\n'), css }
}

const sealName = (name: string) => tr(`印章：${name}`, `Seal: ${name}`)

/** Width of the text that Pandoc reckons with for Word (420 pt), in pixels. */
const WORD_TEXT = 560
/** What of a page Word has for one picture (640 pt). It cuts off the rest of a taller one, and Pandoc only looks at the width. */
const WORD_PAGE = 853

/** HTML for Pandoc. It reads only the attributes for the size of a picture, so what a style says goes there. */
const VECTOR = /\.svg(?:[?#]|$)|^data:image\/svg/i
/** Which of these pictures have no size of their own, as drawings in SVG with nothing but a `viewBox`: they are as wide as there is room. */
async function withoutSize(urls: string[]): Promise<Set<string>> {
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:0;top:0;width:600px;visibility:hidden;pointer-events:none'
  const made = [...new Set(urls)].filter((u) => VECTOR.test(u)).map((url) => {
    const [frame, img] = [document.createElement('span'), new Image()]
    frame.style.cssText = 'display:inline-block;max-width:100%'
    img.style.maxWidth = '100%'
    img.src = url
    frame.append(img)
    return { url, frame, ready: img.decode().then(() => true, () => false) }
  })
  if (!made.length) return new Set()
  box.append(...made.map((x) => x.frame))
  document.body.append(box)
  try {
    const there = await Promise.all(made.map((x) => Promise.race([x.ready, new Promise<boolean>((r) => setTimeout(() => r(false), 5000))])))
    return new Set(made.filter((x, i) => there[i] && !x.frame.offsetWidth).map((x) => x.url))
  } finally { box.remove() }
}

export async function buildForPandoc(editor: Editor, settings: Settings, format: ExportFormat): Promise<{ html: string; toc: boolean }> {
  const { doc } = editor.view.state
  // LaTeX counts them itself.
  const pictures = { captions: settings.pictureCaptions, numbers: format !== 'latex' }
  const options = editor.htmlOptions(true, (src) => (/^[\\/](?![\\/])/.test(src) && localFile(src, editor.paths())) || src, false)
  const page = new DOMParser().parseFromString(await docToHtml(doc, { ...options, diagrams: new Set(), convert: true, latex: format === 'latex', pictures }), 'text/html')
  // Pandoc puts the title of the front matter above the text there, and most texts begin with the same as a heading.
  const [title, first] = [editor.frontMatter('title')?.trim(), page.body.firstElementChild]
  if (title && first?.localName === 'h1' && first.textContent.trim() === title && ['docx', 'odt', 'rtf', 'latex'].includes(format)) first.remove()
  // As pictures into files that hold pictures; in a text the source says more.
  const drawn = drawnBy(settings)
  if (drawn.size && ['docx', 'odt', 'rtf', 'epub'].includes(format)) {
    await Promise.all([...page.querySelectorAll('pre')].filter((pre) => drawn.has(pre.className)).map(async (pre) => {
      const made = await diagramPicture(pre.className, pre.textContent, contentCss).catch(() => null)
      if (!made) return
      const [box, p, img] = [page.createElement('div'), page.createElement('p'), page.createElement('img')]
      // By the name of a style in Word, where pictures of their own are centred.
      box.setAttribute('custom-style', 'Figure')
      img.src = made.src
      img.setAttribute('width', String(Math.min(WORD_TEXT, made.width)))
      // With a caption it is a figure as pictures are. Pandoc makes a table of one that holds anything but a picture.
      const figure = pre.closest('figure')
      if (figure) { figure.replaceChildren(img, figure.querySelector('figcaption')!); return }
      p.append(img)
      box.append(p)
      pre.replaceWith(box)
    }))
  }
  // Only into files that hold pictures. Pandoc knows no paragraphs that stand on the right.
  const seal = ['docx', 'odt', 'rtf', 'epub'].includes(format) ? drawSeal(settings.sealText, WORD_TEXT) : null
  if (seal) {
    const [p, img] = [page.createElement('p'), page.createElement('img')]
    img.src = seal.canvas.toDataURL('image/png')
    img.alt = sealName(seal.name)
    img.setAttribute('width', String(seal.width))
    p.append(img)
    page.body.append(p)
  }
  if (['docx', 'odt', 'rtf'].includes(format)) {
    const free = [...page.querySelectorAll<HTMLImageElement>('img:not([width], [height])')].filter((img) => !img.style.width && !img.style.height)
    const url = (img: HTMLImageElement) => editor.src(img.getAttribute('src') ?? '')
    const whole = await withoutSize(free.map(url))
    for (const img of free) if (whole.has(url(img))) img.setAttribute('width', String(WORD_TEXT))
  }
  await Promise.all([...page.querySelectorAll<HTMLImageElement>(format === 'docx' ? 'img' : 'img:is([style], [width], [height])')].map(async (img) => {
    const load = async () => {
      const real = new Image()
      real.src = editor.src(img.getAttribute('src') ?? '')
      await Promise.race([real.decode().catch(() => {}), new Promise((r) => setTimeout(r, 5000))])
      return real
    }
    const say = (k: 'width' | 'height') => (img.style[k] && img.style[k] !== 'auto' ? img.style[k] : img.getAttribute(k) ?? '').trim()
    const size = { width: say('width'), height: say('height') }
    const zoom = /^([\d.]+)(%?)$/.exec(img.style.getPropertyValue('zoom'))
    img.removeAttribute('style')
    if (zoom) {
      const by = Number(zoom[1]) / (zoom[2] ? 100 : 1)
      if (!size.width && !size.height) {
        const real = await load()
        if (real.naturalWidth) size.width = String(Math.max(1, Math.round(real.naturalWidth * by)))
      } else for (const k of ['width', 'height'] as const) size[k] = size[k].replace(/^([\d.]+)(?=px$|$)/, (n) => String(Math.max(1, Math.round(Number(n) * by))))
    }
    // For Word Pandoc only makes pictures smaller by a percentage, never larger.
    if (format === 'docx') size.width = size.width.replace(/^([\d.]+)%.*$/, (_m, n) => String(Math.round(WORD_TEXT * Math.min(100, Number(n)) / 100)))
    if (format === 'docx' && !/^[\d.]+(?!px)[a-z%]/i.test(size.width) && !/^[\d.]+(?!px)[a-z%]/i.test(size.height)) {
      const { naturalWidth, naturalHeight } = await load()
      const [w, h] = [parseFloat(size.width), parseFloat(size.height)]
      const shape = w && h ? h / w : naturalHeight / naturalWidth
      // Pandoc takes a picture that says nothing about it for one of 72 dots per inch.
      const width = Math.min(WORD_TEXT, w || (h ? h / shape : naturalWidth * 96 / 72))
      if (width * shape > WORD_PAGE) { size.width = String(Math.max(1, Math.floor(WORD_PAGE / shape))); size.height = '' }
    }
    // Pandoc divides by the width that a drawing says of itself, which can be “100%”, and Word does not open what comes of it.
    if (['docx', 'odt', 'rtf'].includes(format) && VECTOR.test(img.getAttribute('src') ?? '') && /^[\d.]+(?:px)?$/.test(size.width) && !size.height) {
      const { naturalWidth, naturalHeight } = await load()
      if (naturalWidth) size.height = String(Math.max(1, Math.round(parseFloat(size.width) * naturalHeight / naturalWidth)))
    }
    for (const k of ['width', 'height'] as const) if (/^[\d.]+(?:%|[a-z]*)$/i.test(size[k])) img.setAttribute(k, size[k]); else img.removeAttribute(k)
  }))
  return { html: page.body.innerHTML, toc: doc.children.some((c) => c.type === n.toc) }
}

/** One block by itself on white, to be taken elsewhere as a picture. Nothing of the place where it stood is around it. */
export async function buildFigure(editor: Editor, settings: Settings, node: PMNode, themeId: string, width: number): Promise<string> {
  const options = editor.htmlOptions(true, (s) => editor.src(s), false)
  const page = new DOMParser().parseFromString(await docToHtml(schema.node('doc', null, [node]), { ...options, columns: true, equations: { all: false, list: [], labels: new Map(), key: '' } }), 'text/html')
  // As large as they are drawn, and not as the text leaves them room.
  for (const svg of page.querySelectorAll<SVGSVGElement>('.md-diagram svg')) {
    const [, , w, h] = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
    if (w && h) svg.style.cssText += `; width: ${w}px !important; height: ${h}px !important`
  }
  const body = page.body.innerHTML
  const theme = await themeStyles(themeId, false)
  const css = [theme.imports, contentCss, exportCss, theme.css, body.includes('class="katex') ? await mathCss() : ''].join('\n').replace(/<\/style/gi, '')
  return `<!DOCTYPE html>
<html lang="${tr('zh-CN', 'en')}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'">
<style>${css}
:root { font-size: ${settings.fontSize}px }
:root, body, #write, #write > * { --bg-color: #fff !important; --paper: #fff !important }
html, body, #write { background: #fff !important }
#write { box-sizing: border-box !important; width: ${width}px !important; max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 32px !important; border: 0 !important; box-shadow: none !important }
#write > * { margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important; max-width: none !important; overflow: visible !important }
/* At whole points, or its lines would be blurred. */
#write .md-diagram { text-align: left !important }
#write .md-diagram svg { display: block !important; margin: 0 !important; max-width: none !important; max-height: none !important }
#write .katex-display > .katex { white-space: nowrap }
/* The number of a formula belongs to the page. */
#write .katex .tag { display: none }</style>
</head>
<body class="typora-export"><div class="typora-export-content"><div id="write">
${body}</div></div></body>
</html>
`
}

/** The user's own width of the text as CSS. In a small window a small share would leave too little, so there is a floor. */
export const widthOf = (percent: number): string => (percent ? `max(${percent}%, min(100%, 480px))` : '')

export async function buildHtml(editor: Editor, settings: Settings, title: string, format: ExportFormat, themeId: string, dark: boolean): Promise<string> {
  const plain = format === 'html-plain'
  // Files on disk keep the author's image paths; in-app rendering needs loadable URLs.
  const local = format !== 'html' && !plain
  const options = editor.htmlOptions(true, local ? (s) => editor.src(s) : (s) => (/^[\\/](?![\\/])/.test(s) && localFile(s, editor.paths())) || s, dark)
  // The white of a page of paper is that of the picture.
  const onPaper = settings.picturesOnPaper && !plain && !(format === 'pdf' && !dark)
  const url = (src: string) => editor.src(src)
  if (onPaper) await Promise.race([Promise.all(editor.imageRefs().map((r) => (isPicture(r) ? groundOf(url(r.src)) : null))), new Promise((r) => setTimeout(r, 10_000))])
  const whole = plain ? null : await withoutSize(editor.imageRefs().map((r) => url(r.src)))
  const pictures = plain ? undefined : { captions: settings.pictureCaptions, numbers: true, whole: (src: string) => !!whole?.has(url(src)), ground: (src: string) => (onPaper ? knownGround(url(src)) ?? null : null) }
  const body = await docToHtml(editor.view.state.doc, { ...options, columns: !plain, pictures })
  const heading = editor.frontMatter('title') ?? title
  const head = `<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(heading)}</title>`
  if (plain) return `<!DOCTYPE html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${body}</body>\n</html>\n`
  const seal = drawSeal(settings.sealText)
  const colophon = seal ? `<div class="md-colophon"><img src="${seal.canvas.toDataURL('image/png')}" width="${seal.width}" height="${seal.height}" alt="${escapeHtml(sealName(seal.name))}"></div>\n` : ''
  const theme = await themeStyles(themeId, !local)
  const css = [theme.imports, contentCss, exportCss, theme.css, body.includes('class="katex') ? await mathCss() : ''].join('\n').replace(/<\/style/gi, '')
  // As in the editor (editor.css). Paper and pictures have a width of their own.
  const width = format === 'html' && settings.textWidth ? `\n@media screen{#write{box-sizing:border-box;max-width:${widthOf(settings.textWidth)} !important;padding-inline:28px !important}}` : ''
  const csp = local ? '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'">\n' : ''
  return `<!DOCTYPE html>
<html lang="${tr('zh-CN', 'en')}"${dark ? ' class="dark-paper"' : ''}>
<head>
${head}
${csp}<style>${css}
:root{font-size:${settings.fontSize}px}${width}</style>
</head>
<body class="typora-export${local ? ' typora-export-' + format : ''}">
<div class="typora-export-content">
<div id="write">
${body}${colophon}</div>
</div>
</body>
</html>
`
}
