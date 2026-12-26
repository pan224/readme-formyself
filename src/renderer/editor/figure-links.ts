/**
 * Figures and tables as places that a link can lead to: `[图 2](#探头浸入的深度)`. Their name is made of their caption, as
 * that of a heading is made of its words. Pure, without a browser; `link-keeper.ts` keeps such links in step.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { headingFor, readable, slug } from '../../shared/outline'
import { equationAt, type Equations } from './equations'
import type { Heading } from './headings'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { collectMentions, numberIssue, type Numbered, type NumberedKind, type Stale } from './mentions'
import { perBlock } from './per-block'
import type { Issue } from './proof'
import { context, proseOf } from './proof'
import { n } from './schema'
import type { Thing } from './things'

/** A figure or table. Its number is empty while pictures are not numbered. */
export interface Named extends Numbered { name: string }

/** All that a link can lead to, in the order of the document. Two with the same words are told apart as headings are. */
export function nameFigures(things: readonly Thing[], numbered: readonly Numbered[], headings: readonly { id: string }[]): Named[] {
  const found = numbered.filter((x) => x.kind !== 'formula')
  const known = new Set(found.map((x) => `${x.kind} ${x.pos}`))
  for (const x of things) if (x.captioned && x.kind === 'figure' && !known.has(`figure ${x.pos}`)) found.push({ kind: 'figure', number: '', written: '', text: x.text, pos: x.pos, counted: false })
  const taken = new Set(headings.map((x) => x.id))
  return found.sort((a, b) => a.pos - b.pos).map((x) => {
    const base = slug(x.text) || slug(x.written) || x.kind
    let name = base
    for (let i = 1; taken.has(name); i++) name = `${base}-${i}`
    taken.add(name)
    return { ...x, name }
  })
}

const even = (s: string): string => slug(s).replace(/-+/g, '-')
/** Where the part of an address after `#` leads. Exact names go first, then what is spelt a little differently. */
export function leadTo<H extends { id: string; text: string }>(address: string, headings: readonly H[], named: readonly Named[]): { heading: H } | { figure: Named } | null {
  const want = readable(address).toLowerCase()
  const exact = headings.find((x) => x.id === want)
  if (exact) return { heading: exact }
  const figure = named.find((x) => x.name === want)
  if (figure) return { figure }
  const heading = headingFor(headings, address)
  if (heading) return { heading }
  const like = even(want)
  const close = like ? named.find((x) => even(x.name) === like) : undefined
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
  /** A number of a figure or table among its words. */
  kind?: NumberedKind
  number?: string
  digits?: [number, number]
  text: string
  before: string; after: string
}
const WORDS = /(?<![A-Za-z])(附?)(?:(图|figure|fig\.)|(表|table))\s?(\d+(?:[-.]\d+)*)/iu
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
          const w = WORDS.exec(label)
          const end = w ? x.openEnd + w.index + w[0].length : 0
          prose ??= proseOf(raw, nodes)
          const [a, b] = [prose.at.findIndex((p) => p >= x.openEnd), prose.at.findLastIndex((p) => p < x.closeStart)]
          const [before, after] = a < 0 || b < a ? ['', ''] : context(prose, a, b + 1)
          const at = x.closeStart + m[0].length - m[1].length
          out.push({
            from: start + x.from, to: start + x.to, id: m[1], at: [start + at, start + at + m[1].length], text: label, before, after,
            ...(w && { kind: w[2] ? 'figure' as const : 'table' as const, number: (w[1] ? '附' : '') + w[4], digits: [start + end - w[4].length, start + end] as [number, number] })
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
  if (saysRight(x, to) || x.number!.startsWith('附') !== to.number.startsWith('附')) return []
  return [{ from: x.digits![0], to: x.digits![1], text: to.number.replace(/^附/, '') }]
}

/** Links that say another number than what they lead to has. */
export function linkIssues(doc: PMNode, opts: InlineOptions, headings: readonly Heading[], named: readonly Named[]): Issue[] {
  return collectFigureLinks(doc, opts).flatMap((x) => {
    const to = x.digits && figureAt(x.id, headings, named)
    if (!to || saysRight(x, to)) return []
    const edits = numberEdit(x, to)
    const by = x.digits![0] - x.from - 1
    const now = edits.length ? x.text.slice(0, by) + edits[0].text + x.text.slice(by + x.digits![1] - x.digits![0]) : x.text
    return [numberIssue({ ...x, loose: false }, { edits, now, why: tr(`这个链接指向的是${to.written}`, `This link leads to ${to.written}`) })]
  })
}

/** A label for a formula that has none. */
export function freeLabel({ labels }: Equations, more: ReadonlySet<string> = new Set()): string {
  for (let i = 1; ; i++) if (!labels.has(`eq:${i}`) && !more.has(`eq:${i}`)) return `eq:${i}`
}
/** Where in the text of a formula a label for one of its lines goes. */
const labelPlace = (tex: string, row: { from: number; end: number }): number => row.from + tex.slice(row.from, row.end).trimEnd().length
/** ` \label{…}`, which must not become part of a remark. */
const labelText = (tex: string, at: number, label: string): string => (/(?<!\\)%/.test(tex.slice(tex.lastIndexOf('\n', at - 1) + 1, at)) ? '\n' : ' ') + `\\label{${label}}`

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
  /** A formula needs a name before one can refer to it. */
  also?: Edit
}
export function collectReferences(named: readonly Named[], equations: Equations): Reference[] {
  const out: Reference[] = named.map((x) => ({
    kind: x.kind, label: x.written || x.text, detail: x.written ? x.text : '', pos: x.pos, sign: x.written.replace(/\s*\d.*$/s, ''), text: `[${(x.written || x.text).replace(/[[\]\\]/g, '\\$&')}](#${x.name})`
  }))
  const sign = tr('式', 'Eq.')
  for (const { pos, node, plan, start } of equations.list) {
    const tex = node.textContent
    if (!tex.trim()) continue
    let next = start
    for (const r of plan.rows) {
      const counted = r.own === undefined && !r.silent && (r.counts || r.labels.length > 0 || equations.all && plan.plain)
      const shown = r.own ?? (counted ? `(${next++})` : '')
      // A line of `align*` has none on purpose.
      if (!shown && (!plan.plain || r.silent)) continue
      const known = r.labels.find((l) => equations.labels.get(l)?.pos === pos)
      const label = known ?? freeLabel(equations)
      const at = labelPlace(tex, r)
      out.push({
        kind: 'formula', label: shown ? `${sign} ${shown}` : sign, pos, sign, text: `${sign} \\eqref{${label}}`,
        detail: tex.slice(r.from, r.end).replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60),
        ...(known === undefined && { also: { from: pos + 1 + at, to: pos + 1 + at, text: labelText(tex, at, label) } })
      })
    }
  }
  return out.sort((a, b) => a.pos - b.pos)
}

/** The first or only number in brackets, as formulas are spoken of. */
const BRACKETS = /[(（]\s?\d+(?:[-.]\d+)*\s?[)）]$/
/**
 * Turns numbers written by hand into links, where it is certain what they mean. `left`: how many may mean something else.
 * Each is read again as it would be written, and left alone if that is no link.
 */
export function linkMentions(doc: PMNode, opts: InlineOptions, named: readonly Named[], numbered: readonly Numbered[], equations: Equations, stale: readonly (Stale & { pos: number | null })[] = []): { edits: Edit[]; count: number; left: number } {
  const edits: Edit[] = []
  let [count, left] = [0, 0]
  /** Labels for formulas that had none, by their place. */
  const made = new Map<number, string>()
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
    let edit: Edit
    let reads: (x: InlineNode) => boolean
    if (m.kind === 'formula') {
      const eq = equationAt(equations, to.pos)
      const row = eq?.plan.rows[to.row ?? 0]
      const cut = BRACKETS.exec(words)
      if (!eq || !row || !cut) continue
      let label = row.labels.find((l) => equations.labels.get(l)?.pos === to.pos) ?? made.get(to.pos * 100 + to.row!)
      if (!label) {
        label = freeLabel(equations, new Set(made.values()))
        made.set(to.pos * 100 + to.row!, label)
        const at = labelPlace(eq.node.textContent, row)
        edits.push({ from: to.pos + 1 + at, to: to.pos + 1 + at, text: labelText(eq.node.textContent, at, label) })
      }
      edit = { from: m.from + m.text.search(BRACKETS), to: m.to, text: `\\eqref{${label}}` }
      reads = (x) => x.type === 'ref' && x.value === label
    } else {
      const { name } = named.find((x) => x.kind === to.kind && x.pos === to.pos && x.number === to.number) ?? {}
      if (!name) continue
      edit = { from: m.from, to: m.to, text: `[${words}](#${name})` }
      reads = (x) => x.type === 'link' && x.href === '#' + name
    }
    const start = $at.start()
    const after = raw.slice(0, edit.from - start) + edit.text + raw.slice(edit.to - start)
    const has = (list: InlineNode[]): boolean => list.some((x) => x.from === edit.from - start && x.to === x.from + edit.text.length && reads(x) || has(x.children))
    if (!has(parseInline(after, opts))) continue
    edits.push(edit)
    count++
  }
  return { edits: edits.sort((a, b) => a.from - b.from), count, left }
}
