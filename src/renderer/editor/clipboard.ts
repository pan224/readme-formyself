/** Copy, cut and paste. Plain text is Markdown, HTML is rendered output, and a private type keeps structure. */
import { Fragment, Slice, type Node as PMNode } from 'prosemirror-model'
import { EditorState, Plugin, Selection, TextSelection } from 'prosemirror-state'
import { CellSelection, handlePaste, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import TurndownService from 'turndown'
import { gfm } from '@joplin/turndown-plugin-gfm'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { texOfMathml } from './mathml'
import { parseMarkdown } from './parse'
import { plainText } from './plain-text'
import { Serializer, type SerializeOptions } from './serialize'
import { inComment } from './remarks'
import { hasInline, n, schema, textNodes } from './schema'
import { movedAddress } from './paths'
import { mapAddresses, waveEdit, type Around } from '../../shared/addresses'
import { pickedKey } from './live-key'
import { deletePicked } from './picked'
import { changeCells, deleteSelected, selectLine } from './commands'
import type { Settings } from '../../shared/types'

const MIME = 'application/x-cinnabar-slice'

export interface ClipboardContext {
  settings(): Settings
  inline(): InlineOptions
  serialize(): SerializeOptions
  toHtml(doc: PMNode): string
  pasteImages(files: File[], pos?: number): void
  /** Where the document lies, and which it is. */
  place(): { doc: string | null; tab: string }
  /** What addresses in a text that was copied in another tab are today. */
  today(text: string): (address: string, around: Around) => string | null
  /** What stands in a version in view, but came later and is no part of it. */
  later?(): { from: number; to: number }[]
}

/** The state with only what is part of the document. */
function own(state: EditorState, later: { from: number; to: number }[]): EditorState {
  if (!later.length) return state
  const { tr } = state
  for (const { from, to } of later.toSorted((a, b) => b.from - a.from)) tr.delete(from, to)
  return EditorState.create({ doc: tr.doc, selection: tr.selection })
}

/** Stands for a `$` in the words of a page until all of it is there, for only then it is known whether two of them make a formula. */
const MONEY = '\ue37d'
function withMoney(text: string): string {
  if (!text.includes(MONEY)) return text
  return text.split(/(\n[ \t]*\n)/).map((part) => {
    if (!part.includes(MONEY)) return part
    const plain = part.replaceAll(MONEY, '$')
    const own = (i: number) => part[i] === MONEY
    let math = /^[ \t]*\$\$/m.test(plain)
    const look = (list: InlineNode[]) => { for (const x of list) { if (x.type === 'math' || x.type === 'ref') { for (let i = x.from; i < x.to; i++) if (own(i)) math = true } look(x.children) } }
    look(parseInline(plain, { math: true, sub: false, sup: false, highlight: false, refs: new Map() }))
    return math ? part.replaceAll(MONEY, '\\$') : plain
  }).join('')
}

/** Word writes its lists as paragraphs with the sign before them as text. */
function wordLists(body: HTMLElement): void {
  const about = (el: Element | null): { level: number; list: string } | null => {
    const m = el && /^P$|^DIV$/.test(el.nodeName) ? /mso-list:\s*(l\d+)\s+level(\d)/i.exec(el.getAttribute('style') ?? '') : null
    return m && { level: Number(m[2]), list: m[1] }
  }
  /** What the sign says: a number to begin with, or 0 for one that counts nothing. */
  const startOf = (el: Element): number | null => {
    const sign = [...el.querySelectorAll('[style]')].find((x) => /mso-list:\s*ignore/i.test(x.getAttribute('style')!))?.textContent?.replace(/[\s\u00a0]+/g, '') ?? ''
    const count = /^[（(]?(\d{1,3}|[a-z]|[ivx]+|[一二三四五六七八九十]+)[)）.、．]$/i.exec(sign)?.[1]
    // 1.1 or 第一条: what others refer to must stay.
    if (!count) return sign.length > 1 ? null : 0
    const han = '一二三四五六七八九十'.indexOf(count) + 1
    return /\d/.test(count) ? Number(count) : han || (count.length === 1 && !/^[ivx]$/i.test(count) ? count.toLowerCase().charCodeAt(0) - 96 : 1)
  }
  for (const first of [...body.querySelectorAll('[style*="mso-list" i]')]) {
    if (!first.isConnected || !about(first)) continue
    const open: { level: number; list: string; ordered: boolean; el: Element }[] = []
    for (let p: Element | null = first; p; ) {
      const [is, start] = [about(p), startOf(p)]
      if (!is || start === null) break
      const next: Element | null = p.nextElementSibling
      while (open.length && (open.at(-1)!.level > is.level || open.at(-1)!.level === is.level && open.at(-1)!.ordered !== start > 0)) open.pop()
      let last = open.at(-1)
      if (!last || last.level < is.level) {
        const el = document.createElement(start ? 'ol' : 'ul')
        if (start > 1) el.setAttribute('start', String(start))
        if (last) last.el.lastElementChild!.append(el); else p.before(el)
        open.push(last = { ...is, ordered: start > 0, el })
      }
      for (const x of p.querySelectorAll('[style]')) if (/mso-list:\s*ignore/i.test(x.getAttribute('style')!)) x.remove()
      const item = document.createElement('li')
      item.append(...p.childNodes)
      last.el.append(item)
      p.remove()
      p = next
    }
  }
}

let turndown: TurndownService | null = null
export function htmlToMarkdown(html: string): string {
  if (!turndown) {
    turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---', br: '' })
    turndown.use(gfm)
    // What a page says about tags and entities must not become some.
    const escape = turndown.escape.bind(turndown)
    turndown.escape = (s) => escape(s).replace(/<(?=[a-z/!?])/gi, '\\<').replace(/&(?=#?\w+;)/g, '&amp;').replaceAll('$', MONEY)
    turndown.remove(['style', 'script', 'title', 'meta', 'noscript'])
    for (const tag of ['sup', 'sub', 'kbd'] as const) turndown.addRule(tag, { filter: [tag], replacement: (c) => (c ? `<${tag}>${c}</${tag}>` : '') })
    // Google Docs wraps all it copies in a <b> that is not bold.
    turndown.addRule('not-bold', { filter: (el) => /^(?:B|STRONG)$/.test(el.nodeName) && /^(?:normal|[1-4]00)$/.test((el as HTMLElement).style.fontWeight), replacement: (c) => c })
    turndown.addRule('underline', { filter: ['u'], replacement: (c) => (c ? `<u>${c}</u>` : '') })
    turndown.addRule('mark', { filter: ['mark'], replacement: (c) => (c ? `==${c}==` : '') })
    // KaTeX and Wikipedia-style math carry their TeX source in an annotation.
    turndown.addRule('math', {
      filter: (el) => el.classList?.contains('katex') || el.nodeName.toLowerCase() === 'math',
      replacement: (_c, el) => {
        const x = el as HTMLElement
        const math = x.nodeName.toLowerCase() === 'math' ? x : x.querySelector('math')
        const tex = x.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || math && texOfMathml(math).trim()
        if (!tex) return x.textContent ?? ''
        const bare = /^\{\\displaystyle\s+([^]*)\}$/.exec(tex)?.[1] ?? tex
        return x.closest('.katex-display') || math?.getAttribute('display') === 'block' ? `\n\n$$\n${bare}\n$$\n\n` : `$${bare}$`
      }
    })
    turndown.addRule('pre', {
      filter: (el) => el.nodeName === 'PRE',
      replacement: (_c, el) => {
        const codes = (el as HTMLElement).querySelectorAll('code')
        const code = codes[0]
        // Chat programs put the name of the language and a button to copy into the same block.
        const button = codes.length === 1 ? [...el.querySelectorAll('button, [role="button"]')].find((x) => !code.contains(x)) : undefined
        const lang = /(?:language|lang|highlight-source)-([\w+#-]+)/.exec(`${el.className} ${code?.className ?? ''} ${(el.parentNode as HTMLElement)?.className ?? ''}`)?.[1] ?? (el as HTMLElement).getAttribute('lang') ?? ''
        const text = preText(button ? code : el as HTMLElement).replace(/\n$/, '')
        const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)))
        return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`
      }
    })
  }
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  wordLists(body)
  // Wikipedia shows a picture of the formula. What was written stands in its alternative text.
  for (const img of body.querySelectorAll<HTMLImageElement>('img[class*="mwe-math-fallback-image"]')) {
    if (img.closest('.mwe-math-element')?.querySelector('math')) { img.replaceWith(''); continue }
    const math = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math')
    const tex = document.createElementNS(math.namespaceURI, 'annotation')
    tex.setAttribute('encoding', 'application/x-tex')
    tex.textContent = img.alt
    math.append(tex)
    if (/display/.test(img.className)) math.setAttribute('display', 'block')
    img.replaceWith(math)
  }
  // A Markdown table knows no merged cells.
  for (const cell of body.querySelectorAll<HTMLTableCellElement>('td[colspan], th[colspan]')) {
    const more = Math.min(cell.colSpan, 100) - 1
    cell.removeAttribute('colspan')
    cell.after(...Array.from({ length: more }, () => document.createElement(cell.localName)))
  }
  // Excel marks no header; a Markdown table needs one, and the first row is what people mean by it.
  for (const table of body.querySelectorAll('table')) if (!table.tHead && table.rows.length > 1) table.createTHead().append(table.rows[0])
  return withMoney(turndown.turndown(body)).replace(/\u00a0/g, ' ')
}

/** Text of a <pre>, where lines may be separated by <br> or be elements of their own. */
function preText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement
  for (const x of copy.querySelectorAll('br')) x.replaceWith('\n')
  for (const x of copy.querySelectorAll('div, p, li, tr')) if (!/\n$/.test(x.textContent ?? '') && !/^\n/.test(x.nextSibling?.textContent ?? '')) x.append('\n')
  return copy.textContent ?? ''
}

/** The selection as a standalone document, or null when it lies within one textblock. */
function selectionDoc(state: EditorState): PMNode | null {
  const { selection } = state
  if (selection instanceof CellSelection) {
    const content = selection.content().content
    return content.firstChild?.type === n.table ? schema.node('doc', null, content) : schema.node('doc', null, n.table.create(null, content))
  }
  if (selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock) return null
  const { content } = selection.content()
  const kids = withoutBeginning(content).content.map((c) => (c.isBlock ? c : n.paragraph.create(null, c)))
  try {
    const doc = schema.node('doc', null, kids)
    doc.check()
    return doc
  } catch { return null }
}

/** A selection that ends where a block begins has nothing of that block, and must not bring an empty heading along. */
const withoutBeginning = (blocks: Fragment): Fragment =>
  blocks.childCount > 1 && blocks.lastChild!.isTextblock && !blocks.lastChild!.content.size ? Fragment.from(blocks.content.slice(0, -1)) : blocks

/** Text that is put behind other text cannot bring its front matter along as such. */
function asInner(slice: Slice): Slice {
  const first = slice.content.firstChild
  return first?.type === n.front_matter ? new Slice(slice.content.replaceChild(0, n.fence.create({ lang: 'yaml' }, first.content)), 0, slice.openEnd) : slice
}

/** Blocks as one line, the way a cell can hold them, or null if they already are one or have no place there. */
function inOneLine({ content }: Slice, opts: SerializeOptions): string | null {
  if (!content.firstChild?.isBlock || content.childCount === 1 && content.firstChild.isTextblock) return null
  try {
    const doc = schema.node('doc', null, content)
    doc.check()
    return new Serializer(opts).blocks(doc).trim().replace(/\n+/g, '<br/>')
  } catch { return null }
}

export function selectionMarkdown(state: EditorState, opts: SerializeOptions): string {
  const doc = selectionDoc(state)
  return doc ? new Serializer(opts).blocks(doc) : state.doc.textBetween(state.selection.from, state.selection.to, '\n\n')
}

export const selectionPlain = (state: EditorState, opts: InlineOptions): string => plainText(state.doc, state.selection.from, state.selection.to, opts)

/** Puts copied cells into the table the caret or cell selection is in. False when either is missing. */
function pasteCells(view: EditorView, slice: Slice): boolean {
  // Anything else would be put into every cell, with its paragraphs run together.
  let cells = false
  slice.content.descendants((x) => { cells ||= x.type === n.table_row || x.type === n.table_cell; return !cells })
  return cells && isInTable(view.state) && changeCells(view, () => handlePaste(view, null as unknown as ClipboardEvent, slice))
}

/** Puts several blocks above the heading at whose beginning the caret is. Fitted into it, they would take its place, and its words would end up behind the last of them. */
function aboveHeading(view: EditorView, copied: Fragment): boolean {
  let blocks = withoutBeginning(copied)
  const { tr, selection: { $from, empty } } = view.state
  if (!empty || $from.parent.type !== n.heading || $from.parentOffset || !$from.parent.content.size || copied.childCount < 2) return false
  const at = $from.before()
  if (at) blocks = asInner(new Slice(blocks, 0, 0)).content
  const index = $from.index(-1)
  if (!$from.node(-1).canReplace(index, index, blocks)) return false
  try { blocks.forEach((b) => b.check()) } catch { return false }
  tr.insert(at, blocks)
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at + blocks.size), -1)).scrollIntoView())
  return true
}

/** The same blocks, but the next one, of which only the beginning is selected, is no heading: what it is put in front of would become one. */
function endingInText(slice: Slice): Slice {
  const last = slice.content.lastChild
  return slice.openEnd === 1 && slice.content.childCount > 1 && last!.type === n.heading && !last!.content.size
    ? new Slice(slice.content.replaceChild(slice.content.childCount - 1, n.paragraph.create()), slice.openStart, 1) : slice
}

/** Puts one whole block on the clipboard, `plain` for other programs. */
export function copyBlock(data: DataTransfer, node: PMNode, markdown: string, plain: string): void {
  data.setData('text/plain', plain)
  data.setData(MIME, JSON.stringify({ slice: new Slice(Fragment.from(node), 0, 0).toJSON(), markdown } satisfies Own))
}

/** What the private clipboard type holds. `doc` is the path of the document it comes from. */
interface Own { slice: unknown; markdown: string; doc?: string | null; tab?: string }

/** Text from another document, with addresses that lead where they led there. */
function fromElsewhere(own: Own, here: { doc: string | null; tab: string }, today: (address: string, around: Around) => string | null): Own {
  const { doc } = own
  // Within one document `AddressHistory` looks after what has got another name since.
  if (!doc || own.tab === here.tab || doc === here.doc) return own
  const next = (address: string, around: Around) => { const now = today(address, around); return movedAddress(now ?? address, doc, here.doc) ?? now }
  const change = (node: PMNode): PMNode => {
    if (!node.isTextblock) return node.isLeaf ? node : node.copy(Fragment.from(node.children.map(change)))
    const text = node.textContent
    const drawn = node.type === n.fence && /^wavedrom\b/i.test(node.attrs.lang) ? waveEdit(text.split('\n')[0], 0, next) : null
    const now = drawn ? text.slice(0, drawn.from) + drawn.text + text.slice(drawn.to) : hasInline(node) || node.type === n.html_block || node.type === n.link_def ? mapAddresses(text, next) : text
    return now === text ? node : node.copy(Fragment.from(textNodes(now)))
  }
  const slice = Slice.fromJSON(schema, own.slice)
  const content = Fragment.from(slice.content.content.map((x) => (x.isText ? schema.text(mapAddresses(x.text!, next)) : change(x))))
  return { ...own, slice: new Slice(content, slice.openStart, slice.openEnd).toJSON(), markdown: mapAddresses(own.markdown, next) }
}

/** An address pasted over selected words links them. False when the selection is more, or less, than plain words. */
function linkSelection(view: EditorView, text: string, opts: InlineOptions): boolean {
  const url = text.trim()
  const { state } = view
  const { $from, $to, empty } = state.selection
  if (empty || !/^(?:https?:\/\/|mailto:)\S+$/i.test(url) || !(state.selection instanceof TextSelection) || !$from.sameParent($to) || !hasInline($from.parent)) return false
  const words = state.doc.textBetween($from.pos, $to.pos)
  if (!words.trim() || /[\n[\]]/.test(words)) return false
  const [from, to] = [$from.parentOffset, $to.parentOffset]
  const fits = (nodes: InlineNode[]): boolean => nodes.every((x) => {
    if (x.to <= from || x.from >= to) return true
    const within = x.openEnd <= from && to <= x.closeStart
    const around = from <= x.from && x.to <= to
    return /^(?:strong|em|del|mark|sub|sup|html)$/.test(x.type) ? (within || around) && fits(x.children) : (x.type === 'code' || x.type === 'emoji' || x.type === 'entity' || x.type === 'escape') && around
  })
  if (!fits(parseInline($from.parent.textContent, opts))) return false
  const link = `[${words}](${url.replace(/[()<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())})`
  const tr = state.tr.insertText(link, $from.pos, $to.pos)
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos + link.length)).scrollIntoView())
  return true
}

/** Within a note there are only words: a blank line would end its paragraph, and `-->` the note. */
function pasteInComment({ state, dispatch }: EditorView, text: string): boolean {
  const { $from, $to } = state.selection
  if (!hasInline($from.parent) || !$from.sameParent($to) || !inComment($from.parent.textContent, $from.parentOffset)) return false
  const inLine = $from.parent.type !== n.paragraph
  dispatch(state.tr.insertText(text.trim().replace(/\s*\n\s*/g, inLine ? ' ' : '\n').replaceAll('-->', '->')).scrollIntoView())
  return true
}

export function pasteMarkdown(view: EditorView, markdown: string): void {
  const text = markdown.replace(/\r\n?/g, '\n')
  const { state } = view
  const { selection } = state
  const { $from } = selection
  const inCell = inTableCell(view)
  if (pasteInComment(view, text)) return
  if (inCell) {
    const { doc } = parseMarkdown(text.trim())
    let copied = doc.child(0)
    // A single row from a web page or Excel comes below an empty header.
    if (copied.type === n.table && copied.childCount > 1 && !copied.child(0).textContent.trim()) copied = copied.copy(Fragment.from(copied.children.slice(1)))
    if (doc.childCount === 1 && copied.type === n.table && pasteCells(view, new Slice(Fragment.from(copied), 0, 0))) return
  }
  if ($from.parent.type === n.heading && aboveHeading(view, parseMarkdown(text.replace(/^\n+|\n+$/g, '')).doc.content)) return
  if (inCell || $from.parent.type === n.heading) {
    const line = text.trim().replace(/\n+/g, inCell ? '<br/>' : ' ')
    const { tr } = state
    if (selection instanceof CellSelection) {
      // Into the first of the selected cells; the others are emptied.
      const cells = selection.ranges.map((r) => [r.$from.pos + 1, r.$to.pos - 1]).sort((a, b) => a[0] - b[0])
      for (const [from, to] of cells.toReversed()) if (from < to) tr.delete(from, to)
      tr.setSelection(TextSelection.create(tr.doc, cells[0][0]))
    }
    view.dispatch(tr.insertText(line).scrollIntoView())
    return
  }
  const { doc } = parseMarkdown(text.replace(/^\n+|\n+$/g, ''))
  const first = doc.firstChild!
  if (doc.childCount === 1 && first.type === n.paragraph) {
    view.dispatch(state.tr.insertText(text.replace(/^\n+|\n+$/g, '')).scrollIntoView())
    return
  }
  const kids = doc.children.map((c) => (c.type === n.front_matter ? n.fence.create({ lang: 'yaml' }, c.content) : c))
  const open = (node: PMNode | undefined) => (node?.type === n.paragraph ? 1 : 0)
  const empty = !$from.parent.content.size
  view.dispatch(state.tr.replaceSelection(new Slice(schema.node('doc', null, kids).content, empty ? 0 : open(kids[0]), empty ? 0 : open(kids.at(-1)))).scrollIntoView())
}

export function clipboard(ctx: ClipboardContext): Plugin {
  const copy = (view: EditorView, e: ClipboardEvent, cut: boolean): boolean => {
    const data = e.clipboardData
    if (!data || inSource(view, e)) return false
    const picked = pickedKey.getState(view.state)
    if (view.state.selection.empty && !picked) {
      if (!ctx.settings().copyWholeLine) return false
      selectLine(view.state, view.dispatch)
      if (view.state.selection.empty) return false
    }
    e.preventDefault()
    const state = own(picked ? view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, picked.from, picked.to))) : view.state, ctx.later?.() ?? [])
    if (state.selection.empty) return true
    const markdown = selectionMarkdown(state, ctx.serialize())
    const doc = selectionDoc(state)
    const html = doc ? ctx.toHtml(doc) : ctx.toHtml(schema.node('doc', null, n.paragraph.create(null, markdown ? schema.text(markdown) : null))).replace(/^<p>|<\/p>\s*$/g, '')
    data.setData('text/plain', ctx.settings().copyMarkdownAsPlainText ? markdown : selectionPlain(state, ctx.inline()))
    data.setData('text/html', html)
    // Part of one block is copied as text, without the list item, quote or heading around it.
    const slice = doc ? endingInText(state.selection.content()) : state.doc.slice(state.selection.from, state.selection.to)
    data.setData(MIME, JSON.stringify({ slice: slice.toJSON(), markdown, ...ctx.place() } satisfies Own))
    if (cut && picked) view.dispatch(deletePicked(view.state)!)
    else if (cut) deleteSelected(view.state, view.dispatch)
    return true
  }

  return new Plugin({
    props: {
      // Several paragraphs dropped into a cell would tear the table apart.
      handleDrop(view, e, slice, moved) {
        const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos
        if (pos === undefined || !slice || view.state.doc.resolve(pos).parent.type !== n.cell_text) return false
        const line = inOneLine(slice, ctx.serialize())
        if (line === null) return false
        const { tr, selection: { from, to } } = view.state
        if (moved && pos > from && pos < to) return true
        if (moved) tr.deleteSelection()
        const at = tr.mapping.map(pos)
        tr.insertText(line, at)
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at, at + line.length)))
        view.focus()
        return true
      },
      handleDOMEvents: {
        copy: (view, e) => copy(view, e, false),
        // What is only being read can be copied, and nothing else.
        cut: (view, e) => copy(view, e, view.editable),
        paste(view, e) {
          const data = e.clipboardData
          if (!data || inSource(view, e)) return false
          e.preventDefault()
          if (!view.editable) return true
          const text = data.getData('text/plain')
          const files = [...data.files].filter((f) => f.type.startsWith('image/'))
          const html = data.getData('text/html')
          // Office apps put a bitmap next to the text; only treat it as an image when there is no text.
          if (files.length && !text.trim()) { ctx.pasteImages(files); return true }
          const ours = data.getData(MIME)
          if (ours) {
            const { slice: json, markdown } = fromElsewhere(JSON.parse(ours) as Own, ctx.place(), ctx.today(text))
            const slice = Slice.fromJSON(schema, json)
            if (pasteInComment(view, text) || pasteCells(view, slice)) return true
            if (inTableCell(view)) pasteMarkdown(view, markdown)
            else if (!aboveHeading(view, slice.content)) view.dispatch(view.state.tr.replaceSelection(view.state.selection.from > 1 ? asInner(slice) : slice).scrollIntoView())
            return true
          }
          if (linkSelection(view, text, ctx.inline())) return true
          // Editors such as VS Code offer HTML that is only syntax colouring; prefer their text.
          const useHtml = html && !/data-vscode|vscode-|monaco|cm-line/i.test(html) && /<(?:h\d|p|ul|ol|table|pre|a|strong|b|em|i|img|blockquote|code)\b/i.test(html)
          pasteMarkdown(view, useHtml ? htmlToMarkdown(html) || text : text)
          return true
        }
      }
    }
  })
}

const inTableCell = ({ state: { selection } }: EditorView) => selection instanceof CellSelection || selection.$from.parent.type === n.cell_text
const inSource = (view: EditorView, e: Event) => !!(e.target as HTMLElement).closest?.('.cm-editor') && view.dom.contains(e.target as Node)
