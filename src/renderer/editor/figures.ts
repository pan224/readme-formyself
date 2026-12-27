/**
 * Figures with a number. The caption of a picture is its description, and its number is counted here. A diagram has no
 * description, so its caption is a line of its own below it, “图 2　复位时序”, which reads well in every program; its number stands
 * in the text. Both are counted together, and `link-keeper.ts` keeps the written numbers in step. The titles above tables, “表 2　…”,
 * are counted in the same way in a row of their own. Pure, once per block.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { BY_CHAPTER, chaptersFor, chaptersOf, counter, prefixAt } from './chapters'
import { DIAGRAMS } from './diagrams'
import { collectEquations, tagsOf } from './equations'
import { langOf } from './highlight'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'
import { captionOf, onlyPicture } from './picture'
import { proseOf } from './proof'
import { n } from './schema'

/** 3, 3-2 and, in an appendix, A-2. */
export const NUMBER = '(?:[A-Z][-.])?\\d+(?:[-.]\\d+)*'
export const PARTS = '(?:[a-z](?![A-Za-z0-9])|\\s?[(（][a-z][)）])?'
/** The number at the beginning of a caption, with what follows it. */
export const OWN = new RegExp(`^[\\s\\ufffc]*(附?)(图|表|figure|fig\\.|table)\\s*(${NUMBER})${PARTS}(?![A-Za-z0-9%–~～]|-\\d)(.*)$`, 'iud')
/** After a number at the beginning of a line: it is a sentence and no caption. Behind the wide space that captions have it is one. */
export const SENTENCE = /^(?!\u3000)\s?(?:的|是|中|里|所|给出|说明|展示|显示|表示|列|画|和|与|及|到|可|为|对应|就|也|都|则|这|那|[，,、]|(?:shows|is|and|gives|lists)\b)|[。；：:;，,]\s*$/
/** Longer than a caption is. */
export const LONGEST = 80
export const plainNumber = (extra: string, digits: string): string => (extra ? '附' : '') + digits
/** What a caption says behind its number. */
export const wordsOf = (rest: string): string => rest.replace(/^[\s:：.、—-]+/, '').replaceAll('\ufffc', '').trim()

export interface Says {
  number: string
  /** With its word: 图 2. */
  written: string
  text: string
  /** Where its digits are, counted from the beginning of the paragraph. */
  digits: [from: number, to: number]
  /** Not 图 3-2, 附图 1 or 图 2(a). */
  plain: boolean
  /** 图 3-2 or 图 3.2. */
  chapter: boolean
  /** It is the title of a table. */
  table: boolean
}
const holds = (list: InlineNode[], from: number, to: number): boolean => list.some((x) => (x.type === 'link' ? x.from < to && from < x.to : holds(x.children, from, to)))
const lineOf = perBlock((node, opts): Says | null => {
  const raw = node.textContent
  if (node.type !== n.paragraph || raw.length > 5 * LONGEST || !/\d/.test(raw)) return null
  const tree = parseInline(raw, opts)
  const prose = proseOf(raw, tree)
  const line = prose.text.trimEnd()
  const m = line.length > LONGEST + 20 || line.includes('\n') ? null : OWN.exec(line)
  if (!m || line.trim().length > LONGEST || SENTENCE.test(m[4])) return null
  const [[a, b], [rest]] = [m.indices![3]!, m.indices![4]!]
  if (line.slice(0, a).includes('\ufffc')) return null
  for (let i = a + 1; i < b; i++) if (prose.at[i] !== prose.end[i - 1]) return null
  const digits: [number, number] = [prose.at[a], prose.end[b - 1]]
  // A sentence may begin with a link to another figure.
  if (holds(tree, ...digits)) return null
  return { number: plainNumber(m[1], m[3]), written: `${m[1]}${m[2]} ${m[3]}`, text: wordsOf(m[4]), digits, plain: !m[1] && b === rest && /^[1-9]\d*$/.test(m[3]), chapter: !m[1] && b === rest && BY_CHAPTER.test(m[3]), table: /^(?:表|table)/i.test(m[2]) }
})
/** What a paragraph says if it reads like the caption of a figure. */
export const captionLine = (node: PMNode, opts: InlineOptions): Says | null => { const says = lineOf(node, opts); return says && !says.table ? says : null }
/** The same for the title of a table. */
export const titleLine = (node: PMNode, opts: InlineOptions): Says | null => { const says = lineOf(node, opts); return says?.table ? says : null }

const PICTURE = /!\[|<img/i
/** Alignment around one block belongs to that. */
export const core = (node: PMNode): [node: PMNode, at: number] => (node.type === n.aligned && node.childCount === 1 ? [node.child(0), 1] : [node, 0])
/** Whether a block is a figure that has no caption of its own, so that a line below it can be one. */
export const wantsLine = perBlock((outer, opts): boolean => {
  const [node] = core(outer)
  if (node.type === n.fence) return DIAGRAMS.has(langOf(node.attrs.lang))
  if (node.type !== n.paragraph || !PICTURE.test(node.textContent)) return false
  const tree = parseInline(node.textContent, opts)
  return !!onlyPicture(node, tree) && !captionOf(node, tree)
})
/** The caption below a figure, `next` being the block behind it: its paragraph, and where that is in `next`. */
export function lineBelow(node: PMNode, next: PMNode | null, opts: InlineOptions): { node: PMNode; at: number; says: Says } | null {
  if (!next || !wantsLine(node, opts)) return null
  const [line, at] = core(next)
  const says = captionLine(line, opts)
  return says && { node: line, at, says }
}
/** The title above a table, `before` being the block in front of it. */
export function titleAbove(node: PMNode, before: PMNode | null, opts: InlineOptions): { node: PMNode; at: number; says: Says } | null {
  if (!before || core(node)[0].type !== n.table) return null
  const [line, at] = core(before)
  const says = titleLine(line, opts)
  return says && { node: line, at, says }
}
const LEAD = new RegExp(`^((?:\\s|<[^>]*>)*)附?(?:图|表|figure|fig\\.|table)\\s*${NUMBER}${PARTS}((?:<\\/[^>]*>)*)[\\s:：.、—-]*`, 'iu')
/** A caption as HTML without its number, for programs that count by themselves. */
export const withoutNumber = (html: string): string => html.replace(LEAD, '$1$2').replace(/^<([a-z]+)[^>]*><\/\1>\s*/, '')

interface Found {
  at: number
  /** The caption that stands below it. Without one it is a picture that is counted. */
  line?: { at: number; says: Says | null }
  /** A number in another place, where the author counts by hand. */
  stray?: true
}
/** The blocks in which there is something to be counted. Most have nothing, and this is asked for at every letter. */
const sifted = perBlock((parent, opts) => {
  const out: { node: PMNode; offset: number; i: number; figure: boolean; table: boolean }[] = []
  parent.forEach((node, offset, i) => { const m = matters(node, opts); if (m) out.push({ node, offset, i, ...m }) })
  return out
})
const matters = perBlock((node, opts) => {
  const [figure, table] = [wantsLine(node, opts) || within(node, opts).length > 0, core(node)[0].type === n.table || titlesIn(node, opts).length > 0]
  return figure || table ? { figure, table } : null
})
function among(parent: PMNode, base: number, opts: InlineOptions, out: Found[]): Found[] {
  let skip = -1
  for (const { node, offset, i, figure } of sifted(parent, opts)) {
    if (!figure || i === skip) continue
    const below = lineBelow(node, parent.maybeChild(i + 1), opts)
    if (below) {
      out.push({ at: base + offset + core(node)[1], line: { at: base + offset + node.nodeSize + below.at, says: below.says } })
      skip = i + 1
      continue
    }
    for (const x of within(node, opts)) out.push({ ...x, at: x.at + base + offset, ...(x.line && { line: { ...x.line, at: x.line.at + base + offset } }) })
  }
  return out
}
/** Counted from the start of the block. */
const within = perBlock((node, opts): Found[] => {
  if (node.type === n.table) return []
  if (node.type === n.html_block) return PICTURE.test(node.textContent) && node.textContent.replace(/<[^>]*>/g, '\n').split('\n').some((x) => /^(?:图|fig)/i.test(OWN.exec(x)?.[2] ?? '')) ? [{ at: 0, stray: true }] : []
  if (!node.isTextblock) return among(node, 1, opts, [])
  if (node.type !== n.paragraph) return []
  const caption = PICTURE.test(node.textContent) ? captionOf(node, parseInline(node.textContent, opts)) : null
  return caption ? [{ at: 0, ...(!caption.numbered && { stray: true as const }) }] : captionLine(node, opts) ? [{ at: 0, stray: true }] : []
})

/** However it goes on: “表 1 与实测值的比较” may be the title of a table or a sentence. */
export const TABLE_TITLE = /^(?:附?表|table)\s*[\d一二三四五六七八九十A-Z]/i
/** The tables that have a title right above them, and what looks like one elsewhere. */
function titled(parent: PMNode, base: number, opts: InlineOptions, out: Found[]): Found[] {
  for (const { node: outer, offset, i, table } of sifted(parent, opts)) {
    if (!table) continue
    const pos = base + offset
    const [node, by] = core(outer)
    if (node.type === n.table) {
      const [before, at] = i ? core(parent.child(i - 1)) : [null, 0]
      const start = before ? pos - parent.child(i - 1).nodeSize + at : 0
      const title = before && titleAbove(outer, before, opts)
      if (title) out.push({ at: pos + by, line: { at: start, says: title.says } })
      else if (before?.type === n.paragraph && TABLE_TITLE.test(before.textContent.replace(/^[\s*_~=]+/, ''))) out.push({ at: start, stray: true })
      continue
    }
    // The table comes next, and says so itself.
    if (node.type === n.paragraph && i + 1 < parent.childCount && core(parent.child(i + 1))[0].type === n.table) continue
    for (const x of titlesIn(outer, opts)) out.push({ ...x, at: x.at + pos, ...(x.line && { line: { ...x.line, at: x.line.at + pos } }) })
  }
  return out
}
const titlesIn = perBlock((node, opts): Found[] => {
  if (node.type === n.html_block) return node.textContent.replace(/<[^>]*>/g, '\n').split('\n').some((x) => /^(?:表|table)/i.test(OWN.exec(x)?.[2] ?? '')) ? [{ at: 0, stray: true }] : []
  if (!node.isTextblock) return titled(node, 1, opts, [])
  return titleLine(node, opts) ? [{ at: 0, stray: true }] : []
})

export interface Figure {
  /** The paragraph of the picture, or the diagram, or the table. */
  pos: number
  /** What it is by counting, or null if its author counts in another way, as 图 3-2 where nothing says that chapters count. */
  number: string | null
  /** The paragraph below it that is its caption, with its digits. `says` is null while somebody is about to write another number. */
  line?: { pos: number; from: number; to: number; says: Says | null }
}
/** The paragraph with the caret counts as what it was when the caret came there: 图 2 may become a caption or a sentence. */
export interface Held { pos: number; /** The figure whose caption it was. */ figure: number | null }
export interface Figures {
  list: Figure[]
  /** All are counted in the same way. */
  plain: boolean
  /** Every number that is written is the one it has by counting. */
  inOrder: boolean
  /** The number of the first one, less one: a text that goes on with another one may begin with 图 5. */
  base: number
  /** Something is not taken as it is because the caret is there. */
  waiting: boolean
  /** So many numbers stand beside no figure, or count in a way of their own. */
  apart: number
}
export const NO_FIGURES: Figures = { list: [], plain: true, inOrder: true, base: 0, waiting: false, apart: 0 }
/** Where the count began and with which figure, by its place today. `mixed`: they have just been counted in the other way, so what is written in either is to be put right. */
interface Before { base?: number; first?: number | null; mixed?: boolean }
export const figuresOf = (doc: PMNode, opts: InlineOptions, held: Held | null = null, before: Before | null = null): Figures => count(doc, among(doc, 0, opts, []), held, before)
/** The tables that have a title with a number above them. */
export const tablesOf = (doc: PMNode, opts: InlineOptions, held: Held | null = null, before: Before | null = null): Figures => count(doc, titled(doc, 0, opts, []), held, before)
function count(doc: PMNode, found: Found[], held: Held | null, before: Before | null): Figures {
  if (!found.length && held?.figure == null) return NO_FIGURES
  let waiting = false
  const all = !held ? found : found.flatMap((x): Found[] => {
    if (x.stray && x.at === held.pos || x.line && x.line.at === held.pos && held.figure === null) { waiting = true; return [] }
    return [x]
  })
  if (held && held.figure !== null && !all.some((x) => x.line?.at === held.pos)) {
    waiting = true
    const i = all.findIndex((x) => x.at > held.figure!)
    all.splice(i < 0 ? all.length : i, 0, { at: held.figure, line: { at: held.pos, says: null } })
  }
  const shown = all.filter((x) => !x.stray)
  const chapters = chaptersOf(doc)
  const fits = (says: Says) => says.plain || says.chapter && (!!chapters || !!before?.mixed)
  const counts = shown.some((x) => !x.line)
  const first = shown.find((x) => x.line && (x.line.says?.plain ?? true))
  const own = first?.line!.says && first.line!.at !== held?.pos ? Number(first.line!.says.number) - 1 : null
  const base = chapters || counts || !first ? 0 : before?.base !== undefined && (own === null || before.first !== first.at) ? before.base : own ?? 0
  const next = counter(chapters, base)
  const list = shown.map(({ at, line }): Figure => ({
    pos: at, number: line?.says && !fits(line.says) ? null : next(at),
    ...(line && { line: { pos: line.at, says: line.says, from: line.at + 1 + (line.says?.digits[0] ?? 0), to: line.at + 1 + (line.says?.digits[1] ?? 0) } })
  }))
  const right = (x: Figure) => !x.line || x.line.says?.number === x.number
  if (held && list.some((x) => x.line?.pos === held.pos && !right(x))) waiting = true
  const apart = all.length - shown.length + list.filter((x) => x.number === null).length
  return { list, base, waiting, apart, plain: !apart, inOrder: list.every((x) => x.number === null || right(x)) }
}
/** The numbers that are not the ones they have by counting. */
export const wrongNumbers = ({ list, plain, inOrder }: Figures): { from: number; to: number; text: string; figure: Figure }[] => (!plain || inOrder ? [] : list.flatMap((x) => (x.line?.says && x.line.says.number !== x.number ? [{ from: x.line.from, to: x.line.to, text: x.number!, figure: x }] : [])))
/** What the front matter is to say where chapters shall count: `1-1`, or `3-1` if all that is written there belongs to a third chapter of which the headings know nothing. */
export function firstNumber(doc: PMNode, opts: InlineOptions, sep: '-' | '.'): string {
  const first = `1${sep}1`
  const chapters = chaptersFor(doc, first)
  const written = [...[...figuresOf(doc, opts).list, ...tablesOf(doc, opts).list].map(({ pos, line }) => ({ pos, number: line?.says?.number ?? '' })), ...tagsOf(collectEquations(doc, false)).list]
  const own = written.flatMap(({ pos, number }) => { const m = BY_CHAPTER.exec(number); return m ? [{ pos, name: m[1].toUpperCase() }] : [] })
  const alone = own.length && own.every((x) => x.name === own[0].name) && own.some((x) => prefixAt(chapters, x.pos) !== x.name + sep)
  return alone ? `${own[0].name}${sep}1` : first
}
/** The number for a figure at a place that has none yet. */
export function numberAt(doc: PMNode, { list, plain, inOrder, base }: Figures, pos: number): string {
  const before = list.filter((x) => x.pos < pos)
  const chapters = chaptersOf(doc)
  const prefix = prefixAt(chapters, pos)
  if (chapters) return prefix + (before.filter((x) => prefixAt(chapters, x.pos) === prefix).length + 1)
  const last = before.at(-1)
  if (!last || plain && inOrder) return String(before.length + base + 1)
  // Where the author counts in another way it is the number after the one before.
  return (last.line?.says?.number ?? last.number ?? '0').replace(/\d+$/, (x) => String(Number(x) + 1))
}
/** How the caption of the figure at a place begins, for one that has none yet. */
export const lineFor = (doc: PMNode, figures: Figures, pos: number): string => tr(`图 ${numberAt(doc, figures, pos)}　`, `Figure ${numberAt(doc, figures, pos)}. `)
export const titleFor = (doc: PMNode, tables: Figures, pos: number): string => tr(`表 ${numberAt(doc, tables, pos)}　`, `Table ${numberAt(doc, tables, pos)}. `)
