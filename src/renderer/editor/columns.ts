/**
 * Column widths of tables. A browser shares the width by the length of the content, so one long column
 * presses short ones into several lines while it has room to spare itself. Here each column is promised what its
 * longest cell takes in one line, as far as all of them fit; what remains goes to the long ones. The promise is
 * written as two CSS variables, `--w` on the cells of the first row and `--fill` on the figure, which `content.css`
 * turns into `min-width`: the page finds the widths by itself, at any size and in exported files too.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { parseAttrs, type InlineNode } from './inline'

/** Cells longer than this (in em) are prose, which may wrap: about 16 Chinese characters or 30 letters. */
const PHRASE = 16
/** A picture with a width of its own gets that much, up to this. */
const PICTURE = 60
/** Horizontal padding and border of a cell in content.css, in pixels. */
const CELL_EDGE = 27

const FULL = /[\u1100-\u115f\u2014\u2018-\u201f\u2026\u2460-\u24ff\u2600-\u27bf\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/
/** Roughly the width of text in em. Rather too much than too little: a little spare room does not show, a wrapped character does. */
export function textWidth(s: string): number {
  let w = 0
  let before = 0
  for (const c of s) {
    const now = c.length > 1 || FULL.test(c) ? 1 : /[ijlIt.,:;'|!()[\] ]/.test(c) ? 0.34 : /[mwMW@%]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.7 : 0.58
    // Browsers leave a gap between Chinese characters and letters.
    w += now + (before && c !== ' ' && (now === 1) !== (before === 1) ? 0.13 : 0)
    before = c === ' ' ? 0 : now
  }
  return w
}

/** Width of the longest line of a cell, as it shows with its markers hidden. */
export function cellWidth(text: string, nodes: InlineNode[]): number {
  let longest = 0
  let line = 0
  const run = (list: InlineNode[], from: number, to: number, scale: number): void => {
    let pos = from
    for (const x of list) {
      line += textWidth(text.slice(pos, x.from)) * scale
      pos = x.to
      const inner = text.slice(x.openEnd, x.closeStart)
      switch (x.type) {
        case 'emoji': case 'entity': line += textWidth(x.value ?? '') * scale * 1.3; break
        case 'code': line += [...inner].reduce((w, c) => w + (FULL.test(c) ? 0.95 : 0.57), 0.8) * scale; break
        // The commands of a formula stand for one sign each.
        case 'math': line += textWidth(inner.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_$\\\s]/g, '')) * 1.25; break
        case 'footnote': line += 0.8; break
        case 'break': longest = Math.max(longest, line); line = 0; break
        case 'htmltag': if (x.value === 'br') { longest = Math.max(longest, line); line = 0 } break
        // An image makes room for itself.
        case 'comment': case 'image': break
        default: run(x.children, x.openEnd, x.closeStart, x.type === 'strong' ? scale * 1.07 : scale)
      }
    }
    line += textWidth(text.slice(pos, to)) * scale
  }
  run(nodes, 0, text.length, 1)
  return Math.max(longest, line)
}

/** Width of the widest image that has one in pixels. Without a size an image fits itself into its column. */
function pictureWidth(nodes: InlineNode[]): number {
  return Math.max(0, ...nodes.map((x) => (x.type === 'htmltag' && x.value === 'img' ? (Number(/^\s*([\d.]+)(?:px)?\s*$/.exec(parseAttrs(x.attrs).width ?? '')?.[1]) || 0) / 16 : pictureWidth(x.children))))
}

const cells = new WeakMap<PMNode, { tree: InlineNode[]; width: number; picture: number }>()

/** The values of `--fill` for a table and of `--w` for its columns. */
export function columnStyles(table: PMNode, tree: (cell: PMNode) => InlineNode[]): { fill: string; widths: string[] } {
  const need: number[] = []
  table.forEach((row, _o, r) => row.forEach((cell, _p, i) => {
    const node = cell.child(0)
    const t = tree(node)
    let hit = cells.get(node)
    if (hit?.tree !== t) cells.set(node, hit = { tree: t, width: cellWidth(node.textContent, t), picture: pictureWidth(t) })
    need[i] = Math.max(need[i] ?? 0, Math.min(PHRASE, hit.width * (r ? 1 : 1.07) + 0.2), Math.min(PICTURE, hit.picture))
  }))
  const em = need.map((w) => Math.ceil(Math.max(1, w) * 10) / 10)
  // The level up to which every column can be served when the width does not suffice for all: with the k narrowest
  // served in full, the others share what is left. The right k is the one that gives most.
  const rest = `100cqw - ${CELL_EDGE * em.length + 2}px`
  let served = 0
  const levels = [...em].sort((a, b) => a - b).map((w, k) => {
    const level = `(${rest} - ${served.toFixed(1)}em)/${em.length - k}`
    served += w
    return level
  })
  return { fill: `max(${levels.join(',')})`, widths: em.map((w) => `${w}em`) }
}
