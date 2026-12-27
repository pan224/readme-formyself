/**
 * Remembers what the numbers in a text meant when figures or formulas before theirs were put in or taken out: 图 3 in a
 * sentence is written by hand, but the number below a picture is counted. Works only when the counting has changed, with
 * the document of before, in which every number was still right.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { equationsOf } from './equation-numbers'
import { linesOf, withoutBrackets } from './equations'
import { figuresIn, numbersShown, tablesIn } from './figure-numbers'
import { inlineOptions, type LiveContext } from './live'
import { liveKey } from './live-key'
import { followed } from './link-keeper'
import { collectMentions, type NumberedKind, type Stale } from './mentions'

interface Counted { kind: NumberedKind; number: string; pos: number; row: number; /** It stands in no text. */ auto?: boolean }
interface Kept extends Stale {
  /** What is meant: where it is now, or null. */
  pos: number | null
  row: number
  /** Where it stood if it is no longer counted but its block is still there, as while somebody writes beside a picture. */
  spot: number | null
  /** How it read, by which it is known again when it comes back. */
  words: string
  /** Its number is still right, but for the moment another one has the same, as while somebody writes a `\tag`. Nobody hears of it. */
  quiet?: boolean
}
interface Keeping {
  list: Kept[]
  /** Goes up whenever somebody should hear of it. */
  news: number
  /** What was to be done in documents that an undo may bring back. */
  past: { doc: PMNode; list: Kept[] }[]
}
const PAST = 20

const key = new PluginKey<Keeping>('mention-keeper')
export const staleMentions = (state: EditorState): readonly Kept[] => loud(key.getState(state)?.list ?? [])
const loud = (list: Kept[]) => (list.some((x) => x.quiet) ? list.filter((x) => !x.quiet) : list)

function countedIn(state: EditorState): Counted[] {
  return [
    // Those written below a diagram, or with `\tag`, as well: `link-keeper.ts` keeps them in order.
    ...figuresIn(state).list.flatMap(({ pos, number, line }): Counted[] => (line ? line.says && [line.says.number] : numbersShown(state) ? [number!] : [])?.map((x) => ({ kind: 'figure', number: x, pos, row: 0, auto: !line })) ?? []),
    ...tablesIn(state).list.flatMap(({ pos, line }): Counted[] => (line?.says ? [{ kind: 'table', number: line.says.number, pos, row: 0 }] : [])),
    ...linesOf(equationsOf(state)).flatMap(({ pos, index, shown, counted }): Counted[] => (shown ? [{ kind: 'formula', number: withoutBrackets(shown), pos, row: index, auto: counted }] : []))
  ]
}
const wordsAt = (doc: PMNode, pos: number) => doc.nodeAt(pos)?.textContent ?? ''
const textAt = (doc: PMNode, from: number, to: number) => (from < to && to <= doc.content.size ? doc.textBetween(from, to, '\n') : '')

/** Belongs after the plugins that count. `tell`: so many places have to follow now, and so many more may have to. */
export function mentionKeeper(ctx: LiveContext, tell: (count: number, loose: number) => void): Plugin<Keeping> {
  const next = (tr: Transaction, prev: Keeping, old: EditorState, state: EditorState): Kept[] => {
    const [before, now] = [countedIn(old), countedIn(state)]
    const { mapping } = tr
    /** Where a place in the text is now, if it still reads the same. */
    const follow = (x: { from: number; to: number; text: string }) => {
      const [from, to] = [mapping.map(x.from, 1), mapping.map(x.to, -1)]
      return textAt(state.doc, from, to) === x.text ? { from, to } : null
    }
    const place = (pos: number | null) => { const at = pos === null ? null : mapping.mapResult(pos, 1); return at && !at.deletedAfter ? at.pos : null }
    // Another chapter, or another way to count.
    const anew = before.length === now.length && before.some((x, i) => x.auto && now[i].auto && x.number !== now[i].number)
    // A number that somebody is writing says nothing yet.
    const renumbered = before.length !== now.length || before.some((x, i) => x.number !== now[i].number)
    if (!(followed(tr) && renumbered) && !anew && before.length === now.length && before.every((x, i) => x.kind === now[i].kind && place(x.pos) === now[i].pos && x.row === now[i].row)) {
      const list = prev.list.flatMap((x): Kept[] => { const at = follow(x); return at ? [{ ...x, ...at, pos: place(x.pos), spot: place(x.spot) }] : [] })
      // Unless it is that of another one, too: from here on nobody could tell which of them a sentence means.
      const twice = now.filter((x, i) => x.number !== before[i].number && now.some((y) => y !== x && y.kind === x.kind && y.number === x.number))
      if (!twice.length) return list
      return [...list, ...collectMentions(old.doc, inlineOptions(old, ctx)).flatMap((m): Kept[] => {
        if (m.foreign || !twice.some((x) => x.kind === m.kind && x.number === m.number) || prev.list.some((x) => x.from === m.from && x.to === m.to)) return []
        const means = before.findIndex((x) => x.kind === m.kind && x.number === m.number)
        const text = textAt(old.doc, m.from, m.to)
        const at = follow({ from: m.from, to: m.to, text })
        return at && now[means]?.number === m.number ? [{ ...at, text, kind: m.kind, loose: m.loose, now: m.number, pos: now[means].pos, row: now[means].row, spot: null, words: '', quiet: true }] : []
      })]
    }

    // Which of today's is which of those before: by its place, or, when it was moved or comes back, by what it reads.
    const taken = new Set<Counted>()
    const claim = (x: Counted | undefined) => { if (x) taken.add(x); return x }
    const spotOf = (kind: NumberedKind, row: number, pos: number) => `${kind} ${row} ${pos}`
    const bySpot = new Map(now.map((x) => [spotOf(x.kind, x.row, x.pos), x]))
    const stands = (x: { kind: NumberedKind; row: number }, pos: number | null) => { const y = pos === null ? undefined : bySpot.get(spotOf(x.kind, x.row, pos)); return y && !taken.has(y) ? claim(y) : undefined }
    const reads = (x: { kind: NumberedKind; row: number }, words: string) => claim(now.find((y) => !taken.has(y) && y.kind === x.kind && y.row === x.row && wordsAt(state.doc, y.pos) === words))
    const heirs = new Map<Counted, Counted | undefined>(before.map((x) => [x, stands(x, place(x.pos))]))
    // Some that were gone already may be back as well.
    const lost = new Map<string, Counted | undefined>()
    const nameOf = (x: Kept) => `${x.kind} ${x.row} ${x.spot} ${x.words}`
    for (const x of prev.list) if (x.pos === null && !lost.has(nameOf(x))) lost.set(nameOf(x), stands(x, place(x.spot)))
    for (const [x, heir] of heirs) if (!heir) heirs.set(x, reads(x, wordsAt(old.doc, x.pos)))
    for (const x of prev.list) if (x.pos === null && !lost.get(nameOf(x))) lost.set(nameOf(x), reads(x, x.words))

    return collectMentions(old.doc, inlineOptions(old, ctx)).flatMap((m): Kept[] => {
      const known = prev.list.find((x) => x.from === m.from && x.to === m.to)
      if (m.foreign && !known) return []
      const text = textAt(old.doc, m.from, m.to)
      const at = follow({ from: m.from, to: m.to, text })
      if (!at) return []
      const was = known ? before.find((x) => x.kind === known.kind && x.pos === known.pos && x.row === known.row) : before.find((x) => x.kind === m.kind && x.number === m.number)
      if (!was && !known) return []
      const heir = was ? heirs.get(was) : lost.get(nameOf(known!))
      const quiet = heir?.number === m.number
      if (quiet && !now.some((x) => x !== heir && x.kind === m.kind && x.number === m.number)) return []
      return [{
        ...at, text, kind: m.kind, loose: m.loose, now: heir?.number ?? null, pos: heir?.pos ?? null, row: (was ?? known!).row,
        spot: heir ? null : place(was ? was.pos : known!.spot), words: heir ? '' : was ? wordsAt(old.doc, was.pos) : known!.words, quiet
      }]
    })
  }

  return new Plugin<Keeping>({
    key,
    state: {
      init: () => ({ list: [], news: 0, past: [] }),
      apply(tr, prev, old, state) {
        // Counted in another way since a setting has changed: nothing has been put in.
        if (tr.getMeta(liveKey) === 'all') return prev.list.length ? { ...prev, list: [] } : prev
        // A caption counts once the caret has left it.
        if (!tr.docChanged && figuresIn(old) === figuresIn(state) && tablesIn(old) === tablesIn(state)) return prev
        const steps = !!tr.getMeta('history$')
        // An undo of what has been put right brings the old numbers back, and with them what they mean. A number that nothing had
        // may have fitted a figure for a while; after the undo it has to mean nothing again.
        const list = steps && prev.past.findLast((x) => x.doc.eq(state.doc))?.list || next(tr, prev, old, state)
        const numbers = (s: EditorState) => countedIn(s).map((x) => x.kind + x.number).join()
        const counting = numbers(old) !== numbers(state)
        if (!list.length && !prev.list.length && !counting) return prev
        const { mapping } = tr
        const more = list.some((x) => !x.quiet && x.now !== null && !prev.list.some((y) => y.now === x.now && y.text === x.text && mapping.map(y.from, 1) === x.from))
        const byHand = !steps && tr.getMeta('addToHistory') !== false
        return {
          list, news: prev.news + (more && byHand || !loud(list).length && loud(prev.list).length ? 1 : 0),
          past: counting || list.length < prev.list.length ? [...prev.past, { doc: old.doc, list: prev.list }].slice(-PAST) : prev.past
        }
      }
    },
    view: () => ({
      update: (view, before) => {
        const [a, b] = [key.getState(before), key.getState(view.state)]
        if (a && b && a !== b && a.news !== b.news) tell(...[false, true].map((loose) => loud(b.list).filter((x) => x.now !== null && x.loose === loose).length) as [number, number])
      }
    })
  })
}
