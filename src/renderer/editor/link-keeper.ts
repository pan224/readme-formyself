/**
 * Keeps links to figures, tables and formulas in step: `[图 2](#探头浸入的深度)` gets another number when a figure is put in
 * before that one, and another address when its caption changes. The numbers of formulas stand in the text, `\tag{2}`, where
 * every program reads them; as long as they count 1, 2, 3 they go on doing so when one is put in, taken out or moved. So do
 * those below diagrams (`figures.ts`), together with the pictures, and those above tables. Where chapters count (`chapters.ts`) they are
 * 1-1, 1-2, 2-1, and follow when that changes. Unlike a number written by hand (`mention-keeper.ts`) such a
 * link says what it means, so nobody has to be asked. The change belongs to the step that caused it, and goes with it when
 * that is undone. A link whose number was wrong before is left alone; proofreading shows it.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { parseMarkdown } from './parse'
import { counter, styleOf } from './chapters'
import { equationsOf } from './equation-numbers'
import { figuresIn, isWaiting, tablesIn } from './figure-numbers'
import { wrongNumbers, type Figures } from './figures'
import { linesOf, planOf, tagsOf, type Equations, type Tags } from './equations'
import { collectFigureLinks, figureAt, GONE, numberEdit, saysRight, type Edit, type FigureLink, type Named } from './figure-links'
import type { Heading } from './headings'
import { inlineOptions, type LiveContext } from './live'
import { countKey, liveKey, numberingKey } from './live-key'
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
  /** Where the block is that has the name: a formula, a picture, the title of a table. It may have none just now, while somebody writes another one. */
  spot: number | null
  /** Which line of a formula. */
  row?: number
  /** Its number was that of the figure, so it goes on being that. */
  right: boolean
  /** What it meant and somebody has cut out, perhaps to put it elsewhere. Another figure of that name would be found meanwhile. */
  lost?: { node: PMNode; right: boolean }
  /** That is nowhere now, and another one has its name: the next formula gets its number, a picture of the same caption its address. So the link has to say that it leads nowhere. */
  gone?: boolean
  /** It was this line of a longer formula, which is still there. It counts as gone once the caret has left that. */
  line?: string
}
/** A link that has been cut out with the text around it, and what it means. When that is put in again, it goes on meaning this, whatever has the name by then. */
interface Taken { link: FigureLink; bound: Bound }
interface Links extends Places {
  links: readonly FigureLink[]; bound: readonly (Bound | null)[]
  /** By the steps that took them out, the last one first. */
  taken: readonly (readonly Taken[])[]
  /** All that addresses are compared with, and which of `named` each address was found to be, or -1. */
  names: string; found: Map<string, number>
  /** Where an address leads. */
  at(id: string): Named | null
}
interface Counting extends Tags {
  /** They are to count 1, 2, 3, … */
  kept: boolean
  /** They have just been counted in the other way and are not in order yet. */
  mixed: boolean
  /** The formula in which somebody is writing a number that another one has: the others make room once the caret has left it. */
  wait: number | null
}
interface Keeping { links: Links; tags: Counting; /** The numbers written below diagrams are to be those they have by counting. */ figures: boolean; /** And those above tables. */ tables: boolean }

const LOST = 'eq-' + GONE
/** How a link leads that means nothing any more. */
const nowhere = (link: FigureLink): string => (/^eq-/i.test(link.id) ? LOST : GONE)
const PICTURE = /!\[|<img/i
/** Whether a change has put all of a part there at once, as pasting does and typing does not. */
const brought = (tr: Transaction, from: number, to: number): boolean => tr.mapping.maps.some((map, i) => {
  const rest = tr.mapping.slice(i + 1)
  let all = false
  map.forEach((_a, _b, a, b) => { all ||= rest.map(a, -1) <= from && rest.map(b, 1) >= to })
  return all
})

const NOTHING: Links = { links: [], bound: [], taken: [], headings: [], named: [], names: '', found: new Map(), at: () => null }
const key = new PluginKey<Keeping>('link-keeper')
/** What has been changed in links by such a step, or null. */
export const followed = (tr: Transaction): Edit[] | null => { const m = tr.getMeta(key) as Edit[] | 'now' | undefined; return Array.isArray(m) ? m : null }
export const followNow = (state: EditorState): Transaction => state.tr.setMeta(key, 'now')

/** The block that has its name. What stands beside its title may be moved or exchanged, and the title can be put above another table. */
const carrier = (x: Named): number => x.title ?? x.pos

// With thousands of formulas and links each of them may cost only one look, or every letter that is typed takes a tenth of a second.
const byPlace = new WeakMap<readonly Named[], Map<number, Named[]>>()
function meantAt({ named }: Places, spot: number, link: FigureLink, row?: number): Named | undefined {
  let places = byPlace.get(named)
  if (!places) byPlace.set(named, places = Map.groupBy(named, carrier))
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

const placeOf = (to: Named, row = to.row): Pick<Bound, 'spot' | 'row'> => ({ spot: carrier(to), ...(to.kind === 'formula' && { row }) })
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

const sameCount = (old: EditorState, state: EditorState): boolean => figuresIn(old) === figuresIn(state) && tablesIn(old) === tablesIn(state)
const renumbered = (tags: Counting): Edit[] => (tags.kept && !tags.inOrder && tags.wait === null ? tags.list.flatMap((x) => (x.number === x.due ? [] : [{ from: x.from, to: x.to, text: x.due }])) : [])
function edits({ links: { links, bound, headings, named, at }, tags }: Keeping, state: EditorState): Edit[] {
  // Two have the same number while somebody is writing it, and nothing to be told apart by.
  if (tags.wait !== null || isWaiting(state)) return []
  return links.flatMap((link, i) => {
    const b = bound[i]
    const lost = () => (link.id === nowhere(link) ? [] : [{ from: link.at[0], to: link.at[1], text: nowhere(link) }, ...(b!.right && link.digits ? [{ from: link.digits[0], to: link.digits[1], text: GONE }] : [])])
    if (b?.gone) return b.line !== undefined && inside(state, b.spot!) ? [] : lost()
    const to = b && b.spot !== null && meantAt({ headings, named }, b.spot, link, b.row)
    // It has no name any more, and another one has got it. Whoever is just writing there may be about to give it a new one.
    if (!to) return b && b.spot !== null && at(link.id) && !inside(state, b.spot) ? lost() : []
    const same = at(link.id) === to
    return [...(same ? [] : [{ from: link.at[0], to: link.at[1], text: to.name }]), ...(b.right ? numberEdit(link, to) : [])]
  })
}

/**
 * Where addresses lead. This goes into the state of the plugin, so it must not be made within reach of the state before: a function keeps
 * all that any function beside it uses, and so each state would keep the one before it, back to the first letter that was typed.
 */
const finder = (headings: readonly Heading[], named: readonly Named[], found: Map<string, number>) => (id: string): Named | null => {
  let i = found.get(id)
  if (i === undefined) { const to = figureAt(id, headings, named); found.set(id, i = to ? named.indexOf(to) : -1) }
  return named[i] ?? null
}

/** Belongs after the plugins that count. */
export function linkKeeper(ctx: LiveContext, host: LinkHost): Plugin<Keeping> {
  type Bind = (link: FigureLink, to: Named | null, places: Places) => Bound | null
  const read = (state: EditorState, bind: Bind, prev = NOTHING, taken: readonly (readonly Taken[])[] = [], follow?: (x: Taken, to: Named | null, places: Places) => Bound): Links => {
    const links = collectFigureLinks(state.doc, inlineOptions(state, ctx))
    if (!links.length && !taken.length) return NOTHING
    const places = host.places(state)
    const { headings, named } = places
    const names = [...headings.map((x) => x.id + ' ' + x.text), '', ...named.map((x) => x.name)].join('\n')
    // An address that leads nowhere is compared with every heading, which is too much for each letter that is typed.
    const found = prev.names === names ? prev.found : new Map<string, number>()
    const at = finder(headings, named, found)
    return { ...places, links, names, found, at, bound: links.map((x) => bind(x, at(x.id), places)), taken: taken.map((list) => list.map((x) => ({ link: x.link, bound: follow!(x, at(x.link.id), places) }))) }
  }
  const asWritten = (link: FigureLink, to: Named | null): Bound | null => to && { ...placeOf(to), right: saysRight(link, to) }
  const fresh = (state: EditorState, mixed = false): Counting => { const tags = tagsOf(equationsOf(state), mixed); return { ...tags, kept: tags.inOrder, wait: null, mixed: mixed && !tags.inOrder } }
  const count = (tr: Transaction, prev: Counting, old: EditorState, state: EditorState): Counting => {
    const restyled = styleOf(old.doc) !== styleOf(state.doc)
    const now = fresh(state, restyled || prev.mixed)
    const chosen = !!tr.getMeta(countKey)
    if (now.inOrder || !now.plain || host.links() !== 'user' || tr.getMeta('history$') || !prev.kept && !chosen) return now
    if (restyled || chosen) return { ...now, kept: true }
    // What was written into a formula that is there already was meant like that. If it is a number of another one, that one makes room.
    const written = followed(tr) || tr.getMeta(numberingKey) ? undefined : writtenIn(tr, equationsOf(old), equationsOf(state))
    if (written === undefined) return { ...now, kept: prev.list.length > 0, wait: null }
    if (written.less) return { ...now, kept: true, wait: written.pos }
    const [own, others] = [now.list.filter((x) => x.pos === written.pos), now.list.filter((x) => x.pos !== written.pos)]
    const due = counter(equationsOf(state).chapters)
    return others.every((x) => x.number === due(x.pos)) && own.some((x) => others.some((y) => y.number === x.number)) ? { ...now, kept: true, wait: written.pos } : now
  }

  const follow = (tr: Transaction, prev: Links, old: EditorState, state: EditorState): Links => {
    if (host.links() === 'outside') return read(state, asWritten)
    const ours = !!followed(tr)
    const steps = !!tr.getMeta('history$')
    const before = new Map(prev.links.map((link, i) => [tr.mapping.map(link.from, 1), { link, bound: prev.bound[i] }]))
    const caret = state.selection.$head.parent
    // What is asked about the document as a whole is found once, and only if a link needs it.
    const once = <T>(find: () => T) => { let found: { it: T } | undefined; return () => (found ??= { it: find() }).it }
    const olds = once(() => { const all = new Set<PMNode>(); old.doc.descendants((x) => { all.add(x); return !x.isTextblock && x.type.name !== 'table' }); return all })
    let places: Places = NOTHING
    const placed = once(() => formulaPutIn(tr, places.named))
    const byNode = once(() => new Map([...places.named].reverse().map((x) => [nodeAt(state.doc, carrier(x)), x])))
    /** Those whose block has come with this step. */
    const come = once(() => places.named.filter((x) => !olds().has(nodeAt(state.doc, carrier(x))!)))

    /** What a link means after this step that meant something before it. */
    const carry = (link: FigureLink, to: Named | null, was: Taken, sameNumber: boolean): Bound => {
      const { spot, right, row: line } = was.bound
      const at = spot === null ? null : tr.mapping.mapResult(spot, 1)
      const out = at?.deletedAfter ? old.doc.nodeAt(spot!) : null
      const lost = was.bound.lost ?? (out ? { node: out, right } : undefined)
      // A number that we write may make the title of another one read like that of the lost one.
      const back = !ours && lost && (byNode().get(lost.node) ?? come().find((x) => sameBut(nodeAt(state.doc, carrier(x)), lost.node)))
      if (back) return { ...placeOf(back, line), right: sameNumber ? lost.right : saysRight(link, back) }
      // What an undo leads back to was in order by the names.
      if (at && !at.deletedAfter && !(steps && to)) {
        const [then, now] = [nodeAt(old.doc, spot!), nodeAt(state.doc, at.pos)]
        if (was.bound.line !== undefined) {
          const again = linesIn(now?.textContent ?? '').indexOf(was.bound.line)
          return again < 0 ? { ...was.bound, spot: at.pos } : { spot: at.pos, row: again, right }
        }
        const row = line === undefined ? undefined : rowNow(then?.textContent ?? '', now?.textContent ?? '', line)
        if (row === null) return { spot: at.pos, row: line, right, gone: true, line: linesIn(then!.textContent)[line!] }
        const meant = meantAt(places, at.pos, link, row)
        // The picture has been cut out of its paragraph, which is still there. What is written into that next is another one.
        if (!meant && !lost && !steps && then !== now && then?.type.name === 'paragraph' && PICTURE.test(then.textContent) && !PICTURE.test(now?.textContent ?? '')) return { spot: null, right, lost: { node: then, right }, ...(to && { gone: true }) }
        // So has the title of a table, but there people write another one for it.
        if (!meant && !lost && !steps && then?.content.size && !now?.content.size) return { spot: at.pos, right, lost: { node: then, right } }
        return { spot: at.pos, row, right: ours || sameNumber || !meant ? right : saysRight(link, meant), lost }
      }
      // One that is written over by another one passes its number on. One that was there already and only gets the name now is no such one.
      const other = line !== undefined ? at && !placed() : at && to && !come().includes(to)
      if (was.bound.gone || !steps && other) return { spot: null, row: line, right, lost, gone: true }
      return { ...(to ? placeOf(to) : { spot: null }), right: !!to && (saysRight(link, to) || steps && sameNumber && right), lost }
    }

    // Links that this step takes out as a whole.
    const cuts: [number, number][] = []
    if (!steps && !ours) tr.mapping.maps.forEach((map, i) => { const back = tr.mapping.slice(0, i).invert(); map.forEach((a, b) => { if (b - a > 4) cuts.push([back.map(a, 1), back.map(b, -1)]) }) })
    const cut = cuts.length ? prev.links.flatMap((link, i): Taken[] => { const bound = prev.bound[i]; return bound && cuts.some(([a, b]) => link.from >= a && link.to <= b) ? [{ link, bound }] : [] }) : []
    const taken = cut.length ? [cut, ...prev.taken.slice(0, 2)] : prev.taken
    const words = (x: FigureLink) => x.id + ' ' + x.text
    const known = once(() => new Map(taken.toReversed().flatMap((list) => list.map((x) => [words(x.link), x]))))

    return read(state, (link, to, all) => {
      places = all
      const again = taken.length && !steps && brought(tr, link.from, link.to) ? known().get(words(link)) : undefined
      const was = again ?? before.get(link.from)
      const sameNumber = was?.link.number === link.number
      // Somebody who writes another address means something else. An undo may bring back the name of before, which nothing has yet.
      if (was?.bound) return ours || was.link.id === link.id || steps && !to ? carry(link, to, was as Taken, sameNumber) : asWritten(link, to)
      // It leads somewhere only now: what it means has come back, or it was put in together with other text. One that is being typed is left to the writer.
      return to && { ...placeOf(to), right: saysRight(link, to) || (was ? was.link.id === link.id && sameNumber : state.doc.resolve(link.from).parent !== caret || brought(tr, link.from, link.to)) }
    }, prev, taken, (x, to, all) => { places = all; return carry(x.link, to, x, true) })
  }

  return new Plugin<Keeping>({
    key,
    state: {
      init: (_c, state) => ({ links: read(state, asWritten), tags: fresh(state), figures: figuresIn(state).inOrder, tables: tablesIn(state).inOrder }),
      apply(tr, before, old, state) {
        const all = tr.getMeta(liveKey) === 'all'
        const left = before.tags.wait !== null && !inside(state, before.tags.wait) ? { ...before.tags, wait: null } : before.tags
        if (!tr.docChanged && !all && sameCount(old, state)) return left === before.tags ? before : { ...before, tags: left }
        const chosen = !!tr.getMeta(countKey)
        // A line whose diagram is gone may go as well, and then they count on.
        const keeps = ({ inOrder, plain }: Figures, was: boolean) => inOrder || (was || chosen) && host.links() === 'user' && (!plain || !tr.getMeta('history$'))
        return {
          links: follow(tr, before.links, old, state), tags: tr.docChanged ? count(tr, before.tags, old, state) : all ? fresh(state) : left,
          figures: keeps(figuresIn(state), before.figures), tables: keeps(tablesIn(state), before.tables)
        }
      }
    },
    appendTransaction(trs, old, state) {
      const { links } = key.getState(state)!
      const left = key.getState(old)!.tags.wait !== null && key.getState(state)!.tags.wait === null
        // A line that is gone, or something that has no name now, says so once the caret is elsewhere.
        || links.bound.some((b, i) => b && b.spot !== null && inside(old, b.spot) && !inside(state, b.spot) && (b.line !== undefined || !meantAt(links, b.spot, links.links[i], b.row)))
      if (host.links() !== 'user' || !left && sameCount(old, state) && !trs.some((t) => t.docChanged || t.getMeta(key) === 'now')) return null
      // An undo brings the links back as they were.
      if (trs.some((t) => t.getMeta('history$') || t.getMeta('addToHistory') === false) || trs.some(followed)) return null
      const change = (list: Edit[]) => {
        const { tr } = state
        for (const e of [...list].sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
        return tr.setMeta(key, list)
      }
      const now = key.getState(state)!
      const written = isWaiting(state) ? [] : [...(now.figures ? wrongNumbers(figuresIn(state)) : []), ...(now.tables ? wrongNumbers(tablesIn(state)) : [])]
      const numbers = [...renumbered(now.tags), ...written.map(({ from, to, text }) => ({ from, to, text }))]
      // What the links say comes after the numbers of formulas and figures, and nobody is asked twice.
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
