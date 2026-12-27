/** Document -> HTML, for export, printing and the clipboard. Uses the same inline parser as the editor. */
import type { Node as PMNode } from 'prosemirror-model'
import { columnStyles } from './columns'
import { decodeEntities, escapeHtml } from './entities'
import { highlightToHtml, langOf } from './highlight'
import { collectHeadings, type Heading } from './headings'
import { inlineText, parseAttrs, parseInline, STYLE_TAGS, type InlineNode, type InlineOptions } from './inline'
import { printOn, saysHow, type Ground } from './paper'
import { captionOf, captionText, placeImage } from './picture'
import { chaptersOf } from './chapters'
import { collectEquations, equationId, finder, NO_EQUATIONS, planOf, texOf, withNumbers, withRefs, type Equation, type Equations } from './equations'
import { plainText } from './plain-text'
import { hasInline, n } from './schema'
import { mapSources } from '../../shared/sources'
import { renderDiagram, renderMath, safeStyle, sanitizeHtml } from './render'
import { tr } from '../../shared/i18n'
import { collectFigureLinks, figureAt, leadTo, nameFigures, type Named } from './figure-links'
import { DIAGRAMS } from './diagrams'
import { figuresOf, lineBelow, titleAbove, withoutNumber } from './figures'
import { collectNumbered } from './mentions'
import { collectThings } from './things'

export interface HtmlOptions {
  inline: InlineOptions
  /** Languages of code blocks that are drawn. */
  diagrams: ReadonlySet<string>
  dark: boolean
  /** Maps image URLs; identity for HTML files, a loadable URL for PDF and image output. */
  src: (src: string) => string
  /** False when copying a fragment: no heading ids, no footnote section. */
  standalone: boolean
  /** For Pandoc: formulas stay TeX, and notes are marked for the filter in `main/pandoc.ts`. */
  convert?: boolean
  /** For pages with this app's styles: tables carry the widths of their columns. */
  columns?: boolean
  /** The numbers of the formulas in the document. Without them they are those of what is rendered. */
  equations?: Equations
  /** The target is LaTeX, which counts formulas itself. */
  latex?: boolean
  /** Pictures get captions, with `numbers` or as the program that reads them numbers them, and `ground` says which ones are printed on the paper. */
  pictures?: { captions: boolean; numbers: boolean; ground?(src: string): Ground | null; /** Has no size of its own and is as wide as the text. */ whole?(src: string): boolean }
}

/** Word knows neither numbers of formulas nor lines that shall have none. Pandoc drops the first, and leaves a formula with the others as it is. */
const spelledOut = (tex: string): string => tex.replace(/\\(?:notag|nonumber)(?![a-zA-Z])/g, '').replace(/\\tag(\*?)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_m, bare, x) => ` \\qquad \\text{${bare ? x : `(${x})`}}`)
/** A formula, rendered or as Pandoc reads it. */
const mathHtml = (tex: string, display: boolean, o: HtmlOptions): string =>
  o.convert ? `<script type="math/tex${display ? '; mode=display' : ''}">${(o.latex ? tex : spelledOut(tex)).replace(/<\/(?=script)/gi, '< /')}</script>` : renderMath(tex, display)

/** Attributes for an inline element written as raw HTML, reduced to safe presentational ones. */
export function styleAttrs(tag: string, raw: string | undefined): Record<string, string> {
  const a = parseAttrs(raw)
  const out: Record<string, string> = {}
  if (a.style) out.style = safeStyle(a.style)
  if (tag === 'font') {
    const parts = [a.color && `color:${a.color}`, a.face && `font-family:${a.face}`, a.size && `font-size:${['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'][Math.max(0, Math.min(6, Number(a.size) - 1))] ?? 'medium'}`]
    out.style = safeStyle([...parts, a.style].filter(Boolean).join(';'))
  }
  for (const k of ['title', 'class', 'id', 'dir', 'lang']) if (a[k]) out[k] = a[k]
  if (tag === 'a' && a.name) out.name = a.name
  if (tag === 'a' && a.href && safeHref(a.href) === a.href) out.href = a.href
  return out
}

const attrText = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('')
/** Browsers ignore control characters and spaces in a scheme, so they are left out of the check. */
const safeHref = (href: string) => (/^(?:javascript|vbscript|data):/i.test(href.replace(/[\x00-\x20]/g, '')) ? '#' : href)

interface InlineContext {
  footnotes: string[]
  /** Where links within the document may lead. */
  headings?: Heading[]
  named?: Named[]
  /** What a note says, for the mouse that rests on its number. */
  said?(label: string): string
  /** For the picture that is all of the paragraph. */
  caption?: string | null
  /** Sets HTML made here aside while the author's HTML around it is cleaned. */
  keep(html: string): string
}

export function renderInline(text: string, o: HtmlOptions, ctx: InlineContext = { footnotes: [], keep: (x) => x }): string {
  const plain = (from: number, to: number) => escapeHtml(text.slice(from, to)).replace(/\n/g, '<br>\n')
  const flat = (s: string) => escapeHtml(s.replace(/\n/g, ' '))
  const run = (nodes: InlineNode[], from: number, to: number): string => {
    let out = ''
    let pos = from
    for (const x of nodes) {
      out += plain(pos, x.from)
      out += one(x)
      pos = x.to
    }
    return out + plain(pos, to)
  }
  const picture = (html: string, src: string, style?: string): string => {
    const caption = ctx.caption && escapeHtml(ctx.caption)
    if (o.convert) return caption ? `<figure>${html}<figcaption>${caption}</figcaption></figure>` : html
    const ground = saysHow(style) ? null : o.pictures?.ground?.(src) ?? null
    const whole = !!o.pictures?.whole?.(src)
    return caption || ground || whole ? framed(html, ground, caption, whole) : html
  }
  const { labels } = o.equations ?? NO_EQUATIONS
  // A link cannot contain another one: browsers would split them.
  let insideLink = false
  const inner = (x: InlineNode) => run(x.children, x.openEnd, x.closeStart)
  const one = (x: InlineNode): string => {
    switch (x.type) {
      case 'strong': case 'em': case 'del': case 'mark': case 'sub': case 'sup':
        return `<${x.type}>${inner(x)}</${x.type}>`
      case 'code': return `<code>${flat(text.slice(x.openEnd, x.closeStart))}</code>`
      case 'math': {
        const tex = text.slice(x.openEnd, x.closeStart)
        return ctx.keep(mathHtml(o.latex ? tex : withRefs(tex, labels), !!x.display, o))
      }
      case 'ref': {
        const to = labels.get(x.value!)
        if (!to) return plain(x.from, x.to)
        if (o.latex) return `<span class="md-tex">${escapeHtml(`\\${x.display ? 'eq' : ''}ref{${x.value}}`)}</span>`
        const shown = escapeHtml(x.display ? to.shown : to.bare)
        return insideLink || !o.standalone ? shown : `<a href="#${o.convert ? equationId(x.value!) : encodeURIComponent(equationId(x.value!))}" class="md-ref">${shown}</a>`
      }
      case 'link': {
        insideLink = true
        const label = inner(x)
        insideLink = false
        // Written for another program, or by the words of the heading: a browser needs its exact name.
        const to = x.href!.startsWith('#') && ctx.headings ? leadTo(x.href!.slice(1), ctx.headings, ctx.named ?? []) : null
        return `<a href="${to ? '#' + ('heading' in to ? to.heading.id : to.figure.name) : escapeHtml(safeHref(x.href!))}"${x.title ? ` title="${flat(x.title)}"` : ''}>${label}</a>`
      }
      case 'image':
        return picture(`<img src="${escapeHtml(o.src(x.href!))}" alt="${flat(inlineText(text, x.children, x.openEnd, x.closeStart))}"${x.title ? ` title="${flat(x.title)}"` : ''} />`, x.href!)
      case 'autolink': case 'url':
        if (insideLink) return plain(x.openEnd, x.closeStart)
        return `<a href="${escapeHtml(safeHref(x.href!))}">${plain(x.openEnd, x.closeStart)}</a>`
      case 'footnote': {
        const id = x.value!
        const known = ctx.footnotes.indexOf(id)
        const i = known < 0 ? ctx.footnotes.push(id) - 1 : known
        if (o.convert) return `<span id="md-note-${i + 1}">.</span>`
        // The way back from the note leads to the first place.
        return `<sup class="md-footnote"><a href="#fn-${i + 1}"${known < 0 ? ` id="fnref-${i + 1}"` : ''}${ctx.said ? attrText({ title: ctx.said(id) }) : ''}>${i + 1}</a></sup>`
      }
      case 'emoji': case 'entity': return escapeHtml(x.value!)
      case 'escape': return plain(x.openEnd, x.closeStart)
      case 'comment': return ''
      case 'break': return ''
      case 'html':
        if (!STYLE_TAGS.has(x.value!)) return sanitizeHtml(withSources(text.slice(x.from, x.to), o))
        return `<${x.value}${attrText(styleAttrs(x.value!, x.attrs))}>${inner(x)}</${x.value}>`
      case 'htmltag': {
        if (x.closing) return ''
        const html = sanitizeHtml(withSources(text.slice(x.from, x.to), o))
        if (x.value !== 'img') return html
        const { src = '', style } = parseAttrs(x.attrs)
        return picture(html, src, style)
      }
    }
  }
  return run(parseInline(text, o.inline), 0, text.length)
}

/** A picture in the frame that it has in the editor as well. */
function framed(html: string, ground: Ground | null, caption?: string | null, whole = false): string {
  const box = document.createElement('template')
  box.innerHTML = html
  const img = box.content.querySelector('img')
  if (!img) return html
  const frame = document.createElement('span')
  frame.className = 'md-image'
  placeImage(frame, img, Object.fromEntries([...img.attributes].map((a) => [a.name, a.value])))
  // It would take its width from the frame, and the frame from it: there would be none. The editor does the same.
  if (whole && !frame.style.width && !['width', 'height'].some((k) => img.hasAttribute(k) || img.style.getPropertyValue(k))) frame.style.width = '100%'
  printOn(frame, ground)
  frame.append(img)
  if (caption) frame.insertAdjacentHTML('beforeend', `<span class="md-caption">${caption}</span>`)
  return frame.outerHTML
}

const PLAIN_STYLES: [string, string][] = [
  ['table', 'border-collapse:collapse'], ['th, td', 'border:1px solid #bbb;padding:4px 10px'], ['th', 'background:#f3f3f3'],
  ['pre', 'background:#f5f5f5;padding:8px 12px;font-family:Consolas,monospace;white-space:pre-wrap'], ['code', 'font-family:Consolas,monospace'], ['p code, li code, td code, th code', 'background:#f0f0f0'],
  ['blockquote', 'border-left:3px solid #ccc;margin-left:0;padding-left:12px;color:#555'], ['mark', 'background:#fff2a8']
]
/** Copied text goes to programs that have neither the theme nor KaTeX's styles, so what it takes to read it is written into the elements. */
export function forOtherPrograms(html: string): string {
  const box = document.createElement('template')
  box.innerHTML = html
  // KaTeX writes each formula twice and hides one by its styles; without them both would show.
  for (const x of box.content.querySelectorAll('.katex')) { const math = x.querySelector('math'); if (math) x.replaceWith(math) }
  for (const [selector, style] of PLAIN_STYLES) for (const el of box.content.querySelectorAll<HTMLElement>(selector)) el.setAttribute('style', [el.getAttribute('style'), style].filter(Boolean).join(';'))
  return box.innerHTML
}

/** Nests headings by level, tolerating skipped levels. */
export function tocHtml(headings: Heading[]): string {
  const min = Math.min(...headings.map((h) => h.level))
  return headings.map((h) => `<p class="md-toc-item md-toc-h${h.level}" style="margin-left:${(h.level - min) * 1.6}em"><a class="md-toc-inner" href="#${encodeURIComponent(h.id)}">${escapeHtml(h.text)}</a></p>`).join('')
}

export const alertTitle = (kind: string): string =>
  ({ note: tr('备注', 'Note'), tip: tr('提示', 'Tip'), important: tr('重要', 'Important'), warning: tr('警告', 'Warning'), caution: tr('注意', 'Caution') })[kind] ?? kind

/** Highlighted code and diagrams need async work; everything else is rendered synchronously. */
export async function docToHtml(doc: PMNode, o: HtmlOptions): Promise<string> {
  const ready = new Map<PMNode, string>()
  const jobs: Promise<void>[] = []
  doc.descendants((node) => {
    if (node.type === n.fence) {
      const lang = langOf(node.attrs.lang)
      const code = async () => { ready.set(node, fenceHtml(lang, await highlightToHtml(node.textContent, node.attrs.lang))) }
      jobs.push(o.diagrams.has(lang)
        ? renderDiagram(lang, node.textContent, o.dark).then((svg) => { ready.set(node, `<div class="md-diagram">${svg}</div>\n`) }, code)
        : code())
    }
    return !node.isTextblock
  })
  await Promise.all(jobs)
  return renderDoc(doc, o, ready)
}

const fenceHtml = (lang: string, body: string) =>
  `<pre class="md-fences"${lang ? ` lang="${escapeHtml(lang)}"` : ''}><code class="cm-s-inner${lang ? ` language-${escapeHtml(lang)}` : ''}">${body}</code></pre>\n`

export function renderDoc(doc: PMNode, options: HtmlOptions, ready: ReadonlyMap<PMNode, string> = new Map()): string {
  const equations = options.equations ?? collectEquations(doc, false)
  const o: HtmlOptions = { ...options, equations }
  const equationOf = finder(equations)
  /** LaTeX counts by itself, but not by our chapters, so it is told each number. */
  const told = !!o.latex && !!chaptersOf(doc)
  /** Names of formulas that links lead to, by their place. LaTeX has labels of its own, and gets no more than it needs. */
  const names = new Map<number, string[]>()
  const numbered = (tex: string, at: Equation | undefined): string => (told && at ? withNumbers({ ...planOf(tex), cut: [] }, at.start, equations.all, (x) => ` \\tag{${at.prefix}${x}}`) : tex)
  const formula = (tex: string): string => {
    const at = equationOf(tex)
    const own = at ? names.get(at.pos) ?? [] : []
    const ids = o.standalone && at ? [...new Set([...o.latex ? [] : at.plan.rows.flatMap((r) => r.labels).filter((l) => equations.labels.get(l)?.node === at.node).map(equationId), ...own])] : []
    if (o.convert) {
      // Word has no numbers for formulas, so they are written beside them. LaTeX counts by itself, but only in an environment for that.
      const counts = !!at?.plan.plain && texOf(equations, at, tex) !== tex
      const body = !o.latex ? withRefs(texOf(equations, at, tex, (x) => ` \\qquad \\text{(${x})}`), equations.labels) : numbered(counts && at ? `\\begin{equation}\n${tex}\n\\end{equation}` : tex, at)
      return ids.reduce((html, id) => `<div id="${id}">${html}</div>`, `<p>${mathHtml(body, true, o)}</p>`) + '\n'
    }
    const [first, ...more] = ids
    return `<div class="md-math-block"${first ? ` id="${first}"` : ''}>${more.map((id) => `<span id="${id}"></span>`).join('')}${renderMath(withRefs(texOf(equations, at, tex), equations.labels), true)}</div>\n`
  }
  // HTML blocks may open an element that a later block closes, as with <details> around ordinary paragraphs.
  // The document is then cleaned as a whole, with everything made here set aside: cleaning would damage it.
  let split = false
  const headings = collectHeadings(doc, o.inline)
  /** Ids by heading: notes are written after the text, so the headings in them do not come in document order. */
  const ids = new Map<PMNode, string[]>()
  const notes = new Map<string, PMNode>()
  let count = 0
  doc.descendants((node) => {
    if (node.type === n.footnote_def) notes.set(node.attrs.label, node)
    else if (node.type === n.heading) ids.set(node, [...(ids.get(node) ?? []), headings[count++].id])
    else if (node.type === n.html_block && !balanced(node.textContent)) split = true
    return !node.isTextblock
  })
  const kept: string[] = []
  const keep = (html: string) => (split ? `<span data-keep="${kept.push(html) - 1}"></span>` : html)
  // Figures and tables that links lead to get an id as headings do; a table on the line with its title, where one begins to read.
  const named: Named[] = []
  const places = new Map<PMNode, string[]>()
  if (o.standalone) {
    const things = collectThings(doc, o.inline, { captions: true, diagrams: DIAGRAMS, equations })
    named.push(...nameFigures(things, collectNumbered(doc, o.inline, things, equations, true), headings))
    const linked = o.latex ? new Set(collectFigureLinks(doc, o.inline).map((x) => figureAt(x.id, headings, named)?.name)) : null
    for (const { pos, kind, written, counted, name } of named) {
      if (kind === 'formula') { if (!linked || linked.has(name)) names.set(pos, [...names.get(pos) ?? [], name]); continue }
      const $at = doc.resolve(pos)
      const above = kind === 'table' && !counted && $at.nodeBefore?.type === n.paragraph && $at.nodeBefore.textContent.replace(/[\s*_]/g, '').startsWith(written.replace(/\s/g, '')) ? $at.nodeBefore : null
      const node = above ?? $at.nodeAfter!
      places.set(node, [...(places.get(node) ?? []), name])
    }
  }
  const said = (label: string) => {
    const note = notes.get(label)
    const words = note ? plainText(note, 0, note.content.size, o.inline).replace(/\s+/g, ' ').trim() : ''
    return words.length > 300 ? words.slice(0, 300) + '…' : words
  }
  const ctx: InlineContext = { footnotes: [], headings, named, keep, ...(o.standalone && !o.convert && { said }) }
  /** Of each picture that is counted. The same one may stand in several places. */
  const numbers = new Map<PMNode, string[]>()
  if (o.pictures?.numbers || o.latex) for (const x of figuresOf(doc, o.inline).list) if (!x.line) { const node = doc.nodeAt(x.pos)!; numbers.set(node, [...(numbers.get(node) ?? []), x.number!]) }
  /** LaTeX is told the number where it would count another one, and from there on. Of tables it counts those without a title as well, or not, depending on the version. */
  let [figures, telling] = [0, told]
  const tellNumber = (kind: 'figure' | 'table', number: string | undefined, html: string) => {
    if (!o.latex || !number || kind === 'figure' && !html.startsWith('<figure>')) return html
    if (kind === 'figure' && number !== String(++figures)) telling = true
    return kind === 'table' || telling ? `<div class="md-tex">\\renewcommand{\\the${kind}}{${number}}</div>${html}` : html
  }
  const inline = (node: PMNode) => {
    const caption = o.pictures?.captions && /!\[|<img/i.test(node.textContent) ? captionOf(node, parseInline(node.textContent, o.inline)) : null
    // One in the cell of a table is not counted.
    const number = numbers.get(node)?.shift()
    ctx.caption = caption && (number && !o.latex ? captionText(caption, number) : caption.text)
    return tellNumber('figure', number, renderInline(node.textContent, o, ctx))
  }

  /** LaTeX writes the number itself. */
  const captionOfLine = (line: PMNode): string => (o.latex ? withoutNumber(inline(line)) : inline(line))

  /** `tight`: paragraphs without space around them, unless there are two that would run together. */
  const children = (node: PMNode, tight = false): string => {
    const bare = tight && !node.children.some((c, i) => i && c.type === n.paragraph && node.child(i - 1).type === n.paragraph)
    let out = ''
    for (let i = 0; i < node.childCount; i++) {
      const c = node.child(i)
      const line = o.standalone ? lineBelow(c, node.maybeChild(i + 1), o.inline) : null
      const title = o.standalone && i + 1 < node.childCount ? titleAbove(node.child(i + 1), c, o.inline) : null
      if (title) {
        const table = block(node.child(++i))
        if (o.convert) out += marked(c, tellNumber('table', title.says.number, table.replace(/<table\b[^>]*>/, (tag) => `${tag}\n<caption>${captionOfLine(title.node)}</caption>`)))
        else out += marked(c, `<p class="md-tabcaption">${inline(title.node)}</p>\n`) + table.replace('class="md-table-fig"', 'class="md-table-fig md-titled"')
        continue
      }
      if (!line) { out += bare && c.type === n.paragraph ? marked(c, inline(c)) : block(c); continue }
      i++
      // Pandoc knows what a figure is.
      if (o.convert) out += marked(c, tellNumber('figure', line.says.number, `<figure>${made(c)}<figcaption>${captionOfLine(line.node)}</figcaption></figure>\n`))
      else out += block(c) + marked(line.node, `<p class="md-figcaption">${inline(line.node)}</p>\n`)
    }
    return out
  }
  const item = (node: PMNode, tight: boolean): string => {
    const body = children(node, tight)
    if (node.attrs.checked === null) return `<li>${body}</li>\n`
    const box = o.convert ? (node.attrs.checked ? '☒' : '☐') : `<input type="checkbox" disabled${node.attrs.checked ? ' checked' : ''} />`
    return `<li${o.convert ? '' : ' class="task-list-item"'}>${body.replace(/^(\s*<p>)?/, (p) => `${p}${box} `)}</li>\n`
  }
  const items = (list: PMNode): string => list.children.map((c) => item(c, list.attrs.tight)).join('')
  const block = (node: PMNode): string => marked(node, made(node))
  /** With the name by which links find it. */
  const marked = (node: PMNode, html: string): string => {
    const id = places.get(node)?.shift()
    if (id === undefined || !html) return html
    const put = (s: string) => s.replace(/^\s*<[a-z][\w-]*/i, (tag) => `${tag} id="${escapeHtml(id)}"`)
    const aside = /^<span data-keep="(\d+)"/.exec(html)
    if (aside) { kept[Number(aside[1])] = put(kept[Number(aside[1])]); return html }
    // It has a name of its own. Pandoc forgets that of a paragraph, and in a book with chapters that of a figure.
    if (node.type === n.heading) return html.replace('>', `><span id="${escapeHtml(id)}"></span>`)
    if (o.convert && !/^<table\b/.test(html)) return `<div id="${escapeHtml(id)}">${html}</div>\n`
    return /^\s*<(?:p|figure|table|div|pre)\b/.test(html) ? put(html) : `<span id="${escapeHtml(id)}">${html}</span>`
  }
  const made = (node: PMNode): string => {
    const text = node.textContent
    switch (node.type) {
      case n.paragraph: {
        if (!text) return o.standalone && !o.convert ? '<p>&nbsp;</p>\n' : ''
        const html = inline(node)
        return /^<(?:figure|div)/.test(html) ? html + '\n' : `<p>${html}</p>\n`
      }
      case n.heading: {
        const id = o.standalone ? ` id="${escapeHtml(ids.get(node)?.shift() ?? '')}"` : ''
        return `<h${node.attrs.level}${id}>${inline(node)}</h${node.attrs.level}>\n`
      }
      case n.blockquote: {
        const a = node.attrs.alert
        return a
          ? `<blockquote class="md-alert md-alert-${a}"><p class="md-alert-text md-alert-text-${a}">${escapeHtml(alertTitle(a))}</p>${children(node)}</blockquote>\n`
          : `<blockquote>${children(node)}</blockquote>\n`
      }
      case n.aligned: return `<div align="${node.attrs.align}">\n${children(node)}</div>\n`
      case n.bullet_list: return `<ul>\n${items(node)}</ul>\n`
      case n.ordered_list: return `<ol${node.attrs.start === 1 ? '' : ` start="${node.attrs.start}"`}>\n${items(node)}</ol>\n`
      case n.list_item: return item(node, true)
      case n.fence:
        if (o.convert) return `<pre class="${escapeHtml(langOf(node.attrs.lang))}"><code>${escapeHtml(text)}</code></pre>\n`
        return keep(ready.get(node) ?? fenceHtml(langOf(node.attrs.lang), escapeHtml(text)))
      case n.math_block: return keep(formula(text))
      case n.html_block: return split ? withSources(text, o) + '\n' : sanitizeHtml(withSources(text, o)) + '\n'
      case n.table: {
        const columns = o.columns ? columnStyles(node, (c) => parseInline(c.textContent, o.inline)) : null
        const rows = node.children.map((row, r) => `<tr${!r && columns ? ` style="${columns.row}"` : ''}>${row.children.map((c, i) => {
          const tag = r === 0 ? 'th' : 'td'
          const style = [c.attrs.align && `text-align:${c.attrs.align}`, !r && columns?.columns[i]].filter(Boolean).join(';')
          const tail = r ? columns?.tails[i]?.[r - 1] : undefined
          return `<${tag}${style ? ` style="${style}"` : ''}${tail === undefined ? '' : ` data-tail="${tail}"`}>${inline(c.child(0))}</${tag}>`
        }).join('')}</tr>\n`)
        const table = `<table>\n<thead>\n${rows[0]}</thead>\n<tbody>\n${rows.slice(1).join('')}</tbody>\n</table>`
        return o.convert ? table + '\n' : `<figure class="md-table-fig">${table}</figure>\n`
      }
      case n.hr: return '<hr />\n'
      case n.toc: return headings.length && !o.convert ? `<div class="md-toc">${tocHtml(headings)}</div>\n` : ''
      case n.footnote_def: return o.standalone ? '' : `<p>[${escapeHtml(node.attrs.label)}] ${children(node, true)}</p>\n`
      case n.front_matter: case n.link_def: return ''
      default: return hasInline(node) ? inline(node) : children(node)
    }
  }

  let html = children(doc)
  if (o.standalone && ctx.footnotes.length) {
    let list = ''
    // Notes can reference further notes, so the list may grow while it is rendered.
    for (let i = 0; i < ctx.footnotes.length; i++) {
      const def = notes.get(ctx.footnotes[i])
      if (o.convert) { list += `<div id="md-notedef-${i + 1}">${def ? children(def) : ''}</div>\n`; continue }
      list += `<li id="fn-${i + 1}">${def ? children(def, true) : ''} <a href="#fnref-${i + 1}" class="reversefootnote">↩</a></li>\n`
    }
    html += o.convert ? `<div class="md-notes">${list}</div>\n` : `<hr />\n<section class="footnotes"><ol>\n${list}</ol></section>\n`
  }
  return split ? sanitizeHtml(html, true).replace(/<span data-keep="(\d+)"><\/span>/g, (_m, i) => kept[Number(i)] ?? '') : html
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'option'])
/** Whether every element a piece of HTML opens is closed in it, leaving out those that need no end tag. */
function balanced(html: string): boolean {
  let depth = 0
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/gi)) {
    if (VOID.has(m[2].toLowerCase()) || m[3]) continue
    depth += m[1] ? -1 : 1
    if (depth < 0) return false
  }
  return depth === 0
}

/** The author's HTML with loadable media addresses. This comes before cleaning, which would take `C:` for a protocol. */
const withSources = (html: string, o: HtmlOptions): string => mapSources(html, (address) => escapeHtml(o.src(decodeEntities(address))))
