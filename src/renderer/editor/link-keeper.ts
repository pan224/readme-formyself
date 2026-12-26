/**
 * Keeps links to figures, tables and formulas in step: `[图 2](#探头浸入的深度)` gets another number when a figure is put in
 * before that one, and another address when its caption changes. The numbers of formulas stand in the text, `\tag{2}`, where
 * every program reads them; as long as they count 1, 2, 3 they go on doing so when one is put in, taken out or moved. Unlike a number written by hand (`mention-keeper.ts`) such a
 * link says what it means, so nobody has to be asked. The change belongs to the step that caused it, and goes with it when
 * that is undone. A link whose number was wrong before is left alone; proofreading shows it.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { parseMarkdown } from './parse'
import { equationsOf } from './equation-numbers'
import { linesOf, planOf, tagsOf, type Equations, type Tags } from './equations'
import { collectFigureLinks, figureAt, GONE, numberEdit, saysRight, type Edit, type FigureLink, type Named } from './figure-links'
import type { Heading } from './headings'
import { inlineOptions, type LiveContext } from './live'
import { liveKey, numberingKey } from './live-key'
import type { Origin } from './origin'
import { offsetInBlock } from './source-map'

export interface Places { headings: readonly Heading[]; named: readonly Named[] }
export interface LinkHost {
  /** What links can lead to. */
  places(state: EditorState): Places
  /** `outside`: the text comes from somewhere else, with links of its own. `wait`: they are to follow once `followNow` says so. */
  links(): 'user' | 'outside' | 'wait'
}
interface Bound {
  /** Where the block is that it means. It may have no caption just now, while somebody writes another one. */
  spot: number | null
  /** Which line of a formula. */
  row?: number
  /** Its number was that of the figure, so it goes on being that. */
  right: boolean
  /** What it meant and somebody has cut out, perhaps to put it elsewhere. Another figure of that name would be found meanwhile. */
  lost?: { node: PMNode; right: boolean }
  /** That was a formula, and nothing has been put in its place. The next one gets its number, so the link has to say that it leads nowhere. */
  gone?: boolean
  /** It was this line of a longer formula, which is still there. It counts as gone once the caret has left that. */
  line?: string
}
interface Links extends Places {
  links: readonly FigureLink[]; bound: readonly (Bound | null)[]
  /** All that addresses are compared with, and which of `named` each address was found to be, or -1. */
  names: string; found: Map<string, number>
  /** Where an address leads. */
  at(id: string): Named | null
}
interface Counting extends Tags {
  /** They are to count 1, 2, 3, … */
  kept: boolean
  /** The formula in which somebody is writing a number that another one has: the others make room once the caret has left it. */
  wait: number | null
}
interface Keeping { links: Links; tags: Counting }

const LOST = 'eq-' + GONE

const NOTHING: Links = { links: [], bound: [], headings: [], named: [], names: '', found: new Map(), at: () => null }
const key = new PluginKey<Keeping>('link-keeper')
/** What has been changed in links by such a step, or null. */
export const followed = (tr: Transaction): Edit[] | null => { const m = tr.getMeta(key) as Edit[] | 'now' | undefined; return Array.isArray(m) ? m : null }
export const followNow = (state: EditorState): Transaction => state.tr.setMeta(key, 'now')

// With thousands of formulas and links each of them may cost only one look, or every letter that is typed takes a tenth of a second.
const byPlace = new WeakMap<readonly Named[], Map<number, Named[]>>()
function meantAt({ named }: Places, spot: number, link: FigureLink, row?: number): Named | undefined {
  let places = byPlace.get(named)
  if (!places) byPlace.set(named, places = Map.groupBy(named, (x) => x.pos))
  const there = places.get(spot) ?? []
  if (row !== undefined) return there.find((x) => x.row === row)
  return there.find((x) => x.name === link.id) ?? there.find((x) => x.kind === link.kind) ?? there[0]
}

const blocks = new WeakMap<PMNode, Map<number, PMNode>>()
/** `doc.nodeAt` counts through all blocks before the place. */
function nodeAt(doc: PMNode, pos: number): PMNode | null {
  let all = blocks.get(doc)
  if (!all) {
    blocks.set(doc, all = new Map())
    doc.descendants((x, p) => { all!.set(p, x); return !x.isTextblock && x.type.name !== 'table' })
  }
  return all.get(pos) ?? doc.nodeAt(pos)
}

const placeOf = (to: Named, row = to.row): { spot: number; row?: number } => ({ spot: to.pos, ...(to.kind === 'formula' && { row }) })
const inside = ({ selection: { $head } }: EditorState, pos: number): boolean => $head.depth > 0 && $head.before() === pos
/** The formula that was there before and in which another number has been written, by its place today. `less`: numbers have only been taken out of it. */
function writtenIn(tr: Transaction, old: Equations, now: Equations): { pos: number; less: boolean } | undefined {
  const numbers = (eqs: Equations) => Map.groupBy(linesOf(eqs), (x) => x.pos)
  const [a, b] = [numbers(old), numbers(now)]
  for (const [pos, lines] of a) {
    const at = tr.mapping.mapResult(pos, 1)
    if (at.deletedAfter) continue
    const today = b.get(at.pos) ?? []
    if (today[0]?.node === lines[0].node) continue
    const [then, own] = [lines, today].map((x) => x.map((y) => y.row.own).filter(Boolean))
    if (own.join() !== then.join()) return { pos: at.pos, less: own.length < then.length && own.every((x) => then.includes(x)) }
  }
  return undefined
}
/** The lines of a formula without their numbers. */
const linesIn = (tex: string): string[] => planOf(tex).rows.map((r) => tex.slice(r.from, r.end).replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '').trim())
const bare = new WeakMap<PMNode, string>()
/** Whether two blocks say the same. The number of a formula may have changed since it was cut out. */
function sameBut(a: PMNode | null, b: PMNode): boolean {
  if (!a || a.type !== b.type) return false
  if (a.type.name !== 'math_block') return a.eq(b)
  const [x, y] = [a, b].map((node) => { let s = bare.get(node); if (s === undefined) bare.set(node, s = linesIn(node.textContent).join('\n')); return s })
  return x === y
}
/** Where the line of a formula is in what has become of it, or null if it is gone. */
function rowNow(old: string, now: string, row: number): number | null {
  if (old === now) return row
  const [a, b] = [linesIn(old), linesIn(now)]
  if (a.length === b.length) return row
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  if (row < same) return row
  let tail = 0
  while (tail < a.length - same && tail < b.length - same && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return row >= a.length - tail ? row + b.length - a.length : row < b.length - tail ? row : null
}

/** Whether a formula is among what a change has put in. */
function formulaPutIn(tr: Transaction, named: readonly Named[]): boolean {
  const { maps } = tr.mapping
  const ranges: [number, number][] = []
  maps.forEach((map, i) => { const rest = tr.mapping.slice(i + 1); map.forEach((_a, _b, from, to) => { if (to > from) ranges.push([rest.map(from, -1), rest.map(to, 1)]) }) })
  return named.some((x) => x.kind === 'formula' && ranges.some(([a, b]) => x.pos >= a && x.pos < b))
}

const renumbered = (tags: Counting): Edit[] => (tags.kept && !tags.inOrder && tags.wait === null ? tags.list.flatMap((x, i) => (x.number === String(i + 1) ? [] : [{ from: x.from, to: x.to, text: String(i + 1) }])) : [])
function edits({ links: { links, bound, headings, named, at }, tags }: Keeping, state: EditorState): Edit[] {
  // Two have the same number while somebody is writing it, and nothing to be told apart by.
  if (tags.wait !== null) return []
  return links.flatMap((link, i) => {
    const b = bound[i]
    if (b?.gone) return link.id === LOST || b.line !== undefined && inside(state, b.spot!) ? [] : [{ from: link.at[0], to: link.at[1], text: LOST }, ...(b.right && link.digits ? [{ from: link.digits[0], to: link.digits[1], text: GONE }] : [])]
    const to = b && b.spot !== null && meantAt({ headings, named }, b.spot, link, b.row)
    if (!to) return []
    const same = at(link.id) === to
    return [...(same ? [] : [{ from: link.at[0], to: link.at[1], text: to.name }]), ...(b.right ? numberEdit(link, to) : [])]
  })
}

/** Belongs after the plugins that count. */
export function linkKeeper(ctx: LiveContext, host: LinkHost): Plugin<Keeping> {
  const read = (state: EditorState, bind: (link: FigureLink, to: Named | null, places: Places) => Bound | null, prev = NOTHING): Links => {
    const links = collectFigureLinks(state.doc, inlineOptions(state, ctx))
    if (!links.length) return NOTHING
    const places = host.places(state)
    const { headings, named } = places
    const names = [...headings.map((x) => x.id + ' ' + x.text), '', ...named.map((x) => x.name)].join('\n')
    // An address that leads nowhere is compared with every heading, which is too much for each letter that is typed.
    const found = prev.names === names ? prev.found : new Map<string, number>()
    const at = (id: string): Named | null => {
      let i = found.get(id)
      if (i === undefined) { const to = figureAt(id, headings, named); found.set(id, i = to ? named.indexOf(to) : -1) }
      return named[i] ?? null
    }
    return { ...places, links, names, found, at, bound: links.map((x) => bind(x, at(x.id), places)) }
  }
  const asWritten = (link: FigureLink, to: Named | null): Bound | null => to && { ...placeOf(to), right: saysRight(link, to) }
  const fresh = (state: EditorState): Counting => { const tags = tagsOf(equationsOf(state)); return { ...tags, kept: tags.inOrder, wait: null } }
  const count = (tr: Transaction, prev: Counting, old: EditorState, state: EditorState): Counting => {
    const now = fresh(state)
    if (now.inOrder || !now.plain || host.links() !== 'user' || tr.getMeta('history$') || !prev.kept) return now
    // What was written into a formula that is there already was meant like that. If it is a number of another one, that one makes room.
    const written = followed(tr) || tr.getMeta(numberingKey) ? undefined : writtenIn(tr, equationsOf(old), equationsOf(state))
    if (written === undefined) return { ...now, kept: prev.list.length > 0, wait: null }
    if (written.less) return { ...now, kept: true, wait: written.pos }
    const [own, others] = [now.list.filter((x) => x.pos === written.pos), now.list.filter((x) => x.pos !== written.pos)]
    return others.every((x, i) => x.number === String(i + 1)) && own.some((x) => others.some((y) => y.number === x.number)) ? { ...now, kept: true, wait: written.pos } : now
  }

  const follow = (tr: Transaction, prev: Links, old: EditorState, state: EditorState): Links => {
    if (host.links() === 'outside') return read(state, asWritten)
    const ours = !!followed(tr)
    const steps = !!tr.getMeta('history$')
    const before = new Map(prev.links.map((link, i) => [tr.mapping.map(link.from, 1), { link, bound: prev.bound[i] }]))
    const caret = state.selection.$head.parent
    let one: boolean | undefined
    const placed = ({ named }: Places) => one ??= formulaPutIn(tr, named)
    return read(state, (link, to, places) => {
      const was = before.get(link.from)
      const sameNumber = was?.link.number === link.number
      // Somebody who writes another address means something else. An undo may bring back the name of before, which nothing has yet.
      if (was?.bound && (ours || was.link.id === link.id || steps && !to)) {
        const { spot, right } = was.bound
        const at = spot === null ? null : tr.mapping.mapResult(spot, 1)
        const gone = at?.deletedAfter ? old.doc.nodeAt(spot!) : null
        const lost = was.bound.lost ?? (gone ? { node: gone, right } : undefined)
        const back = lost && (places.named.find((x) => nodeAt(state.doc, x.pos) === lost.node) ?? places.named.find((x) => sameBut(nodeAt(state.doc, x.pos), lost.node)))
        if (back) return { ...placeOf(back, was.bound.row), right: sameNumber ? lost.right : saysRight(link, back) }
        // What an undo leads back to was in order by the names.
        if (at && !at.deletedAfter && !(steps && to)) {
          if (was.bound.line !== undefined) {
            const again = linesIn(nodeAt(state.doc, at.pos)?.textContent ?? '').indexOf(was.bound.line)
            return again < 0 ? { ...was.bound, spot: at.pos } : { spot: at.pos, row: again, right }
          }
          const row = was.bound.row === undefined ? undefined : rowNow(nodeAt(old.doc, spot!)?.textContent ?? '', nodeAt(state.doc, at.pos)?.textContent ?? '', was.bound.row)
          if (row === null) return { spot: at.pos, row: was.bound.row, right, gone: true, line: linesIn(nodeAt(old.doc, spot!)!.textContent)[was.bound.row!] }
          const meant = meantAt(places, at.pos, link, row)
          return { spot: at.pos, row, right: ours || sameNumber || !meant ? right : saysRight(link, meant), lost }
        }
        // One that is written over by another one passes its number on.
        if (was.bound.gone || !steps && was.bound.row !== undefined && at && !placed(places)) return { spot: null, row: was.bound.row, right, lost, gone: true }
        return { ...(to ? placeOf(to) : { spot: null }), right: !!to && (saysRight(link, to) || steps && sameNumber && right), lost }
      }
      if (was?.bound) return asWritten(link, to)
      // It leads somewhere only now: what it means has come back, or it was put in together with other text. One that is being typed is left to the writer.
      return to && { ...placeOf(to), right: saysRight(link, to) || (was ? was.link.id === link.id && sameNumber : state.doc.resolve(link.from).parent !== caret) }
    }, prev)
  }

  return new Plugin<Keeping>({
    key,
    state: {
      init: (_c, state) => ({ links: read(state, asWritten), tags: fresh(state) }),
      apply(tr, before, old, state) {
        if (!tr.docChanged && tr.getMeta(liveKey) !== 'all') {
          const { tags } = before
          return tags.wait !== null && !inside(state, tags.wait) ? { ...before, tags: { ...tags, wait: null } } : before
        }
        return { links: follow(tr, before.links, old, state), tags: tr.docChanged ? count(tr, before.tags, old, state) : fresh(state) }
      }
    },
    appendTransaction(trs, old, state) {
      const left = key.getState(old)!.tags.wait !== null && key.getState(state)!.tags.wait === null
        || key.getState(state)!.links.bound.some((b) => b?.line !== undefined && inside(old, b.spot!) && !inside(state, b.spot!))
      if (host.links() !== 'user' || !left && !trs.some((t) => t.docChanged || t.getMeta(key) === 'now')) return null
      // An undo brings the links back as they were.
      if (trs.some((t) => t.getMeta('history$') || t.getMeta('addToHistory') === false) || trs.some(followed)) return null
      const change = (list: Edit[]) => {
        const { tr } = state
        for (const e of [...list].sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
        return tr.setMeta(key, list)
      }
      const now = key.getState(state)!
      const numbers = renumbered(now.tags)
      // What the links say comes after the numbers of the formulas, and nobody is asked twice.
      const first = change(numbers)
      const back = first.mapping.invert()
      const then = numbers.length ? edits(key.getState(state.applyTransaction(first).state)!, state).map((e) => ({ ...e, from: back.map(e.from), to: back.map(e.to) })) : edits(now, state)
      const list = [...numbers, ...then]
      return list.length ? change(list) : null
    }
  })
}

/** The source of the blocks in which only these places have changed: the rest of it stays as its author has written it. */
export function originFollowed(origin: Origin, before: PMNode, now: PMNode, list: readonly Edit[]): Origin {
  const byBlock = Map.groupBy(list, (e) => before.resolve(e.from).index(0))
  const wanted = new Map([...byBlock].map(([i, es]) => [before.child(i), { i, es }]))
  let changed = false
  const blocks = origin.blocks.map((b) => {
    const x = wanted.get(b.node)
    if (!x) return b
    const start = before.resolve(0).posAtIndex(x.i, 0)
    let { src } = b
    for (const e of [...x.es].sort((p, q) => q.from - p.from)) {
      const at = offsetInBlock(b.node, b.src, e.from - start)
      if (b.src.slice(at, at + e.to - e.from) !== before.textBetween(e.from, e.to)) return b
      src = src.slice(0, at) + e.text + src.slice(at + e.to - e.from)
    }
    const node = now.child(x.i)
    const { doc } = parseMarkdown(src)
    if (doc.childCount !== 1 || !doc.child(0).eq(node)) return b
    changed = true
    return { ...b, node, src, was: b.was ?? { node: b.node, src: b.src } }
  })
  return changed ? { ...origin, blocks, text: blocks.map((b) => b.sep + b.src).join('') + origin.tail } : origin
}
