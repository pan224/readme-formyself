/** What a text still leaves open when it is about to go to its readers: notes of the author, tasks that are not done, links, pictures and formulas that would be broken there. What lies on the disk is told from outside. */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { readable } from '../../shared/outline'
import { leadsToDoc } from './doc-links'
import { leadTo, type Named } from './figure-links'
import { equationId, texOf, withRefs, type Equations } from './equations'
import type { Heading } from './headings'
import { inlineText, parseAttrs, parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'
import { context, proseOf, type Issue } from './proof'
import { remarkOf } from './remarks'
import { renderMath } from './render'
import { n } from './schema'

/** In the order in which they are counted up: first what a reader would stumble over. */
export const ENDS = ['formula', 'picture', 'link', 'number', 'task', 'remark'] as const
export type End = typeof ENDS[number]
/** An address, and whether there is something: null where that cannot be told. `part`: the file is there, but not the heading. */
export type Lost = 'file' | 'part' | null

interface Found { end: Exclude<End, 'number'>; from: number; to: number; text: string; before: string; after: string; /** The address, the source of a formula, the label it mentions. */ about: string; display?: boolean; label?: true }

const IMG = /<img\b([^>]*)>/gi
const LINK = /<a(\s[^>]*)>([^]*?)<\/a>/gi
const short = (s: string) => { const line = s.replace(/\s+/g, ' ').trim(); return line.length > 60 ? line.slice(0, 60) + '…' : line }
const nameIn = (address: string) => readable(address.replace(/[?#].*$/, '')).split(/[\\/]/).at(-1) || address

/** All in one top-level block, counted from its start, whether or not something is wrong with it. */
const inBlock = perBlock((block, opts) => {
  const out: Found[] = []
  const html = (source: string, from: number, to: number) => {
    for (const m of source.matchAll(IMG)) { const { src, alt } = parseAttrs(m[1]); if (src) out.push({ end: 'picture', from, to, text: alt || nameIn(src), before: '', after: '', about: src }) }
  }
  const look = (node: PMNode, at: number) => {
    const [from, to] = [at + 1, at + 1 + node.content.size]
    if (node.type === n.html_block) {
      const source = node.textContent
      const said = remarkOf(source)
      if (said) { out.push({ end: 'remark', from, to, text: short(said), before: '', after: '', about: said }); return }
      html(source, from, to)
      for (const m of source.matchAll(LINK)) { const { href } = parseAttrs(m[1]); if (href) out.push({ end: 'link', from, to, text: short(m[2].replace(/<[^>]*>/g, '')) || href, before: '', after: '', about: href }) }
      return
    }
    if (node.type === n.math_block) { out.push({ end: 'formula', from, to, text: short(node.textContent), before: '', after: '', about: node.textContent, display: true }); return }
    if (node.type === n.list_item && node.attrs.checked === false) {
      const first = node.firstChild
      const words = first?.isTextblock ? short(inlineText(first.textContent, parseInline(first.textContent, opts))) : ''
      out.push({ end: 'task', from: at + 2, to: at + 2 + (first?.isTextblock ? first.content.size : 0), text: words || tr('（没有写内容）', '(nothing written)'), before: '', after: '', about: '' })
    }
    if (!node.isTextblock || node.type.spec.code) return
    const raw = node.textContent
    if (!/[[<$\\]|:\/\//.test(raw)) return
    const tree = parseInline(raw, opts)
    let prose: ReturnType<typeof proseOf> | null = null
    const put = (x: InlineNode, more: Pick<Found, 'end' | 'about'> & Partial<Found>, own: string) => {
      prose ??= proseOf(raw, tree)
      const { at, text } = prose
      const [a, b] = [x.from, x.to].map((k) => { const i = at.findIndex((p) => p >= k); return i < 0 ? text.length : i })
      const [before, after] = context(prose, a, b)
      // The words themselves have to find room in the list.
      out.push({ from: from + x.from, to: from + x.to, text: own, before: before.slice(-6), after, ...more })
    }
    const visit = (list: InlineNode[]) => {
      for (const x of list) {
        const inner = () => raw.slice(x.openEnd, x.closeStart)
        if (x.type === 'comment') { const said = remarkOf(raw.slice(x.from, x.to)); if (said) put(x, { end: 'remark', about: said, before: '', after: '' }, short(said)) }
        else if (x.type === 'math') put(x, { end: 'formula', about: inner(), display: !!x.display }, short(inner()))
        else if (x.type === 'ref') put(x, { end: 'link', about: x.value!, label: true }, short(raw.slice(x.from, x.to)))
        else if (x.type === 'image') { if (x.href) put(x, { end: 'picture', about: x.href }, short(inlineText(raw, x.children, x.openEnd, x.closeStart)) || nameIn(x.href)) }
        else if (x.type === 'htmltag' && x.value === 'img') html(raw.slice(x.from, x.to), from + x.from, from + x.to)
        else {
          const href = x.type === 'link' ? x.href : x.type === 'html' && x.value === 'a' ? parseAttrs(x.attrs).href : ''
          if (href) put(x, { end: 'link', about: href }, short(inlineText(raw, x.children, x.openEnd, x.closeStart)) || nameIn(href))
          visit(x.children)
        }
      }
    }
    visit(tree)
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
  return out
})

const ON_THE_WEB = /^(?!file:)[a-z][a-z\d+.-]+:|^\/\//i
export interface Address { address: string; as: 'doc' | 'file' | 'picture' }
/** The addresses of files in a document, each once. */
export function filesIn(doc: PMNode, opts: InlineOptions): Address[] {
  const out = new Map<string, Address>()
  doc.forEach((block) => {
    for (const { end, about: address, label } of inBlock(block, opts)) {
      if (label || end !== 'link' && end !== 'picture' || address.startsWith('#') || ON_THE_WEB.test(address)) continue
      const as = end === 'picture' ? 'picture' : leadsToDoc(address) ? 'doc' : 'file'
      out.set(keyOf(as, address), { address, as })
    }
  })
  return [...out.values()]
}
export const keyOf = (as: Address['as'], address: string): string => `${as === 'picture' ? as : 'link'} ${address}`

export interface About {
  headings: readonly Heading[]
  /** Figures and tables that links can lead to. */
  named?: readonly Named[]
  equations: Equations
  /** What is known of files, by `keyOf`. */
  files: ReadonlyMap<string, Lost>
  /** What proofreading says about the numbers of figures. */
  numbers: readonly Issue[]
}

/** What is still open, in the order of the text. */
export function looseEnds(doc: PMNode, opts: InlineOptions, { headings, named = [], equations, files, numbers }: About): Issue[] {
  const out: Issue[] = numbers.map((x) => ({ ...x, before: x.before.slice(-6), end: 'number' }))
  const blocks = new Map(equations.list.map((x) => [x.pos, x]))
  const names = new Set([...equations.labels.keys()].map((l) => equationId(l).toLowerCase()))
  let ids: Set<string> | null = null
  /** Names that somebody has given in HTML. */
  const written = (id: string) => (ids ??= new Set([...doc.textBetween(0, doc.content.size, '\n').matchAll(/<[a-z][^<>]*?\s(?:id|name)\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1]))).has(id)
  const wrong = (x: Found, at: number): string | null => {
    const { end, about } = x
    if (end === 'remark') return tr('批注，导出的文档里没有它', 'A note to yourself, which is not in the exported document')
    if (end === 'task') return tr('还没有勾掉', 'Not ticked off')
    if (end === 'formula') {
      const tex = x.display && blocks.has(at) ? texOf(equations, blocks.get(at)!, about) : about
      return renderMath(withRefs(tex, equations.labels), !!x.display, true).startsWith('<span class="md-math-error"') ? tr('公式排不出来，读者看到的是源码', 'This formula cannot be set; readers see its source') : null
    }
    if (x.label) return equations.labels.has(about) ? null : tr(`没有公式用 \\label{${about}} 起这个名字`, `No formula has \\label{${about}}`)
    if (about.startsWith('#')) {
      const id = readable(about.slice(1))
      return !id || leadTo(about.slice(1), headings, named) || names.has(id.toLowerCase()) || written(id) ? null : tr(`没有叫“${id}”的标题或图注`, `There is no heading or caption “${id}”`)
    }
    const lost = files.get(keyOf(end === 'picture' ? 'picture' : 'file', about))
    if (!lost) return null
    return lost === 'part' ? tr(`${nameIn(about)} 里没有“${readable(about.replace(/^[^#]*#/, ''))}”`, `${nameIn(about)} has no “${readable(about.replace(/^[^#]*#/, ''))}”`) : tr(`找不到 ${readable(about)}`, `${readable(about)} is missing`)
  }
  doc.forEach((block, offset) => {
    for (const x of inBlock(block, opts)) {
      const why = wrong(x, offset + x.from - 1)
      if (why) out.push({ rule: 'end', end: x.end, from: offset + x.from, to: offset + x.to, edits: [], text: x.text, now: x.text, why, before: x.before, after: x.after, id: `end|${x.end}|${x.before.slice(-4)}|${x.text}|${x.end === 'task' || x.end === 'remark' ? '' : x.about}` })
    }
  })
  return out.sort((a, b) => a.from - b.from || a.to - b.to)
}

/** “2 条批注、3 个待办、1 个断链”. */
export function countUp(list: readonly Issue[]): string {
  const said = ENDS.flatMap((end) => {
    const k = list.filter((x) => x.end === end).length
    const [one, many] = { formula: ['formula that fails', 'formulas that fail'], picture: ['missing picture', 'missing pictures'], link: ['broken link', 'broken links'], number: ['wrong figure number', 'wrong figure numbers'], task: ['open task', 'open tasks'], remark: ['note to yourself', 'notes to yourself'] }[end]
    const zh = { formula: `${k} 个排不出来的公式`, picture: `${k} 张找不到的图`, link: `${k} 个断链`, number: `${k} 处图号不对`, task: `${k} 个待办`, remark: `${k} 条批注` }[end]
    return k ? [tr(zh, `${k} ${k > 1 ? many : one}`)] : []
  })
  return said.join(tr('、', ', '))
}
