import type { Node as PMNode } from 'prosemirror-model'
import type { Selection } from 'prosemirror-state'
import { inlineText, parseInline, type InlineOptions } from '../editor/inline'
import { perBlock } from '../editor/per-block'
import { plainParts } from '../editor/plain-text'
import { hasInline } from '../editor/schema'

export interface Stats { words: number; chars: number; charsNoSpace: number; lines: number; paragraphs: number; minutes: number }

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const WORD = /[\p{L}\p{N}]+(?:['’._-][\p{L}\p{N}]+)*/gu

/** Each CJK character counts as a word; everything else is counted in runs. */
export function countText(text: string, wordsPerMinute: number): Stats {
  const cjk = text.match(CJK)?.length ?? 0
  const words = cjk + (text.replace(CJK, ' ').match(WORD)?.length ?? 0)
  const lines = text ? text.split('\n') : []
  return {
    words, chars: [...text.replace(/\n/g, '')].length, charsNoSpace: [...text.replace(/\s/g, '')].length,
    lines: lines.length, paragraphs: lines.filter((l) => l.trim()).length, minutes: words / Math.max(1, wordsPerMinute)
  }
}

type Count = Omit<Stats, 'minutes'>

/** Counts texts that stand in lines of their own. A text without characters is a line, too. */
function countParts(parts: string[]): Count {
  const { minutes: _, ...c } = countText(parts.join('\n'), 1)
  return { ...c, lines: parts.reduce((sum, x) => sum + x.split('\n').length, 0) }
}
const whole = perBlock((block, opts) => countParts(block.isTextblock ? [hasInline(block) ? inlineText(block.textContent, parseInline(block.textContent, opts)) : block.textContent] : plainParts(block, 0, block.content.size, opts)))

/** The words of a top-level block. */
export const wordsOf = (block: PMNode, opts: InlineOptions): number => whole(block, opts).words

function countBetween(doc: PMNode, from: number, to: number, opts: InlineOptions, wpm: number): Stats {
  const sum: Count = { words: 0, chars: 0, charsNoSpace: 0, lines: 0, paragraphs: 0 }
  doc.forEach((block, pos) => {
    const end = pos + block.nodeSize
    if (end <= from || pos >= to) return
    // Only at the ends of a selection there are blocks that are not in it as a whole.
    const c = from <= pos + 1 && to >= end - 1 ? whole(block, opts) : countParts(plainParts(doc, Math.max(from, pos), Math.min(to, end), opts))
    for (const k of Object.keys(sum) as (keyof Count)[]) sum[k] += c[k]
  })
  if (sum.lines === 1 && !sum.chars) sum.lines = 0
  return { ...sum, minutes: sum.words / Math.max(1, wpm) }
}

/** Counts visible text: Markdown markers are left out, as in the rendered document. */
export function docStats(doc: PMNode, selection: Selection | null, opts: InlineOptions, wpm: number): { all: Stats; selection: Stats | null } {
  return {
    all: countBetween(doc, 0, doc.content.size, opts, wpm),
    selection: !selection || selection.empty ? null : countBetween(doc, selection.from, selection.to, opts, wpm)
  }
}
