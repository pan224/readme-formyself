/**
 * Figures with a number. The caption of a picture is its description, and its number is counted here. A diagram has no
 * description, so its caption is a line of its own below it, “图 2　复位时序”, which reads well in every program; its number stands
 * in the text. Both are counted together, and `link-keeper.ts` keeps the written numbers in step. Pure, once per block.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { DIAGRAMS } from './diagrams'
import { langOf } from './highlight'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { perBlock } from './per-block'
import { captionOf, onlyPicture } from './picture'
import { proseOf } from './proof'
import { n } from './schema'

export const NUMBER = '\\d+(?:[-.]\\d+)*'
export const PARTS = '(?:[a-z](?![A-Za-z0-9])|\\s?[(（][a-z][)）])?'
/** The number at the beginning of a caption, with what follows it. */
export const OWN = new RegExp(`^[\\s\\ufffc]*(附?)(图|表|figure|fig\\.|table)\\s*(${NUMBER})${PARTS}(?![A-Za-z0-9%–~～]|-\\d)(.*)$`, 'iud')
/** After a number at the beginning of a line: it is a sentence and no caption. */
export const SENTENCE = /^\s?(?:的|是|中|里|所|给出|说明|展示|显示|表示|列|画|和|与|及|到|可|为|对应|就|也|都|则|这|那|[，,、]|(?:shows|is|and|gives|lists)\b)|[。；：:;，,]\s*$/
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
}
const holds = (list: InlineNode[], from: number, to: number): boolean => list.some((x) => (x.type === 'link' ? x.from < to && from < x.to : holds(x.children, from, to)))
/** What a paragraph says if it reads like the caption of a figure. */
export const captionLine = perBlock((node, opts): Says | null => {
  const raw = node.textContent
  if (node.type !== n.paragraph || raw.length > 5 * LONGEST || !/\d/.test(raw)) return null
  const tree = parseInline(raw, opts)
  const prose = proseOf(raw, tree)
  const line = prose.text.trimEnd()
  const m = line.length > LONGEST + 20 || line.includes('\n') ? null : OWN.exec(line)
  if (!m || line.trim().length > LONGEST || /^(?:表|table)/i.test(m[2]) || SENTENCE.test(m[4])) return null
  const [[a, b], [rest]] = [m.indices![3]!, m.indices![4]!]
  if (line.slice(0, a).includes('\ufffc')) return null
  for (let i = a + 1; i < b; i++) if (prose.at[i] !== prose.end[i - 1]) return null
  const digits: [number, number] = [prose.at[a], prose.end[b - 1]]
  // A sentence may begin with a link to another figure.
  if (holds(tree, ...digits)) return null
  return { number: plainNumber(m[1], m[3]), written: `${m[1]}${m[2]} ${m[3]}`, text: wordsOf(m[4]), digits, plain: !m[1] && b === rest && /^[1-9]\d*$/.test(m[3]) }
})

const PICTURE = /!\[|<img/i
/** Alignment around one block belongs to that. */
const core = (node: PMNode): [node: PMNode, at: number] => (node.type === n.aligned && node.childCount === 1 ? [node.child(0), 1] : [node, 0])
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

interface Found {
  at: number
  /** The caption that stands below it. Without one it is a picture that is counted. */
  line?: { at: number; says: Says | null }
  /** A number in another place, where the author counts by hand. */
  stray?: true
}
function among(parent: PMNode, base: number, opts: InlineOptions, out: Found[]): Found[] {
  let skip = -1
  parent.forEach((node, offset, i) => {
    if (i === skip) return
    const below = lineBelow(node, parent.maybeChild(i + 1), opts)
    if (below) {
      out.push({ at: base + offset + core(node)[1], line: { at: base + offset + node.nodeSize + below.at, says: below.says } })
      skip = i + 1
      return
    }
    for (const x of within(node, opts)) out.push({ ...x, at: x.at + base + offset, ...(x.line && { line: { ...x.line, at: x.line.at + base + offset } }) })
  })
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

export interface Figure {
  /** The paragraph of the picture, or the diagram. */
  pos: number
  /** What it is by counting, or null if its author counts in another way, as 图 3-2. */
  number: number | null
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
}
export const NO_FIGURES: Figures = { list: [], plain: true, inOrder: true, base: 0, waiting: false }
/** `before`: where the count began and with which figure, by its place today. */
export function figuresOf(doc: PMNode, opts: InlineOptions, held: Held | null = null, before: { base: number; first: number | null } | null = null): Figures {
  const found = among(doc, 0, opts, [])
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
  const counts = shown.some((x) => !x.line)
  const first = shown.find((x) => x.line && (x.line.says?.plain ?? true))
  const own = first?.line!.says && first.line!.at !== held?.pos ? Number(first.line!.says.number) - 1 : null
  const base = counts || !first ? 0 : before && (own === null || before.first !== first.at) ? before.base : own ?? 0
  let next = base
  const list = shown.map(({ at, line }): Figure => ({
    pos: at, number: line?.says && !line.says.plain ? null : ++next,
    ...(line && { line: { pos: line.at, says: line.says, from: line.at + 1 + (line.says?.digits[0] ?? 0), to: line.at + 1 + (line.says?.digits[1] ?? 0) } })
  }))
  const right = (x: Figure) => !x.line || x.line.says?.number === String(x.number)
  if (held && list.some((x) => x.line?.pos === held.pos && !right(x))) waiting = true
  return { list, base, waiting, plain: all.length === shown.length && list.every((x) => x.number !== null), inOrder: list.every((x) => x.number === null || right(x)) }
}
/** The numbers that are not the ones they have by counting. */
export const wrongNumbers = ({ list, plain, inOrder }: Figures): { from: number; to: number; text: string; figure: Figure }[] => (!plain || inOrder ? [] : list.flatMap((x) => (x.line?.says && x.line.says.number !== String(x.number) ? [{ from: x.line.from, to: x.line.to, text: String(x.number), figure: x }] : [])))
/** How the caption of the figure at a place begins, for one that has none yet. */
export function lineFor(figures: Figures, pos: number): string {
  const before = figures.list.filter((x) => x.pos < pos)
  // Where the author counts in another way it is the number after the one before.
  const last = before.at(-1)
  const number = figures.plain && figures.inOrder || !last ? (last?.number ?? figures.base) + 1 : Number(/(\d+)$/.exec(last.line?.says?.number ?? String(last.number))?.[1] ?? 0) + 1
  const lead = last?.line?.says && !last.line.says.plain ? last.line.says.number.replace(/\d+$/, '') : ''
  return tr(`图 ${lead}${number}　`, `Figure ${lead}${number}. `)
}
