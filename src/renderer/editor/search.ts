/**
 * Finding in the document. Does what the plugin and the commands of `prosemirror-search` do, whose query it uses, but
 * looks at every block once and remembers what it found there. The library goes through the blocks from the start for
 * each match, and does so for all matches again at every move of the caret.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { SearchQuery, type SearchResult } from 'prosemirror-search'
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { eachBlock } from './block-decorations'

/** What was found in a top-level block; positions count from its inside. */
interface InBlock { found: SearchResult[]; set: DecorationSet }
interface Search { query: SearchQuery; blocks: WeakMap<PMNode, InBlock>; deco: DecorationSet }

const key = new PluginKey<Search>('find')

const mark = (r: SearchResult, active: boolean) => Decoration.inline(r.from, r.to, { class: active ? 'ProseMirror-active-search-match' : 'ProseMirror-search-match' })

const LETTER = /[\p{L}\p{N}\p{M}_]/u
const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]/u
/** Whether a word can begin or end at a place. In "第12页" the 12 is one, in "2021" or "max_1" it is not. */
export function isWordEdge(text: string, at: number): boolean {
  const [before, after] = [[...text.slice(Math.max(0, at - 2), at)].at(-1) ?? '', [...text.slice(at, at + 2)][0] ?? '']
  return !LETTER.test(before) || !LETTER.test(after) || EAST_ASIAN.test(before) !== EAST_ASIAN.test(after)
}
/** In small letters, each of them where it was: `İ` would become two. */
function lower(text: string): string {
  const small = text.toLowerCase()
  return small.length === text.length ? small : text.replace(/./gsu, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c))
}

/** The matches in one text that begins at `start`. */
function matchesIn(text: string, start: number, query: SearchQuery): SearchResult[] {
  const out: SearchResult[] = []
  const words = (from: number, to: number) => !query.wholeWord || isWordEdge(text, from) && isWordEdge(text, to)
  if (query.regexp) {
    const search = new RegExp(query.search, query.caseSensitive ? 'gud' : 'guid')
    for (let m = search.exec(text); m; m = search.exec(text)) {
      const to = m.index + m[0].length
      if (words(m.index, to)) out.push({ from: start + m.index, to: start + to, match: m, matchStart: start })
      else search.lastIndex = m.index + 1
      if (search.lastIndex <= m.index) search.lastIndex = m.index + 1
    }
    return out
  }
  const wanted = query.caseSensitive ? query.search : lower(query.search)
  const content = query.caseSensitive ? text : lower(text)
  for (let at = content.indexOf(wanted); at >= 0;) {
    const to = at + wanted.length
    const fits = words(at, to)
    if (fits) out.push({ from: start + at, to: start + to, match: null, matchStart: start })
    at = content.indexOf(wanted, fits ? to : at + 1)
  }
  return out
}

function inBlock(block: PMNode, { query, blocks }: Pick<Search, 'query' | 'blocks'>): InBlock {
  let known = blocks.get(block)
  if (!known) {
    const found: SearchResult[] = []
    if (block.isTextblock) found.push(...matchesIn(block.textContent, 0, query))
    else block.descendants((node, pos) => { if (node.isTextblock) found.push(...matchesIn(node.textContent, pos + 1, query)); return !node.isTextblock })
    blocks.set(block, known = { found, set: DecorationSet.create(block, found.map((r) => mark(r, false))) })
  }
  return known
}

function draw(state: EditorState, search: Pick<Search, 'query' | 'blocks'>): DecorationSet {
  if (!search.query.valid) return DecorationSet.empty
  const { from, to } = state.selection
  return eachBlock(state.doc, (block, offset) => {
    const { found, set } = inBlock(block, search)
    const active = from > offset && to < offset + block.nodeSize && found.some((r) => r.from + offset + 1 === from && r.to + offset + 1 === to)
    return active ? DecorationSet.create(block, found.map((r) => mark(r, r.from + offset + 1 === from && r.to + offset + 1 === to))) : set
  })
}

export const search = (): Plugin<Search> => new Plugin<Search>({
  key,
  state: {
    init: () => ({ query: new SearchQuery({ search: '' }), blocks: new WeakMap(), deco: DecorationSet.empty }),
    apply(tr, prev, _old, state) {
      const query = tr.getMeta(key) as SearchQuery | undefined
      const next = query ? { query, blocks: new WeakMap<PMNode, InBlock>() } : prev
      return query || tr.docChanged || tr.selectionSet ? { ...next, deco: draw(state, next) } : prev
    }
  },
  props: { decorations: (state) => key.getState(state)!.deco }
})

export const setQuery = (tr: Transaction, query: SearchQuery): Transaction => tr.setMeta(key, query)

export const searching = (state: EditorState): boolean => !!key.getState(state)?.query.valid

/** All matches from the start of the document to its end. */
export function allMatches(state: EditorState): SearchResult[] {
  const now = key.getState(state)
  const out: SearchResult[] = []
  if (now?.query.valid) state.doc.forEach((block, offset) => { for (const r of inBlock(block, now).found) out.push({ ...r, from: r.from + offset + 1, to: r.to + offset + 1, matchStart: r.matchStart + offset + 1 }) })
  return out
}

/** Selects the next match, or the one before; at the end it goes on from the other side. */
export const findMatch = (dir: -1 | 1): Command => (state, dispatch) => {
  const all = allMatches(state)
  const { from, to } = state.selection
  const next = dir > 0 ? all.find((r) => r.from >= to && r.to > from) ?? all[0] : all.findLast((r) => r.to <= from && r.from < to) ?? all.at(-1)
  if (!next) return false
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, next.from, next.to)).scrollIntoView())
  return true
}

/**
 * Replaces the selected match, or all of them, but not in the places `except`. `text` is taken as it is; without it
 * the query's own replacement counts, with its `$1`. `spell`: how a word is written at a place, see `spelling`.
 */
export const replaceMatches = (all: boolean, text?: string, except: { from: number; to: number }[] = [], spell = (_from: number, _to: number, word: string) => word): Command => (state, dispatch) => {
  const { from, to } = state.selection
  const query = key.getState(state)!.query
  const found = allMatches(state).filter((r) => (all || r.from === from && r.to === to) && !except.some((x) => r.from < x.to && r.to > x.from))
  if (!found.length) return false
  const tr = state.tr
  for (const r of found.reverse()) {
    if (text !== undefined) tr.insertText(spell(r.from, r.to, text), r.from, r.to)
    else {
      const parts = query.getReplacements(state, r)
      const now = state.tr
      for (const p of parts.toReversed()) now.replace(p.from, p.to, p.insert)
      const word = now.doc.textBetween(r.from, now.mapping.map(r.to))
      const spelt = spell(r.from, r.to, word)
      if (spelt !== word) tr.insertText(spelt, r.from, r.to)
      else for (const p of parts.reverse()) tr.replace(p.from, p.to, p.insert)
    }
  }
  dispatch?.(tr)
  return true
}
