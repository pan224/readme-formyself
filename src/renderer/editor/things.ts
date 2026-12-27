/** Pictures, tables, formulas and open tasks of a document, for the lists beside the outline. Pure, without a browser. */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { DIAGRAMS } from './diagrams'
import { aboutWave } from './wave-source'
import { firstLine, numbersOf, type Equation, type Equations } from './equations'
import { core, figuresOf, TABLE_TITLE, type Figures } from './figures'
import { langOf } from './highlight'
import { inlineText, parseAttrs, parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'
import { captionOf, figureWord } from './picture'
import { n } from './schema'

export type ThingKind = 'figure' | 'table' | 'formula' | 'task'
export interface Thing {
  kind: ThingKind
  text: string
  /** As it stands beside it in the document. */
  number: string
  pos: number
  /** Start of its line in the Markdown; known in source mode only. */
  offset?: number
  /** Where the paragraph above a table is that is its title, or the one below a diagram that is its caption. */
  title?: number
  /** The number has been counted here and is not written in the text. */
  counted?: boolean
  /** A picture with words below it, whether they are shown or not. */
  captioned?: boolean
  /** The address of a picture. */
  src?: string
  /** A timing diagram. */
  wave?: boolean
  /** A formula as KaTeX is to draw it. */
  tex?: string
}
/** What it is called in the list of its kind. */
export const kindName = (kind: ThingKind): string => ({ figure: figureWord(), table: tr('表', 'Table'), formula: tr('公式', 'Formula'), task: '' })[kind]
/** Those of one kind with their place in `things`, the heading they stand below (-1: before the first), and the how manyth they are there. */
export function byChapter(things: readonly Thing[], kind: ThingKind, headings: readonly { pos: number }[]): { thing: Thing; index: number; chapter: number; nth: number }[] {
  let [chapter, nth] = [-1, 0]
  return things.flatMap((thing, index) => {
    if (thing.kind !== kind) return []
    const c = headings.findLastIndex((x) => x.pos < thing.pos)
    nth = c === chapter ? nth + 1 : 1
    chapter = c
    return [{ thing, index, chapter, nth }]
  })
}
export interface ThingOptions { captions: boolean; diagrams: ReadonlySet<string>; equations: Equations; /** If somebody knows them already. */ figures?: Figures }

type Found = Omit<Thing, 'pos' | 'number' | 'captioned'> & { at: number; numbered?: boolean; /** Its language. */ diagram?: string }

const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim()
const fileName = (src: string): string => {
  const name = /^data:/i.test(src) ? '' : src.replace(/[?#].*$/, '').split(/[\\/]/).at(-1)!
  try { return decodeURIComponent(name) } catch { return name }
}
/** What a diagram is about: its title, or else the first words in it. */
function aboutDiagram(code: string): string {
  const title = /^\s*(?:title\s*:?\s+|title:)(.+)$/im.exec(code)?.[1]
  if (title) return squeeze(title).replace(/^(["'])(.*)\1$/, '$2')
  const words = [...code.replace(/^\s*(?:%%.*|---[^]*?---)$/gm, '').matchAll(/[[({|"]+([^\][(){}|"]+)[\])}|"]+|(\p{Script=Han}[\p{L}\p{N}]*)/gu)].map((m) => squeeze(m[1] ?? m[2])).filter(Boolean)
  return [...new Set(words)].slice(0, 4).join(tr('、', ', '))
}

/** A number that the author has written in front of a title. */
const OWN_NUMBER = /^((?:附?[图表]|figure|fig\.|table)\s*(?:(?:[A-Z][-–.]?)?\d+(?:[-–.]\d+)*|[一二三四五六七八九十]+|[A-Z](?![a-z])))(?:[\s:：.、—-]+(.*))?$/i
/** The pictures, tables and so on in one top-level block, counted from its start. */
const inBlock = perBlock((block, opts) => {
  const out: Found[] = []
  const pictures = (node: PMNode, at: number) => {
    const raw = node.textContent
    if (!/!\[|<img/i.test(raw)) return
    const tree = parseInline(raw, opts)
    const caption = captionOf(node, tree)
    const look = (list: InlineNode[]) => {
      for (const x of list) {
        if (x.type === 'image' || x.type === 'htmltag' && x.value === 'img') {
          const a = x.type === 'image' ? null : parseAttrs(x.attrs)
          const src = a ? a.src ?? '' : x.href!
          out.push({ kind: 'figure', at, src, numbered: caption?.numbered, text: caption?.text || squeeze(a ? a.alt ?? '' : inlineText(raw, x.children, x.openEnd, x.closeStart)) || fileName(src) })
        } else look(x.children)
      }
    }
    look(tree)
  }
  const look = (node: PMNode, at: number, before?: PMNode | null) => {
    const title = node.type === n.table ? titleOf(before, opts) : null
    if (node.type === n.fence) { const lang = langOf(node.attrs.lang); if (DIAGRAMS.has(lang)) out.push({ kind: 'figure', at, diagram: lang, text: lang === 'wavedrom' ? aboutWave(node.textContent) : aboutDiagram(node.textContent) }) } else if (node.type === n.html_block) {
      for (const m of node.textContent.matchAll(/<img\b([^>]*)>/gi)) { const a = parseAttrs(m[1]); out.push({ kind: 'figure', at, src: a.src ?? '', text: squeeze(a.alt ?? '') || fileName(a.src ?? '') }) }
    } else if (node.type === n.table) out.push({ kind: 'table', at, text: title?.text ?? headOf(node, opts), ...(title && { title: at - before!.nodeSize + title.at }) })
    else if (node.type === n.list_item && node.attrs.checked === false) {
      const first = node.firstChild
      out.push({ kind: 'task', at, text: first?.isTextblock ? squeeze(inlineText(first.textContent, parseInline(first.textContent, opts))) : '' })
    } else if (node.isTextblock) pictures(node, at)
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos, parent, i) => { look(node, pos + 1, i ? parent!.child(i - 1) : null); return !node.isTextblock })
  return out
})
/** The title of a table in the paragraph above it, if that is one. */
function titleOf(outer: PMNode | null | undefined, opts: InlineOptions): { text: string; at: number } | null {
  const [before, at] = outer ? core(outer) : [null, 0]
  if (before?.type !== n.paragraph || before.textContent.length > 200) return null
  const text = squeeze(inlineText(before.textContent, parseInline(before.textContent, opts)))
  return TABLE_TITLE.test(text) ? { text, at } : null
}
const headOf = (table: PMNode, opts: InlineOptions): string =>
  table.child(0).children.map((c) => squeeze(inlineText(c.textContent, parseInline(c.textContent, opts)))).filter(Boolean).join(tr('、', ', '))

export function collectThings(doc: PMNode, opts: InlineOptions, o: ThingOptions): Thing[] {
  const out: Thing[] = []
  const figures = new Map((o.figures ?? figuresOf(doc, opts)).list.map((x) => [x.pos, x]))
  let before: PMNode | null = null
  const { list } = o.equations
  let next = 0
  const formulas = (to: number) => {
    for (let x: Equation; (x = list[next]) && x.pos < to; next++) {
      if (x.node.textContent.trim()) out.push({ kind: 'formula', pos: x.pos, text: squeeze(x.node.textContent), tex: firstLine(x.plan), number: numbersOf(x, o.equations.all) })
    }
  }
  doc.forEach((block, pos) => {
    for (const { at, numbered, diagram, title, ...x } of inBlock(block, opts)) {
      if (diagram && !o.diagrams.has(diagram)) continue
      // In the order of the document, so that those of one chapter are together.
      formulas(pos + at)
      const above = x.kind === 'table' && !at ? titleOf(before, opts) : null
      if (above) x.text = above.text
      const figure = x.kind === 'figure' ? figures.get(pos + at) : undefined
      const [says, counted] = [figure?.line?.says, o.captions && numbered && !!figure]
      const own = says ? [says.written, says.written, says.text || x.text] : OWN_NUMBER.exec(x.text)
      const under = figure?.line?.pos ?? (above ? pos - before!.nodeSize + above.at : title === undefined ? undefined : pos + title)
      out.push({
        ...x, ...(diagram === 'wavedrom' && { wave: true }), ...(counted && { counted: true }), ...((numbered !== undefined || figure?.line) && { captioned: true }), ...(under !== undefined && { title: under }),
        pos: pos + at, text: own ? own[2] ?? '' : x.text, number: counted ? `${figureWord()} ${figure!.number}` : own?.[1] ?? ''
      })
    }
    before = block
  })
  formulas(Infinity)
  return out
}
