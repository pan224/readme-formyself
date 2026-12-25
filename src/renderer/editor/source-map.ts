/** Where the text inside a block stands in the block's Markdown, for moving between the page and its source. */
import type { Node as PMNode } from 'prosemirror-model'
import { n } from './schema'

interface Line {
  /** Position in the document, counted from the block's own. */
  pos: number
  text: string
  /** Offset in the block's Markdown. */
  at: number
}

const known = new WeakMap<PMNode, { src: string; lines: Line[] }>()
/** Remembered with the block: a list of links asks once for each of them, and looking takes as long as the list is. */
function lines(block: PMNode, src: string): Line[] {
  let it = known.get(block)
  if (!it || it.src !== src) known.set(block, it = { src, lines: findLines(block, src) })
  return it.lines
}
/** The last line for which `test` is true; it is so for all lines before that one. */
function lastLine(all: Line[], test: (l: Line) => boolean): Line | undefined {
  let [from, to] = [0, all.length]
  while (from < to) { const mid = (from + to) >> 1; if (test(all[mid])) from = mid + 1; else to = mid }
  return all[from - 1]
}

/** The lines of all texts in a block. They stand in the Markdown in the same order and as they are, with markers between them. */
function findLines(block: PMNode, src: string): Line[] {
  const out: Line[] = []
  let cursor = 0
  let missed = 0
  const add = (node: PMNode, start: number) => {
    let offset = 0
    for (const text of node.textContent.split('\n')) {
      const at = text.trim() ? src.indexOf(text, cursor) : -1
      // A line that is written differently is not found; what looks like it much further on is another one.
      if (at >= 0 && src.slice(cursor, at).split('\n').length <= 6 + missed * 2) { out.push({ pos: start + offset, text, at }); cursor = at + text.length; missed = 0 } else missed++
      offset += text.length + 1
    }
  }
  // The words of a tag are no text: `center` in `<div align="center">center</div>`.
  const skip = (node: PMNode) => { const tag = node.type === n.aligned && /<(?:div|p|center)\b[^>]*>/i.exec(src.slice(cursor)); if (tag) cursor += tag.index + tag[0].length }
  skip(block)
  if (block.isTextblock) add(block, 1)
  else block.descendants((node, pos) => { skip(node); if (node.isTextblock) add(node, pos + 2); return !node.isTextblock })
  return out
}

/** Position in a block, counted from the block's own, for an offset in its Markdown. */
export function posInBlock(block: PMNode, src: string, offset: number): number {
  const all = lines(block, src)
  const before = all.findLast((l) => l.at <= offset)
  if (before && offset <= before.at + before.text.length) return before.pos + offset - before.at
  const end = src.indexOf('\n', offset)
  const after = all.find((l) => l.at > offset && (end < 0 || l.at < end))
  if (after) return after.pos
  return before ? before.pos + before.text.length : 1
}

/** The reverse of `posInBlock`. */
export function offsetInBlock(block: PMNode, src: string, pos: number): number {
  const line = lastLine(lines(block, src), (l) => l.pos <= pos)
  return line ? line.at + Math.min(line.text.length, pos - line.pos) : 0
}
