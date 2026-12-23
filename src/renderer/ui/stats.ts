import type { Node as PMNode } from 'prosemirror-model'
import type { Selection } from 'prosemirror-state'
import type { InlineOptions } from '../editor/inline'
import { plainText } from '../editor/clipboard'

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

/** Counts visible text: Markdown markers are left out, as in the rendered document. */
export function docStats(doc: PMNode, selection: Selection | null, opts: InlineOptions, wpm: number): { all: Stats; selection: Stats | null } {
  return {
    all: countText(plainText(doc, 0, doc.content.size, opts), wpm),
    selection: !selection || selection.empty ? null : countText(plainText(doc, selection.from, selection.to, opts), wpm)
  }
}
