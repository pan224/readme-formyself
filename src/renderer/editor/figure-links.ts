/**
 * Figures, tables and formulas as places that a link can lead to: `[图 2](#探头浸入的深度)`, `[式 (2)](#eq-2)`. The name of
 * a figure is made of its caption, as that of a heading is made of its words, and that of a formula of its number. Pure,
 * without a browser; `link-keeper.ts` keeps such links in step. Other programs show the words of the link, while of
 * `\\eqref{…}` they show the source, and KaTeX shows no formula at all that has a `\\label` in it.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { headingFor, readable, slug } from '../../shared/outline'
import { equationId, linesOf, numberFor, withoutBrackets, type Equations } from './equations'
import type { Heading } from './headings'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { NUMBER } from './figures'
import { collectMentions, numberIssue, type Numbered, type NumberedKind, type Stale } from './mentions'
import { perBlock } from './per-block'
import type { Issue } from './proof'
import { context, proseOf } from './proof'
import { n } from './schema'
import type { Thing } from './things'

/** A figure, table or line of a formula. The number of a picture is empty while they are not numbered. */
export interface Named extends Numbered { name: string }

/** All that a link can lead to, in the order of the document. Two with the same words are told apart as headings are. */
export function nameFigures(things: readonly Thing[], numbered: readonly Numbered[], headings: readonly { id: string }[]): Named[] {
  // `\tag{*}` has nothing to be called by.
  const found = numbered.filter((x) => x.kind !== 'formula' || /[\p{L}\p{N}]/u.test(x.label ?? x.number))
  const known = new Set(found.map((x) => `${x.kind} ${x.pos}`))
  for (const x of things) if (x.captioned && x.kind === 'figure' && !known.has(`figure ${x.pos}`)) found.push({ kind: 'figure', number: '', written: '', text: x.text, pos: x.pos, counted: false })
  const taken = new Set(headings.map((x) => x.id))
  return found.sort((a, b) => a.pos - b.pos).map((x) => {
    const base = x.kind === 'formula' ? equationId(x.label ?? x.number) : slug(x.text) || slug(x.written) || x.kind
    let name = base
    for (let i = 1; taken.has(name); i++) name = `${base}-${i}`
    taken.add(name)
    return { ...x, name }
  })
}

const even = (s: string): string => slug(s).replace(/-+/g, '-')
/** What a list says about each word, found once for the list: there may be thousands of links to compare with it. The first counts. */
function firstBy<T extends object>(word: (x: T) => string): (list: readonly T[], want: string) => T | undefined {
  const known = new WeakMap<readonly T[], Map<string, T>>()
  return (list, want) => {
    let map = known.get(list)
    if (!map) { known.set(list, map = new Map()); for (const x of list) { const w = word(x); if (!map.has(w)) map.set(w, x) } }
    return map.get(want)
  }
}
const headingById = firstBy<{ id: string }>((x) => x.id)
const figureByName = firstBy<Named>((x) => x.name.toLowerCase())
const figureLike = firstBy<Named>((x) => even(x.name))
/** Where the part of an address after `#` leads. Exact names go first, then what is spelt a little differently. */
export function leadTo<H extends { id: string; text: string }>(address: string, headings: readonly H[], named: readonly Named[]): { heading: H } | { figure: Named } | null {
  const want = readable(address).toLowerCase()
  const exact = headingById(headings, want) as H | undefined
  if (exact) return { heading: exact }
  const figure = figureByName(named, want)
  if (figure) return { figure }
  const heading = headingFor(headings, address)
  if (heading) return { heading }
  const like = even(want)
  const close = like ? figureLike(named, like) : undefined
  return close ? { figure: close } : null
}
export const figureAt = (address: string, headings: readonly { id: string; text: string }[], named: readonly Named[]): Named | null => {
  const to = leadTo(address, headings, named)
  return to && 'figure' in to ? to.figure : null
}

/** A link within the document, `[…](#…)`, with its places in the Markdown. */
export interface FigureLink {
  from: number; to: number
  /** What stands after `#`, as it is written. */
  id: string
  at: [number, number]
  /** A number of a figure, table or formula among its words. */
  kind?: NumberedKind
  number?: string
  digits?: [number, number]
  text: string
  before: string; after: string
}
const WORDS = new RegExp(`(?<![A-Za-z])(附?)(?:(图|figure|fig\\.)|(表|table))\\s?(${NUMBER})`, 'iu')
const FORMULA = new RegExp(`(?:式|程|(?<![A-Za-z])(?:eqs?\\.?|equations?)|^)\\s?[（(]\\s?(${NUMBER}|\\?)\\s?[)）]`, 'iu')
/** In a link to a formula all that stands in the brackets is its number: `(2a)`, `(A.1)`, and `(3.)` while somebody writes `(3.2)` there. */
const ANY = /(?:式|程|(?<![A-Za-z])(?:eqs?\.?|equations?)|^)\s?[（(]\s?([^\s()（）]*)\s?[)）]/iu
/** What stands for the number of a formula or figure that is gone. Without it the link would lead to the one that has the number or name now. */
export const GONE = '?'
const GONE_WORDS = /(?<![A-Za-z])(附?)(?:(图|figure|fig\.)|(表|table))\s?(\?)/iu
const BARE = new RegExp(`^(${NUMBER}|\\?)$`, 'i')
/** The number in the words of a link, `id` being where it leads. */
function numberIn(words: string, id: string): { kind: NumberedKind; number: string; from: number; to: number } | null {
  const formula = /^eq-/i.test(id)
  const f = (formula ? ANY : FORMULA).exec(words) ?? (formula ? BARE.exec(words) : null)
  const w = f && formula ? null : WORDS.exec(words) ?? (id === GONE ? GONE_WORDS.exec(words) : null)
  if (w) { const to = w.index + w[0].length; return { kind: w[2] ? 'figure' : 'table', number: (w[1] ? '附' : '') + w[4], from: to - w[4].length, to } }
  if (!f) return null
  const open = f[0].search(/[（(]/)
  const from = f.index + (open < 0 ? 0 : open + 1 + (/^\s/.test(f[0][open + 1] ?? '') ? 1 : 0))
  return { kind: 'formula', number: f[1], from, to: from + f[1].length }
}
/** Which of these places, that go upwards, is the first at `from` or behind it. */
function firstFrom(places: ArrayLike<number>, from: number): number {
  let [low, high] = [0, places.length]
  while (low < high) { const mid = (low + high) >> 1; if (places[mid] < from) low = mid + 1; else high = mid }
  return low
}
const inBlock = perBlock((block, opts) => {
  const out: FigureLink[] = []
  const look = (node: PMNode, base: number) => {
    const raw = node.textContent
    if (!node.isTextblock || node.type.spec.code || !raw.includes('](')) return
    const nodes = parseInline(raw, opts)
    let prose: ReturnType<typeof proseOf> | null = null
    const visit = (list: InlineNode[]) => {
      for (const x of list) {
        if (x.type === 'link') {
          const m = /^\]\(\s*<?#([^\s<>)"]+)/.exec(raw.slice(x.closeStart, x.to))
          if (!m || !x.href?.startsWith('#')) continue
          const start = base + 1
          const label = raw.slice(x.openEnd, x.closeStart)
          const w = numberIn(label, m[1])
          const words = start + x.openEnd
          prose ??= proseOf(raw, nodes)
          const [a, b] = [firstFrom(prose.at, x.openEnd), firstFrom(prose.at, x.closeStart)]
          const [before, after] = b <= a ? ['', ''] : context(prose, a, b)
          const at = x.closeStart + m[0].length - m[1].length
          out.push({
            from: start + x.from, to: start + x.to, id: m[1], at: [start + at, start + at + m[1].length], text: label, before, after,
            ...(w && { kind: w.kind, number: w.number, digits: [words + w.from, words + w.to] as [number, number] })
          })
        } else visit(x.children)
      }
    }
    visit(nodes)
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock })
  return out
})
export function collectFigureLinks(doc: PMNode, opts: InlineOptions): FigureLink[] {
  const out: FigureLink[] = []
  doc.forEach((block, by) => {
    for (const x of inBlock(block, opts)) out.push({ ...x, from: x.from + by, to: x.to + by, at: [x.at[0] + by, x.at[1] + by], ...(x.digits && { digits: [x.digits[0] + by, x.digits[1] + by] }) })
  })
  return out
}

export interface Edit { from: number; to: number; text: string }
/** Says whether the number in a link is that of what it leads to. Without one of either there is nothing to say. */
export const saysRight = (x: FigureLink, to: Named): boolean => !x.digits || !to.number || x.kind !== to.kind || x.number === to.number
/** Puts today's number into a link, if it is written in the same way. */
export function numberEdit(x: FigureLink, to: Named): Edit[] {
  if (saysRight(x, to)) return []
  // The place of a formula's number is all that stands in the brackets.
  if (x.kind === 'formula') return to.kind === 'formula' ? [{ from: x.digits![0], to: x.digits![1], text: to.number }] : []
  if (x.number!.startsWith('附') !== to.number.startsWith('附')) return []
  return [{ from: x.digits![0], to: x.digits![1], text: to.number.replace(/^附/, '') }]
}

const called = (x: Named): string => (x.kind === 'formula' ? tr('式', 'Eq.') + ' ' : '') + x.written
/** Links that say another number than what they lead to has. */
export function linkIssues(doc: PMNode, opts: InlineOptions, headings: readonly Heading[], named: readonly Named[]): Issue[] {
  return collectFigureLinks(doc, opts).flatMap((x) => {
    const to = x.digits && figureAt(x.id, headings, named)
    if (!to || saysRight(x, to)) return []
    const edits = numberEdit(x, to)
    const by = x.digits![0] - x.from - 1
    const now = edits.length ? x.text.slice(0, by) + edits[0].text + x.text.slice(by + x.digits![1] - x.digits![0]) : x.text
    return [numberIssue({ ...x, loose: false }, { edits, now, why: tr(`这个链接指向的是${called(to)}`, `This link leads to ${called(to)}`) })]
  })
}

/** A label for a formula that has none. */
export function freeLabel({ labels }: Equations, more: ReadonlySet<string> = new Set()): string {
  for (let i = 1; ; i++) if (!labels.has(`eq:${i}`) && !more.has(`eq:${i}`)) return `eq:${i}`
}
/** Where in the text of a formula a number or label for one of its lines goes. */
const addPlace = (tex: string, row: { from: number; end: number }): number => row.from + tex.slice(row.from, row.end).trimEnd().length
/** With what parts it from the rest: it must not become part of a remark. */
const addText = (tex: string, at: number, text: string): string => (/(?<!\\)%/.test(tex.slice(tex.lastIndexOf('\n', at - 1) + 1, at)) ? '\n' : ' ') + text

/** Something that can be referred to, and what is written for it. */
export interface Reference {
  kind: NumberedKind
  /** As it is called in the text. */
  label: string
  detail: string
  /** What is put into the text, and the sign it begins with. */
  text: string
  sign: string
  pos: number
  /** A formula needs a number before one can refer to it. */
  also?: Edit
}
export function collectReferences(named: readonly Named[], equations: Equations): Reference[] {
  const out: Reference[] = named.filter((x) => x.kind !== 'formula').map((x) => ({
    kind: x.kind, label: x.written || x.text, detail: x.written ? x.text : '', pos: x.pos, sign: x.written.replace(/\s*\d.*$/s, ''), text: `[${(x.written || x.text).replace(/[[\]\\]/g, '\\$&')}](#${x.name})`
  }))
  const sign = tr('式', 'Eq.')
  const lines = linesOf(equations)
  // Where labels count, or lines that LaTeX counts, a number written by hand would be one too many.
  const counting = lines.some((x) => x.counted)
  for (const { pos, node, plan, row, index, shown, next } of lines) {
    const tex = node.textContent
    // A line of `align*` has none on purpose.
    if (!tex.trim() || !shown && (!plan.plain || row.silent)) continue
    const detail = tex.slice(row.from, row.end).replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
    const name = shown && named.find((x) => x.kind === 'formula' && x.pos === pos && x.row === index)?.name
    if (name) out.push({ kind: 'formula', label: `${sign} ${shown}`, pos, sign, detail, text: `[${sign} ${shown}](#${name})` })
    if (shown) continue
    const label = freeLabel(equations)
    const number = counting ? next : numberFor(equations, pos)
    const at = addPlace(tex, row)
    out.push({
      kind: 'formula', label: sign, pos, sign, detail, text: `[${sign} (${number})](#${equationId(counting ? label : number)})`,
      also: { from: pos + 1 + at, to: pos + 1 + at, text: addText(tex, at, counting ? `\\label{${label}}` : `\\tag{${number}}`) }
    })
  }
  return out.sort((a, b) => a.pos - b.pos)
}

/** Whether the text would read as a link to `href` from `from` to `to`. */
function readsAsLink(text: string, opts: InlineOptions, from: number, to: number, href: string): boolean {
  const has = (list: InlineNode[]): boolean => list.some((x) => x.from === from && x.to === to && x.type === 'link' && x.href === href || has(x.children))
  return has(parseInline(text, opts))
}
/**
 * Turns numbers written by hand into links, where it is certain what they mean. `left`: how many may mean something else.
 * Each is read again as it would be written, and left alone if that is no link.
 */
export function linkMentions(doc: PMNode, opts: InlineOptions, named: readonly Named[], numbered: readonly Numbered[], stale: readonly (Stale & { pos: number | null })[] = []): { edits: Edit[]; count: number; left: number } {
  const edits: Edit[] = []
  let [count, left] = [0, 0]
  for (const m of collectMentions(doc, opts)) {
    const old = stale.find((x) => x.from === m.from && x.to === m.to)
    if (old ? old.now === null : m.foreign) continue
    const number = old ? old.now! : m.number
    const to = numbered.find((x) => x.kind === m.kind && x.number === number && (!old || x.pos === old.pos))
    if (!to) continue
    const $at = doc.resolve(m.from)
    const raw = $at.parent.textContent
    const [a, b] = [$at.parentOffset, $at.parentOffset + m.to - m.from]
    // With signs of Markdown within it, or in a heading, whose name would not say more by it.
    if (raw.slice(a, b) !== m.text || $at.parent.type === n.heading) continue
    // Two may have the same number, one counted and one written by hand.
    if (m.loose || m.unsure || !old && named.some((x) => x.kind === m.kind && x.number === number && x.pos !== to.pos)) { left++; continue }
    const words = m.text.slice(0, m.digits[0] - m.from) + number.replace(/^附/, '') + m.text.slice(m.digits[1] - m.from)
    const { name } = named.find((x) => x.kind === to.kind && x.pos === to.pos && x.number === to.number) ?? {}
    if (!name) continue
    const text = `[${words}](#${name})`
    if (!readsAsLink(raw.slice(0, a) + text + raw.slice(b), opts, a, a + text.length, '#' + name)) continue
    edits.push({ from: m.from, to: m.to, text })
    count++
  }
  return { edits: edits.sort((a, b) => a.from - b.from), count, left }
}

const REFS = /\\(eq)?ref\s*\{([^{}]*)\}/g
/**
 * Writes the numbers that `\label` or LaTeX counts as `\tag{…}`, and `\eqref{…}` as links, so that other programs show the
 * same. Within formulas nothing can be a link, so there the number is all that is left. `named`: the formulas by the names
 * they have then.
 */
export function spellOut(doc: PMNode, opts: InlineOptions, headings: readonly { id: string }[], equations: Equations): { edits: Edit[]; formulas: number; links: number; named: Named[] } {
  const edits: Edit[] = []
  let [formulas, links] = [0, 0]
  const lines = linesOf(equations)
  const after = nameFigures([], lines.flatMap(({ pos, index, shown }): Numbered[] => (shown ? [{ kind: 'formula', number: withoutBrackets(shown), written: shown, text: '', row: index, pos, counted: false }] : [])), headings)
  const target = (label: string) => {
    const line = lines.find((x) => x.row.labels.includes(label) && x.pos === equations.labels.get(label)?.pos)
    const to = line && after.find((x) => x.pos === line.pos && x.row === line.index)
    return line && to && { shown: line.shown, bare: withoutBrackets(line.shown), name: to.name }
  }
  const inFormula = (tex: string, at: number) => {
    for (const m of tex.matchAll(REFS)) { const to = target(m[2].trim()); if (to) edits.push({ from: at + m.index, to: at + m.index + m[0].length, text: `\\text{${m[1] ? to.shown : to.bare}}` }) }
  }
  /** `\\tag{*}` can have no link, so `\\eqref` goes on naming the label of its line. */
  const nameless = (row: { labels: readonly string[] }) => row.labels.some((x) => !target(x))
  for (const { pos, node, plan, row, index, counted, shown } of lines) {
    const tex = node.textContent
    const start = pos + 1
    if (!index) {
      for (const [a, b] of plan.cut) if (!plan.rows.some((r) => a >= r.from && a < r.end && nameless(r))) edits.push({ from: start + a - /[ \t]*$/.exec(tex.slice(0, a))![0].length, to: start + b, text: '' })
      inFormula(tex, start)
    }
    if (counted) {
      let at = addPlace(tex, row)
      // Where only the label stood behind it there is nothing now.
      for (let cut; (cut = plan.cut.find(([, b]) => b === at));) at = cut[0] - /\s*$/.exec(tex.slice(row.from, cut[0]))![0].length
      edits.push({ from: start + at, to: start + at, text: addText(tex, at, `\\tag{${withoutBrackets(shown)}}`) })
    }
    if (counted || row.labels.length && !nameless(row)) formulas++
  }
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.spec.code) return !node.isTextblock
    const raw = node.textContent
    if (!/\\(?:eq)?ref/.test(raw)) return false
    const look = (list: InlineNode[], inLink = false) => {
      for (const x of list) {
        if (x.type === 'math') inFormula(raw.slice(x.openEnd, x.closeStart), pos + 1 + x.openEnd)
        else if (x.type === 'ref') {
          const to = target(x.value!)
          if (!to) continue
          const word = x.display ? /(?:公?式|方程|(?<![A-Za-z])(?:Eq\.|Equation))[ ~]?$/i.exec(raw.slice(0, x.from))?.[0] ?? '' : ''
          const from = x.from - word.length
          const shown = x.display ? to.shown : to.bare
          const text = `[${word}${shown}](#${to.name})`
          const link = !inLink && readsAsLink(raw.slice(0, from) + text + raw.slice(x.to), opts, from, from + text.length, '#' + to.name)
          if (link) links++
          edits.push(link ? { from: pos + 1 + from, to: pos + 1 + x.to, text } : { from: pos + 1 + x.from, to: pos + 1 + x.to, text: shown })
        } else look(x.children, inLink || x.type === 'link')
      }
    }
    look(parseInline(raw, opts))
    return false
  })
  const out: Edit[] = []
  for (const e of edits.sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out.at(-1)
    // A number that stands where the label stood is one change with it.
    if (last && last.from === e.from) out[out.length - 1] = { from: e.from, to: e.to, text: last.text + e.text }
    else out.push(e)
  }
  return { edits: out, formulas, links, named: after }
}
