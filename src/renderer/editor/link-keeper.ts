/**
 * Keeps links to figures and tables in step: `[图 2](#探头浸入的深度)` gets another number when a figure is put in before
 * that one, and another address when its caption changes. Unlike a number written by hand (`mention-keeper.ts`) such a
 * link says what it means, so nobody has to be asked. The change belongs to the step that caused it, and goes with it when
 * that is undone. A link whose number was wrong before is left alone; proofreading shows it.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { parseMarkdown } from './parse'
import { collectFigureLinks, figureAt, numberEdit, saysRight, type Edit, type FigureLink, type Named } from './figure-links'
import type { Heading } from './headings'
import { inlineOptions, type LiveContext } from './live'
import { liveKey } from './live-key'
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
  /** Its number was that of the figure, so it goes on being that. */
  right: boolean
  /** What it meant and somebody has cut out, perhaps to put it elsewhere. Another figure of that name would be found meanwhile. */
  lost?: { node: PMNode; right: boolean }
}
interface Keeping extends Places { links: readonly FigureLink[]; bound: readonly (Bound | null)[] }

const NOTHING: Keeping = { links: [], bound: [], headings: [], named: [] }
const key = new PluginKey<Keeping>('link-keeper')
/** What has been changed in links by such a step, or null. */
export const followed = (tr: Transaction): Edit[] | null => { const m = tr.getMeta(key) as Edit[] | 'now' | undefined; return Array.isArray(m) ? m : null }
export const followNow = (state: EditorState): Transaction => state.tr.setMeta(key, 'now')

function meantAt({ named }: Places, spot: number, link: FigureLink): Named | undefined {
  const there = named.filter((x) => x.pos === spot)
  return there.find((x) => x.name === link.id) ?? there.find((x) => x.kind === link.kind) ?? there[0]
}

function edits({ links, bound, headings, named }: Keeping): Edit[] {
  return links.flatMap((link, i) => {
    const b = bound[i]
    const to = b && b.spot !== null && meantAt({ headings, named }, b.spot, link)
    if (!to) return []
    const same = figureAt(link.id, headings, named) === to
    return [...(same ? [] : [{ from: link.at[0], to: link.at[1], text: to.name }]), ...(b.right ? numberEdit(link, to) : [])]
  })
}

/** Belongs after the plugins that count. */
export function linkKeeper(ctx: LiveContext, host: LinkHost): Plugin<Keeping> {
  const read = (state: EditorState, bind: (link: FigureLink, to: Named | null, places: Places) => Bound | null): Keeping => {
    const links = collectFigureLinks(state.doc, inlineOptions(state, ctx))
    if (!links.length) return NOTHING
    const places = host.places(state)
    return { ...places, links, bound: links.map((x) => bind(x, figureAt(x.id, places.headings, places.named), places)) }
  }
  const asWritten = (link: FigureLink, to: Named | null): Bound | null => to && { spot: to.pos, right: saysRight(link, to) }

  return new Plugin<Keeping>({
    key,
    state: {
      init: (_c, state) => read(state, asWritten),
      apply(tr, prev, old, state) {
        if (!tr.docChanged && tr.getMeta(liveKey) !== 'all') return prev
        if (host.links() === 'outside') return read(state, asWritten)
        const ours = !!followed(tr)
        const steps = !!tr.getMeta('history$')
        const before = new Map(prev.links.map((link, i) => [tr.mapping.map(link.from, 1), { link, bound: prev.bound[i] }]))
        const caret = state.selection.$head.parent
        return read(state, (link, to, places) => {
          const was = before.get(link.from)
          const sameNumber = was?.link.number === link.number
          // Somebody who writes another address means something else. An undo may bring back the name of before, which nothing has yet.
          if (was?.bound && (ours || was.link.id === link.id || steps && !to)) {
            const { spot, right } = was.bound
            const at = spot === null ? null : tr.mapping.mapResult(spot, 1)
            const gone = at?.deletedAfter ? old.doc.nodeAt(spot!) : null
            const lost = was.bound.lost ?? (gone ? { node: gone, right } : undefined)
            const back = lost && (places.named.find((x) => state.doc.nodeAt(x.pos) === lost.node) ?? places.named.find((x) => state.doc.nodeAt(x.pos)?.eq(lost.node)))
            if (back) return { spot: back.pos, right: sameNumber ? lost.right : saysRight(link, back) }
            // What an undo leads back to was in order by the names.
            if (at && !at.deletedAfter && !(steps && to)) {
              const meant = meantAt(places, at.pos, link)
              return { spot: at.pos, right: ours || sameNumber || !meant ? right : saysRight(link, meant), lost }
            }
            return { spot: to && to.pos, right: !!to && (saysRight(link, to) || steps && sameNumber && right), lost }
          }
          if (was?.bound) return asWritten(link, to)
          // It leads somewhere only now: what it means has come back, or it was put in together with other text. One that is being typed is left to the writer.
          return to && { spot: to.pos, right: saysRight(link, to) || (was ? was.link.id === link.id && sameNumber : state.doc.resolve(link.from).parent !== caret) }
        })
      }
    },
    appendTransaction(trs, _old, state) {
      if (host.links() !== 'user' || !trs.some((t) => t.docChanged || t.getMeta(key) === 'now')) return null
      // An undo brings the links back as they were. And there is an end to it, whatever leads to what.
      if (trs.some((t) => t.getMeta('history$') || t.getMeta('addToHistory') === false) || trs.filter(followed).length > 3) return null
      const list = edits(key.getState(state)!)
      if (!list.length) return null
      const { tr } = state
      for (const e of [...list].sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
      return tr.setMeta(key, list)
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
