/** Document -> HTML, for export, printing and the clipboard. Uses the same inline parser as the editor. */
import type { Node as PMNode } from 'prosemirror-model'
import { escapeHtml } from './entities'
import { highlightToHtml, langOf } from './highlight'
import { inlineText, parseAttrs, parseInline, type InlineNode, type InlineOptions } from './inline'
import { hasInline, n } from './schema'
import { DIAGRAMS, renderDiagram, renderMath, safeStyle, sanitizeHtml } from './render'
import { tr } from '../../shared/i18n'

export interface HtmlOptions {
  inline: InlineOptions
  diagrams: boolean
  dark: boolean
  /** Maps image URLs; identity for HTML files, a loadable URL for PDF and image output. */
  src: (src: string) => string
  /** False when copying a fragment: no heading ids, no footnote section. */
  standalone: boolean
}

export const STYLE_TAGS = new Set(['u', 'b', 'i', 'em', 'strong', 's', 'del', 'ins', 'sub', 'sup', 'mark', 'small', 'big', 'span', 'font', 'kbd', 'q', 'cite', 'abbr', 'code', 'samp', 'var', 'center', 'a', 'label', 'bdo', 'ruby', 'rt', 'rp'])

/** Attributes for an inline element written as raw HTML, reduced to safe presentational ones. */
export function styleAttrs(tag: string, raw: string | undefined): Record<string, string> {
  const a = parseAttrs(raw)
  const out: Record<string, string> = {}
  if (a.style) out.style = safeStyle(a.style)
  if (tag === 'font') {
    const parts = [a.color && `color:${a.color}`, a.face && `font-family:${a.face}`, a.size && `font-size:${['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'][Math.max(0, Math.min(6, Number(a.size) - 1))] ?? 'medium'}`]
    out.style = safeStyle(parts.filter(Boolean).join(';'))
  }
  for (const k of ['title', 'class', 'id', 'dir', 'lang']) if (a[k]) out[k] = a[k]
  if (tag === 'a' && a.href && safeHref(a.href) === a.href) out.href = a.href
  return out
}

const attrText = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('')
/** Browsers ignore control characters and spaces in a scheme, so they are left out of the check. */
const safeHref = (href: string) => (/^(?:javascript|vbscript|data):/i.test(href.replace(/[\x00-\x20]/g, '')) ? '#' : href)

export const slug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-')

export function renderInline(text: string, o: HtmlOptions, ctx: { footnotes: string[] }): string {
  const plain = (from: number, to: number) => escapeHtml(text.slice(from, to))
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
  // A link cannot contain another one: browsers would split them.
  let insideLink = false
  const inner = (x: InlineNode) => run(x.children, x.openEnd, x.closeStart)
  const one = (x: InlineNode): string => {
    switch (x.type) {
      case 'strong': case 'em': case 'del': case 'mark': case 'sub': case 'sup':
        return `<${x.type}>${inner(x)}</${x.type}>`
      case 'code': return `<code>${plain(x.openEnd, x.closeStart).replace(/\n/g, ' ')}</code>`
      case 'math': return renderMath(text.slice(x.openEnd, x.closeStart), !!x.display)
      case 'link': {
        insideLink = true
        const label = inner(x)
        insideLink = false
        return `<a href="${escapeHtml(safeHref(x.href!))}"${x.title ? ` title="${escapeHtml(x.title)}"` : ''}>${label}</a>`
      }
      case 'image':
        return `<img src="${escapeHtml(o.src(x.href!))}" alt="${escapeHtml(inlineText(text, x.children, x.openEnd, x.closeStart))}"${x.title ? ` title="${escapeHtml(x.title)}"` : ''} />`
      case 'autolink': case 'url':
        if (insideLink) return plain(x.openEnd, x.closeStart)
        return `<a href="${escapeHtml(safeHref(x.href!))}">${plain(x.openEnd, x.closeStart)}</a>`
      case 'footnote': {
        const id = x.value!
        let i = ctx.footnotes.indexOf(id)
        if (i < 0) i = ctx.footnotes.push(id) - 1
        return `<sup class="md-footnote"><a href="#fn-${i + 1}" id="fnref-${i + 1}">${i + 1}</a></sup>`
      }
      case 'emoji': case 'entity': return escapeHtml(x.value!)
      case 'escape': return plain(x.openEnd, x.closeStart)
      case 'comment': return ''
      case 'break': return ''
      case 'html':
        if (!STYLE_TAGS.has(x.value!)) return sanitizeHtml(text.slice(x.from, x.to))
        return `<${x.value}${attrText(styleAttrs(x.value!, x.attrs))}>${inner(x)}</${x.value}>`
      case 'htmltag': {
        if (x.closing) return ''
        const html = sanitizeHtml(text.slice(x.from, x.to))
        return x.value === 'img' ? html.replace(/ src="([^"]*)"/, (_m, s) => ` src="${escapeHtml(o.src(s.replace(/&amp;/g, '&')))}"`) : html
      }
    }
  }
  return run(parseInline(text, o.inline), 0, text.length).replace(/\n/g, '<br>\n')
}

export interface Heading { level: number; text: string; id: string; pos: number }

export function collectHeadings(doc: PMNode, opts: InlineOptions): Heading[] {
  const out: Heading[] = []
  const seen = new Map<string, number>()
  doc.descendants((node, pos) => {
    if (node.type === n.heading) {
      const raw = node.textContent
      const text = inlineText(raw, parseInline(raw, opts))
      const base = slug(text)
      const count = seen.get(base) ?? 0
      seen.set(base, count + 1)
      out.push({ level: node.attrs.level, text, id: count ? `${base}-${count}` : base, pos })
    }
    return !node.isTextblock
  })
  return out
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
      jobs.push(o.diagrams && DIAGRAMS.has(lang)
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

export function renderDoc(doc: PMNode, o: HtmlOptions, ready: ReadonlyMap<PMNode, string> = new Map()): string {
  const ctx = { footnotes: [] as string[] }
  const headings = collectHeadings(doc, o.inline)
  const ids = headings.map((h) => h.id)
  const notes = new Map<string, PMNode>()
  doc.descendants((node) => { if (node.type === n.footnote_def) notes.set(node.attrs.label, node); return !node.isTextblock })
  const inline = (node: PMNode) => renderInline(node.textContent, o, ctx)

  const children = (node: PMNode, tight = false): string => {
    let out = ''
    for (const c of node.children) out += tight && c.type === n.paragraph ? inline(c) : block(c)
    return out
  }
  const block = (node: PMNode): string => {
    const text = node.textContent
    switch (node.type) {
      case n.paragraph: return text ? `<p>${inline(node)}</p>\n` : o.standalone ? '<p>&nbsp;</p>\n' : ''
      case n.heading: {
        const id = o.standalone ? ` id="${escapeHtml(ids.shift() ?? '')}"` : ''
        return `<h${node.attrs.level}${id}>${inline(node)}</h${node.attrs.level}>\n`
      }
      case n.blockquote: {
        const a = node.attrs.alert
        return a
          ? `<blockquote class="md-alert md-alert-${a}"><p class="md-alert-text md-alert-text-${a}">${escapeHtml(alertTitle(a))}</p>${children(node)}</blockquote>\n`
          : `<blockquote>${children(node)}</blockquote>\n`
      }
      case n.bullet_list: return `<ul>\n${children(node)}</ul>\n`
      case n.ordered_list: return `<ol${node.attrs.start === 1 ? '' : ` start="${node.attrs.start}"`}>\n${children(node)}</ol>\n`
      case n.list_item: {
        // Tightness lives on the list, but the item only sees itself; loose items keep their <p>.
        const body = children(node, node.childCount === 1 || node.child(0).type === n.paragraph && node.children.slice(1).every((c) => c.type !== n.paragraph))
        if (node.attrs.checked === null) return `<li>${body}</li>\n`
        return `<li class="task-list-item"><input type="checkbox" disabled${node.attrs.checked ? ' checked' : ''} /> ${body}</li>\n`
      }
      case n.fence: return ready.get(node) ?? fenceHtml(langOf(node.attrs.lang), escapeHtml(text))
      case n.math_block: return `<div class="md-math-block">${renderMath(text, true)}</div>\n`
      case n.html_block:
        return sanitizeHtml(text).replace(/(<(?:img|video|audio|source)\b[^>]*? src=")([^"]*)"/g, (_m, a, s) => `${a}${escapeHtml(o.src(s.replace(/&amp;/g, '&')))}"`) + '\n'
      case n.table: {
        const rows = node.children.map((row, r) => `<tr>${row.children.map((c) => {
          const tag = r === 0 ? 'th' : 'td'
          return `<${tag}${c.attrs.align ? ` style="text-align:${c.attrs.align}"` : ''}>${inline(c.child(0))}</${tag}>`
        }).join('')}</tr>\n`)
        return `<figure class="md-table-fig"><table>\n<thead>\n${rows[0]}</thead>\n<tbody>\n${rows.slice(1).join('')}</tbody>\n</table></figure>\n`
      }
      case n.hr: return '<hr />\n'
      case n.toc: return headings.length ? `<div class="md-toc">${tocHtml(headings)}</div>\n` : ''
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
      list += `<li id="fn-${i + 1}">${def ? children(def, true) : ''} <a href="#fnref-${i + 1}" class="reversefootnote">↩</a></li>\n`
    }
    html += `<hr />\n<section class="footnotes"><ol>\n${list}</ol></section>\n`
  }
  return html
}
