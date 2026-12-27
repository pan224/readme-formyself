/**
 * Numbers by chapter: 图 3-2, 表 3-1 and (3-1) instead of 图 7, 表 4 and (5). Whether a document counts like that is said in its
 * front matter, by what its first number looks like: `numbering: 1-1` or `1.1`, and `3-1` for a file that is the third chapter
 * of something. The number of a chapter is the one its heading begins with, or, where they have none, its place among them.
 * Pure, without a browser.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Transform } from 'prosemirror-transform'
import { n, schema } from './schema'

export interface Chapters {
  sep: string
  /** Where each begins, and what the numbers in it begin with. What stands before the first one belongs to that. */
  starts: { pos: number; name: string }[]
}
/** A number by chapter, however it is written. */
export const BY_CHAPTER = /^(\d{1,3}|[A-Z])[-.]([1-9]\d*)$/i

const LINE = /^numbering:[ \t]*(["']?)(\d{1,3}|[A-Z])([-.])1\1[ \t]*(?:#.*)?\r?$/m
/** How the numbers of a document begin, as 1-1, or null if they go through the whole of it. */
export function styleOf(doc: PMNode): string | null {
  const first = doc.firstChild
  const m = first?.type === n.front_matter ? LINE.exec(first.textContent) : null
  return m && `${m[2]}${m[3]}1`
}
/** Changes that line in the front matter, or adds or removes it. */
export function setStyle<T extends Transform>(tr: T, style: string | null): T {
  const first = tr.doc.firstChild
  const info = first?.type === n.front_matter ? first : null
  const old = info?.textContent ?? ''
  const lines = old.trimEnd() ? old.trimEnd().split('\n') : []
  // Others have an entry of that name too (MyST), with lines of its own below. There can be only one, but nobody else's is taken away for nothing.
  const at = lines.findIndex((x) => /^numbering:/.test(x) && (style || LINE.test(x)))
  let end = at + 1
  if (at >= 0) while (end < lines.length && /^[ \t]+\S/.test(lines[end])) end++
  const own = style ? [`numbering: ${style}`] : []
  const text = (at < 0 ? [...lines, ...own] : [...lines.slice(0, at), ...own, ...lines.slice(end)]).join('\n')
  if (text === old.trimEnd()) return tr
  if (!info) tr.insert(0, n.front_matter.create(null, schema.text(text)))
  else if (!text.trim()) tr.delete(0, info.nodeSize)
  else tr.replaceWith(1, 1 + info.content.size, schema.text(text))
  return tr
}

const DIGITS = '一二三四五六七八九'
/** 十二 is 12. */
function fromChinese(s: string): number {
  const digit = (x: string) => DIGITS.indexOf(x) + 1
  const [tens, ones] = s.includes('十') ? s.split('十') : ['', s]
  return (s.includes('十') ? (tens ? digit(tens) : 1) * 10 : 0) + (ones ? digit(ones) : 0)
}
const HAN = `[${DIGITS}十]{1,3}`
const SURE = new RegExp(`^(?:第\\s*(\\d{1,3}|${HAN})\\s*[章节篇部讲课回]|(?:chapter|part)\\s+(\\d{1,3})\\b|(${HAN})\\s*[、.．:：])`, 'i')
const APPENDIX = /^(?:附录\s*([A-Z])?(?![A-Za-z])|appendix(?:\s+([A-Z])\b)?)/i
/** “3 复位”, “3. 复位”, “3.1 读”, but not “3 种方案” or “5 V 供电”. */
const MAYBE = /^(\d{1,2})(?:(?:\.\d+)*[.、．:：)）]?\s+|[、．.:：)）](?=[^\d\s]))(?![个种张条步年月日天次项点分小件位类层级倍]|(?:[kMGmuµn]?(?:[sVAWF]|Hz|bit|B)|dB[mi]?)(?![A-Za-z]))\S/
/** These have no number where the others have one. */
const FRONT = /^(?:中?英?文?摘要|目录|目次|前言|序言?|致谢|谢辞|参考(?:文献|资料)|abstract|contents|preface|foreword|references|bibliography|acknowledge?ments?)$/i

interface Own { name: string; sure: boolean }
function ownNumber(heading: string): Own | null {
  const s = SURE.exec(heading)
  if (s) { const x = s[1] ?? s[2] ?? s[3]; return { name: String(/\d/.test(x) ? Number(x) : fromChinese(x)), sure: true } }
  const m = MAYBE.exec(heading)
  return m && { name: String(Number(m[1])), sure: false }
}
const after = (name: string, by: number): string => (/\d/.test(name) ? String(Number(name) + by) : String.fromCharCode(name.toUpperCase().charCodeAt(0) + by))

/** What the numbers in each chapter begin with, or null for one that has no number and goes on with those before it. */
function namesOf(headings: string[], start: string): (string | null)[] {
  const own = headings.map(ownNumber)
  const maybe = own.flatMap((x) => (x && !x.sure ? [Number(x.name)] : []))
  // One heading that begins with a number is no chapter yet, nor are some that go down.
  const trusted = maybe.length > 1 ? maybe.every((x, i) => !i || x >= maybe[i - 1]) && (maybe[0] <= 1 || maybe.length * 2 >= headings.length) : maybe[0] === 1 || maybe.length === headings.length
  const written = own.some((x) => x && (x.sure || trusted))
  let [count, letter] = [0, 0]
  return headings.map((heading, i) => {
    const appendix = APPENDIX.exec(heading)
    if (appendix) {
      const name = (appendix[1] ?? appendix[2])?.toUpperCase() ?? after('A', letter)
      letter = name.charCodeAt(0) - 64
      return name
    }
    if (written) return own[i] && (own[i]!.sure || trusted) ? own[i]!.name : null
    return FRONT.test(heading) ? null : after(start, count++)
  })
}

const wordsOf = (heading: PMNode): string => heading.textContent.replace(/<[^>]*>|[*`]+/g, '').replace(/^[\s_~=]+|[\s_~=]+$/g, '')
/** The chapters of a document if it had this in its front matter. */
export function chaptersFor(doc: PMNode, style: string | null): Chapters | null {
  if (!style) return null
  const [, start, sep] = /^(\w+)(.)/.exec(style)!
  const headings: { pos: number; level: number; text: string }[] = []
  doc.forEach((block, pos) => {
    const node = block.type === n.aligned && block.childCount === 1 ? block.child(0) : block
    if (node.type === n.heading) headings.push({ pos, level: node.attrs.level, text: wordsOf(node) })
  })
  const tops = headings.filter((x) => x.level === 1)
  // One alone is the title of the text, unless it has a number or the text is a part of something.
  const level = tops.length > 1 || tops.length === 1 && (start !== '1' || ownNumber(tops[0].text) || APPENDIX.test(tops[0].text)) ? 1 : Math.min(...headings.flatMap((x) => (x.level > 1 ? [x.level] : [])), 6)
  const heads = headings.filter((x) => x.level === level)
  const names = namesOf(heads.map((x) => x.text), start)
  const starts = heads.flatMap(({ pos }, i) => (names[i] === null ? [] : [{ pos, name: names[i] }]))
  return { sep, starts: starts.length ? starts : [{ pos: 0, name: start }] }
}
const known = new WeakMap<PMNode, Chapters | null>()
export function chaptersOf(doc: PMNode): Chapters | null {
  let made = known.get(doc)
  if (made === undefined) known.set(doc, made = chaptersFor(doc, styleOf(doc)))
  return made
}

/** What a number at a place begins with: `3-`, or nothing. */
export function prefixAt(chapters: Chapters | null | undefined, pos: number): string {
  if (!chapters) return ''
  const { starts, sep } = chapters
  let [a, b] = [0, starts.length]
  while (a < b) { const mid = (a + b) >> 1; if (starts[mid].pos <= pos) a = mid + 1; else b = mid }
  return starts[Math.max(0, a - 1)].name + sep
}
/** Gives out one number after the other, for places in the order of the document. */
export function counter(chapters: Chapters | null | undefined, base = 0): (pos: number) => string {
  const counts = new Map<string, number>()
  return (pos) => {
    const prefix = prefixAt(chapters, pos)
    const count = (counts.get(prefix) ?? base) + 1
    counts.set(prefix, count)
    return prefix + count
  }
}
