/**
 * Column widths of tables. A browser shares the width by the length of the content, so one long column
 * presses short ones into several lines while it has room to spare itself. Here each column is promised what its
 * longest cell takes in one line, as far as all of them fit; what remains goes to the long ones. Before that, every
 * column gets room for its longest word, but words are broken rather than make the table wider than the text; the path
 * of a file, for one, is as long as a line. The promise is written as CSS variables, `--w` and `--word` on the cells of the first row,
 * `--fill` and `--words` on that row, which `content.css` turns into `min-width`: the page finds the widths by
 * itself, at any size and in exported files too. Only the first row reads them, and they are not on the figure because
 * every element inherits a variable: with 2000 rows a letter that changed one restyled 34,000 elements, a quarter of a second.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseAttrs, type InlineNode } from './inline'

/** Cells longer than this (in em) are prose, which may wrap: about 16 Chinese characters or 30 letters. */
const PHRASE = 16
/** Words longer than this may be broken: about 17 letters. */
const WORD = 10
/** No column gets narrower than this; a table with very many of them scrolls. */
const FLOOR = 4
/** A picture with a width of its own gets that much, up to this. */
const PICTURE = 60
/** Horizontal padding and border of a cell in content.css, in pixels. */
const CELL_EDGE = 27

const FULL = /[\u1100-\u115f\u2014\u2018-\u201f\u2026\u2460-\u24ff\u2600-\u27bf\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/
/** Roughly the width of text in em. Rather too much than too little: a little spare room does not show, a wrapped character does. */
const letterWidth = (c: string): number => (c.length > 1 || FULL.test(c) ? 1 : /[ijlIt.,:;'|!()[\] ]/.test(c) ? 0.34 : /[mwMW@%]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.7 : 0.58)
export function textWidth(s: string): number {
  let w = 0
  let before = 0
  for (const c of s) {
    const now = letterWidth(c)
    // Browsers leave a gap between Chinese characters and letters.
    w += now + (before && c !== ' ' && (now === 1) !== (before === 1) ? 0.13 : 0)
    before = c === ' ' ? 0 : now
  }
  return w
}

const codeWidth = (c: string): number => (FULL.test(c) ? 0.95 : 0.57)

/** Width of the longest line of a cell, as it shows with its markers hidden, and of its longest word. */
export function cellWidth(text: string, nodes: InlineNode[]): { line: number; word: number } {
  let longest = 0
  let line = 0
  let word = 0
  let longestWord = 0
  /** Lines can end at spaces, after hyphens and between Chinese characters. */
  const words = (s: string, width: (c: string) => number, scale: number): void => {
    for (const c of s) {
      const ends = c === ' ' || FULL.test(c)
      word = ends ? 0 : word + width(c) * scale
      longestWord = Math.max(longestWord, word)
      if (c === '-') word = 0
    }
  }
  const plain = (s: string, scale: number): void => { line += textWidth(s) * scale; words(s, letterWidth, scale) }
  const run = (list: InlineNode[], from: number, to: number, scale: number): void => {
    let pos = from
    for (const x of list) {
      plain(text.slice(pos, x.from), scale)
      pos = x.to
      const inner = text.slice(x.openEnd, x.closeStart)
      switch (x.type) {
        case 'emoji': case 'entity': line += textWidth(x.value ?? '') * scale * 1.3; break
        case 'code':
          line += [...inner].reduce((w, c) => w + codeWidth(c), 0.8) * scale
          // With its edges, which stay with the first and the last word.
          word += 0.4 * scale
          words(inner, codeWidth, scale)
          word += 0.4 * scale
          longestWord = Math.max(longestWord, word)
          break
        // The commands of a formula stand for one sign each.
        case 'math': {
          const w = textWidth(inner.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_$\\\s]/g, '')) * 1.25
          line += w
          longestWord = Math.max(longestWord, w)
          word = 0
          break
        }
        case 'footnote': line += 0.8; break
        case 'break': longest = Math.max(longest, line); line = word = 0; break
        case 'htmltag': if (x.value === 'br') { longest = Math.max(longest, line); line = word = 0 } break
        // An image makes room for itself.
        case 'comment': case 'image': break
        default: run(x.children, x.openEnd, x.closeStart, x.type === 'strong' ? scale * 1.07 : scale)
      }
    }
    plain(text.slice(pos, to), scale)
  }
  run(nodes, 0, text.length, 1)
  return { line: Math.max(longest, line), word: longestWord }
}

/** Width of the widest image that has one in pixels. Without a size an image fits itself into its column. */
function pictureWidth(nodes: InlineNode[]): number {
  return Math.max(0, ...nodes.map((x) => (x.type === 'htmltag' && x.value === 'img' ? (Number(/^\s*([\d.]+)(?:px)?\s*$/.exec(parseAttrs(x.attrs).width ?? '')?.[1]) || 0) / 16 : pictureWidth(x.children))))
}

/** A number with a sign, a currency and a unit, as far as there are any. */
const NUMBER = /^([+\-−±~≈<>≤≥]?\s*[¥￥$€£]?\s*(?:\d{1,3}(?:[, ]\d{3})+|\d+))(\.\d+)?\s*(%|‰|[a-zA-Zµμ°℃℉Ω%/²³]{0,6})$/
const numbers = new WeakMap<PMNode, { tree: InlineNode[]; found: { places: string; unit: string } | null }>()
/** The part of a cell behind the decimal point, if there is nothing but a number in it. */
function numberIn(node: PMNode, tree: InlineNode[]): { places: string; unit: string } | null {
  let hit = numbers.get(node)
  if (hit?.tree !== tree) {
    const other = (list: InlineNode[]): boolean => list.some((x) => x.type === 'math' || x.type === 'code' || x.type === 'image' || x.type === 'sub' || x.type === 'sup' || other(x.children))
    const m = node.childCount && !other(tree) ? NUMBER.exec(inlineText(node.textContent, tree).trim()) : null
    numbers.set(node, hit = { tree, found: m && { places: m[2] ?? '', unit: m[3] } })
  }
  return hit!.found
}
/**
 * The numbers of a column that is aligned to the right meet at the decimal point. For that each cell is followed by the
 * places it lacks, which are not seen (content.css). By column and row, without the head; undefined where nothing is done.
 */
export function decimalTails(table: PMNode, tree: (cell: PMNode) => InlineNode[]): (string | undefined)[][] {
  const out: (string | undefined)[][] = []
  table.child(0).forEach((head, _o, i) => {
    out[i] = []
    if (head.attrs.align !== 'right') return
    const column = table.children.slice(1).map((row) => { const node = row.maybeChild(i)?.child(0); return node ? numberIn(node, tree(node)) : null })
    const found = column.filter((x) => x !== null)
    const most = found.reduce((a, x) => (x.places.length > a.length ? x.places : a), '')
    // Different units would move the numbers, and a few numbers between words are no column of numbers.
    if (!most || found.length < 2 || found.length < .6 * column.filter((_x, r) => table.child(r + 1).maybeChild(i)?.textContent.trim()).length) return
    if (found.every((x) => x.places.length === most.length) || found.some((x) => x.unit !== found[0].unit)) return
    out[i] = column.map((x) => (x ? (x.places ? '' : '.') + '0'.repeat(most.length - Math.max(1, x.places.length)) : undefined))
  })
  return out
}

const cells = new WeakMap<PMNode, { tree: InlineNode[]; line: number; word: number; picture: number }>()

/** The variables for a table and those for each of its columns, as CSS. `more`: what a cell shows besides its text. */
export function columnStyles(table: PMNode, tree: (cell: PMNode) => InlineNode[], more?: (cell: PMNode) => string): { row: string; columns: string[]; tails: (string | undefined)[][] } {
  const need: number[] = []
  const longest: number[] = []
  const tails = decimalTails(table, tree)
  table.forEach((row, _o, r) => row.forEach((cell, _p, i) => {
    const node = cell.child(0)
    const t = tree(node)
    let hit = cells.get(node)
    if (hit?.tree !== t) cells.set(node, hit = { tree: t, ...cellWidth(node.textContent, t), picture: pictureWidth(t) })
    // What a cell shows besides its own text stands right behind it, within its words.
    const extra = (more ? textWidth(more(node)) : 0) + textWidth(r && tails[i]?.[r - 1] || '')
    if (extra) hit = { ...hit, line: hit.line + extra, word: hit.word + extra }
    // The first row is bold.
    const scale = r ? 1 : 1.07
    need[i] = Math.max(need[i] ?? 0, Math.min(PHRASE, hit.line * scale + 0.2), Math.min(PICTURE, hit.picture))
    const word = hit.word * scale + 0.2
    longest[i] = Math.max(longest[i] ?? FLOOR, word > WORD ? 0 : word)
  }))
  const round = (w: number) => Math.ceil(w * 10) / 10
  const em = need.map((w) => round(Math.max(1, w)))
  const least = em.map((w, i) => Math.min(w, round(longest[i])))
  const rest = `100cqw - ${CELL_EDGE * em.length + 2}px`
  /**
   * The level up to which the columns are served, each from its `low` to its `high`, when they share the width. It
   * rises with the width of the table: from one of these widths to the next, the room that is added goes in equal parts
   * to the columns that still want more.
   */
  const share = (low: number[], high: number[], start: (level: number, taken: number) => string): string => {
    const steps = [...new Set([...low, ...high])].sort((x, y) => x - y)
    const taken = (level: number) => high.reduce((sum, h, i) => sum + Math.min(h, Math.max(low[i], level)), 0)
    return `calc(${[start(steps[0], taken(steps[0])), ...steps.slice(1).map((to, k) => {
      const from = steps[k]
      const open = high.filter((h, i) => low[i] <= from && h > from).length
      return `clamp(0px,(${rest} - ${taken(from).toFixed(1)}em)${open ? '/' + open : '*999'},${(to - from).toFixed(1)}em)`
    })].join(' + ')})`
  }
  const floor = em.map((w) => Math.min(w, FLOOR))
  // First every column gets the least it can do with, then room for its words, and only when all have that, for its lines.
  // Where not even the least fits, paper takes equal shares; the screen scrolls.
  const words = share(floor, least, (level) => `min(${level}em,(${rest})/${em.length})`)
  const fill = share(least, em, (level, taken) => `clamp(0px,(${rest} - ${taken.toFixed(1)}em)*999,${level}em)`)
  return { row: `--words:${words};--fill:${fill}`, columns: em.map((w, i) => `--w:${w}em;--word:${least[i]}em`), tails }
}
