/**
 * Where a text speaks of its own figures, tables and formulas by their numbers, written by hand: “如图 3 所示”, “见表 2”, “由式 (5)”.
 * Finds what is meant, and which of them lead nowhere. Pure, without a browser. Only what is certain counts: numbers of
 * other documents stand in a text as well, and 代表 3 个 is no table.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import { linesOf, withoutBrackets, type Equations } from './equations'
import { parseInline, type InlineNode, type InlineOptions } from './inline'
import { chaptersOf } from './chapters'
import { figuresOf, lineBelow, tablesOf, LONGEST, NUMBER, OWN, PARTS, plainNumber, SENTENCE, TABLE_TITLE, wordsOf, wrongNumbers, type Figures } from './figures'
import { perBlock } from './per-block'
import { context, proseOf, type Issue, type Prose } from './proof'
import { n } from './schema'
import type { Thing } from './things'

export type NumberedKind = 'figure' | 'table' | 'formula'
export interface Mention {
  kind: NumberedKind
  number: string
  /** All of it, and only the number. */
  from: number; to: number
  digits: [number, number]
  text: string
  before: string; after: string
  /** It speaks of another document. */
  foreign: boolean
  /** It may do so. */
  unsure: boolean
  /** The word may be longer: 时序图 3 is figure 3, or the third of its kind. */
  loose: boolean
}
/** Something that has a number. */
export interface Numbered {
  kind: NumberedKind
  number: string
  /** With its word, as 图 3-2, and what it is called besides. */
  written: string
  text: string
  /** Which line of a formula, and its label. */
  row?: number
  label?: string
  pos: number
  /** Where the paragraph is that gives it its number and name, if that is one of its own beside it. */
  title?: number
  /** Counted here, so the number changes with what is put in before it. Otherwise the author has written it. */
  counted: boolean
}

/** Words of which 图, 表 or 式 is only the end. */
export const COMPOUND = /(?:代表|列表|仪表|手表|电表|外表|发表|图表|地图|试图|(?<!注)意图|企图|力图|拼图|版图|贴图|绘图|[形格方模样款仪制版]式|(?:嵌入|分布|响应|交互|沉浸|渐进|启发|声明|命令|开放|封闭|集成|便携|手持|流水线)式)$/
/** Behind these 图 and 表 begin a word: 如图 3, 说明图 3, 通过表 2. */
const LED = /(?:[如见与和及在由从对按将把看参考照查据于是的至到或以即同用给合比跟而则若后前自为示因了出较察析除换掉有像等上下成只也都就还再又过让使被向着得但且并故均详释述证阅读改新加补去说请中]|[说证表标注阐指]明|[对相]应|[上下前后里]面|[本正上下前]文|[本上下前]节|[本上下前]章|[代插放填写计记]入|[误差值数]取|[此这那]时|[理了求]解|[由因据如]此|[类近相]似|注意|绘制|直接|需要|另外|此外|这里|那里|左边|右边)$/
/** Counted things, not numbers: 图 3 张, 表 2 个. */
const COUNTED = '个张幅种次倍行列页年月日天位条项步级层路秒分轮遍组类套份台只块点人款处根支段帧篇'
/** Words that begin like one of them: 图 3 只画了一半, 图 3 根据实测数据. */
const WORDS = '列[出举了]|位[于置]|分[别为成析]|根据|类似|只[有画是给能标]|天线|组成|幅[度值]|点出|层次|级联|步骤|行为|条件|项目|人工|处[理于]|段落|支[持撑]|路[径由]|日志|页面|次[要序]|秒级'
const FIGURE = new RegExp(`(?<![A-Za-z0-9])(附?)([图表])\\s?(${NUMBER})${PARTS}(?![A-Za-z0-9%°℃]|\\s?(?:(?!${WORDS})[${COUNTED}]|小时|毫|微|千|万|[-–~～至到]\\s?\\d))`, 'gu')
const FORMULA = new RegExp(`(?:公式|方程式?|(?<![A-Za-z0-9])式)\\s?[(（]\\s?(${NUMBER})\\s?[)）]`, 'gu')
const ENGLISH = new RegExp(`(?<![A-Za-z])(?:(Figure|Fig\\.|Table)\\s?(${NUMBER})${PARTS}|(?:Equation|Eq\\.)\\s?\\((${NUMBER})\\))(?![A-Za-z0-9%])`, 'g')
const MAYBE = /[图表式程]\s?[(（]?\s?\d|\b(?:Fig|Table|Eq)/
const OTHERS = /《[^》]*》|§|手册|文献|论文|原文|原书|教材|白皮书|那篇|另一篇|该文|该书|书中|\b[Dd]atasheet|\b[Mm]anual|\b[Pp]aper|\bAppendix|\[\d+\]|(?<![A-Za-z])(?:pp?\.?|PG|UG|DS|AN|XAPP|RFC|GB(?:\/T)?|YD\/T|ISO|IEC|IEEE|ITU)[-\s]?\d|(?:标准|规范|协议)(?:文档|文件|正文|文本|附录)?[里中上的]?\s?$/
/** Places in this document as well as in another one: what has such a number here may be meant, but nobody can say that one is missing. */
const MAYBE_OTHERS = /附录|第\s?[\d.]+\s?[节章页]/

const kindOf = (word: string): NumberedKind => (/^(?:图|fig)/i.test(word) ? 'figure' : /^(?:表|table)/i.test(word) ? 'table' : 'formula')

interface Caption { kind: NumberedKind; number: string; written: string; text: string; at: number }
const captionOf = (m: RegExpExecArray, at: number): Caption => ({
  kind: kindOf(m[2]), number: plainNumber(m[1], m[3]), written: `${m[1]}${m[2]} ${m[3]}`, text: wordsOf(m[4]), at
})
interface Found { mentions: Mention[]; /** Numbers at the beginning of a line, as captions have them. */ captions: Caption[] }

function linksOf(nodes: InlineNode[], out: InlineNode[] = []): InlineNode[] {
  for (const x of nodes) { if (x.type === 'link') out.push(x); else linksOf(x.children, out) }
  return out
}

/** All in one top-level block, counted from its start. */
const inBlock = perBlock((block, opts): Found => {
  const out: Found = { mentions: [], captions: [] }
  const look = (node: PMNode, at: number, parent: PMNode | null, next: PMNode | null, before: PMNode | null = null) => {
    if (node.type === n.html_block) {
      // A caption written in HTML. Nothing in it is looked for, but its number is there.
      for (const line of node.textContent.replace(/<[^>]*>/g, '\n').split('\n')) { const m = OWN.exec(line); if (m) out.captions.push(captionOf(m, at)) }
      return
    }
    if (!node.isTextblock || node.type.spec.code || !MAYBE.test(node.textContent)) return
    const raw = node.textContent
    const tree = parseInline(raw, opts)
    const prose = proseOf(raw, tree)
    const links = linksOf(tree)
    const base = at + 1
    const taken = new Set<number>()
    let start = 0
    for (const line of prose.text.split('\n')) {
      // A heading may have a number of its own before it.
      const title = node.type === n.heading ? line.replace(/^\s*\d+(?:\.\d+)*[.、]?\s+/, '') : line
      const m = OWN.exec(title)
      if (m && line.trim().length <= LONGEST && !SENTENCE.test(m[4]) && (parent?.type !== n.list_item || before && lineBelow(before, node, opts))) {
        out.captions.push(captionOf(m, at))
        taken.add(start + line.length - title.length + title.search(/[^\s\ufffc]/))
      }
      start += line.length + 1
    }
    if (headsTable(node, next)) taken.add(prose.text.search(/[^\s\ufffc]/))
    const put = (kind: NumberedKind, number: string, a: number, length: number, digits: number, long: number) => {
      const b = a + length
      if (taken.has(a)) return
      const sign = prose.text[a]
      const led = prose.text.slice(Math.max(0, a - 4), a).replace(/ $/, '')
      if (/[图表式]/.test(sign) && COMPOUND.test(led + sign)) return
      const [from, to] = [prose.at[a], prose.end[b - 1]]
      if (links.some((x) => x.from < to && from < x.to)) return
      // Signs of Markdown within the number: whatever that is.
      for (let i = digits + 1; i < digits + long; i++) if (prose.at[i] !== prose.end[i - 1]) return
      const [before, after] = context(prose, a, b)
      out.mentions.push({
        kind, number, from: base + from, to: base + to, digits: [base + prose.at[digits], base + prose.end[digits + long - 1]], text: prose.text.slice(a, b), before, after,
        loose: /[图表]/.test(sign) && /\p{Script=Han}$/u.test(led) && !LED.test(led), unsure: MAYBE_OTHERS.test(sentenceBefore(prose, a)), foreign: elsewhere(prose, a, b) || links.some((x) => x.to <= from && !x.href?.startsWith('#') && !/[。！？\n；]/.test(raw.slice(x.to, from)))
      })
    }
    for (const m of prose.text.matchAll(FIGURE)) put(m[2] === '图' ? 'figure' : 'table', plainNumber(m[1], m[3]), m.index, m[0].length, m.index + m[0].indexOf(m[3]), m[3].length)
    for (const m of prose.text.matchAll(FORMULA)) put('formula', plainNumber('', m[1]), m.index, m[0].length, m.index + m[0].search(/\d/), m[1].length)
    for (const m of prose.text.matchAll(ENGLISH)) put(kindOf(m[1] ?? 'eq'), plainNumber('', m[2] ?? m[3]), m.index, m[0].length, m.index + m[0].search(/\d/), (m[2] ?? m[3]).length)
  }
  look(block, 0, null, null)
  if (!block.isTextblock) block.descendants((node, pos, parent, i) => { look(node, pos + 1, parent, parent!.maybeChild(i + 1), i ? parent!.child(i - 1) : null); return !node.isTextblock })
  return out
})
/** Whether a paragraph is the title of the table below it, by `things.ts`, however it goes on: “表 1 与实测值的比较”. The number it begins with is that of the table. */
const headsTable = (node: PMNode, next: PMNode | null): boolean => node.type === n.paragraph && next?.type === n.table && TABLE_TITLE.test(node.textContent.replace(/^[\s*_~=]+/, ''))
const isOwn = (doc: PMNode, index: number, m: Mention): boolean => headsTable(doc.child(index), doc.maybeChild(index + 1)) && !/[\p{L}\p{N}]/u.test(doc.child(index).textContent.slice(0, m.from - 1))
const sentenceBefore = ({ text }: Prose, from: number): string => text.slice(Math.max(0, from - 60), from).split(/[。！？\n；]/).at(-1)!
function elsewhere(prose: Prose, from: number, to: number): boolean {
  const { text } = prose
  const before = sentenceBefore(prose, from)
  return OTHERS.test(before) || /^[^。！？\n；]{0,4}[(（]?[^。！？\n；]{0,4}《|^[)）]?[，,]?\s?[(（]?(?:印刷页|PDF|第\s?\d+(?:[-–、]\d+)*\s?页|pp?\.?\s?\d)|^[)）]?【|^ (?:of|in) (?:\[|the )/.test(text.slice(to, to + 16))
}

const shifted = (m: Mention, by: number): Mention => ({ ...m, from: m.from + by, to: m.to + by, digits: [m.digits[0] + by, m.digits[1] + by] })
export function collectMentions(doc: PMNode, opts: InlineOptions): Mention[] {
  const out: Mention[] = []
  doc.forEach((block, offset, index) => { for (const m of inBlock(block, opts).mentions) if (!isOwn(doc, index, m)) out.push(shifted(m, offset)) })
  return out
}
/** Those in the block at a place, for whoever points there. */
export function mentionAt(doc: PMNode, opts: InlineOptions, pos: number): Mention | null {
  const at = doc.resolve(pos)
  if (!at.depth) return null
  const m = inBlock(at.node(1), opts).mentions.find((x) => x.from + at.before(1) <= pos && x.to + at.before(1) >= pos)
  return m && !isOwn(doc, at.index(0), m) ? shifted(m, at.before(1)) : null
}

/** Everything that has a number, in the order of the document. The formulas have one for each line. `every`: also a figure whose number, written by hand, another one has already; a link means it by its name. */
export function collectNumbered(doc: PMNode, opts: InlineOptions, things: readonly Thing[], equations: Equations, every = false): Numbered[] {
  const out: Numbered[] = []
  for (const x of things) {
    if (x.kind !== 'figure' && x.kind !== 'table') continue
    const m = OWN.exec(x.number)
    if (m) out.push({ kind: x.kind, number: plainNumber(m[1], m[3]), written: x.number, text: x.text, pos: x.pos, ...(x.title !== undefined && { title: x.title }), counted: !!x.counted })
  }
  for (const { pos, index, shown, counted, label } of linesOf(equations)) {
    const number = withoutBrackets(shown)
    if (number) out.push({ kind: 'formula', number, written: shown, text: '', row: index, label, pos, counted })
  }
  const known = new Set(out.map((x) => `${x.kind} ${x.number}`))
  const shown = things.filter((x) => x.kind === 'figure' || x.kind === 'table').sort((a, b) => a.pos - b.pos)
  let first = 0
  doc.forEach((block, offset, index) => {
    // From the block before to the one behind. To ask for the block of every figure would count through the document each time.
    const [low, high] = [offset - (doc.maybeChild(index - 1)?.nodeSize ?? 0), offset + block.nodeSize + (doc.maybeChild(index + 1)?.nodeSize ?? 0)]
    while (first < shown.length && shown[first].pos < low) first++
    for (const { kind, number, written, text, at } of inBlock(block, opts).captions) {
      const again = known.has(`${kind} ${number}`)
      if (again && !every) continue
      known.add(`${kind} ${number}`)
      // It belongs to what stands beside it: a picture above it, a table below it.
      const pos = offset + at
      const near: Thing[] = []
      for (let i = first; i < shown.length && shown[i].pos < high; i++) if (shown[i].kind === kind || kind === 'table' && shown[i].kind === 'figure' && shown[i].pos > pos) near.push(shown[i])
      const distance = (x: Thing) => Math.abs(x.pos - pos) + (x.pos > pos === (kind === 'table') ? 0 : 1e6)
      const beside = near.sort((a, b) => distance(a) - distance(b))[0]?.pos
      if (!again || beside !== undefined && !out.some((x) => x.pos === beside)) out.push({ kind, number, written, text, pos: beside ?? pos, ...(beside !== undefined && { title: pos }), counted: false })
    }
  })
  return out.sort((a, b) => a.pos - b.pos)
}
export const findNumbered = (all: readonly Numbered[], { kind, number }: { kind: NumberedKind; number: string }): Numbered | undefined => all.find((x) => x.kind === kind && x.number === number)

const NAMES = (kind: NumberedKind): string => ({ figure: tr('图', 'figure'), table: tr('表', 'table'), formula: tr('公式', 'formula') })[kind]

/** A mention whose number was right until something was put in or taken out before what it means. */
export interface Stale { from: number; to: number; text: string; kind: NumberedKind; /** The number that it has now, or null if it is gone. */ now: string | null; /** See `Mention`. */ loose: boolean }

type Place = Pick<Mention, 'from' | 'to' | 'text' | 'before' | 'after' | 'loose'>
export const numberIssue = (m: Place, more: Pick<Issue, 'edits' | 'now' | 'why'>): Issue => ({ ...(m.loose && { unsure: true }), rule: 'number', from: m.from, to: m.to, text: m.text, before: m.before, after: m.after, id: `number|${m.before.slice(-4)}|${m.text}|${m.after.slice(0, 4)}|${more.now}`, ...more })

/** Numbers below diagrams and above tables that are not the ones they have by counting: they would be there twice, or left out. */
export function captionIssues(doc: PMNode, opts: InlineOptions, figures: Figures = figuresOf(doc, opts), tables: Figures = tablesOf(doc, opts)): Issue[] {
  const byChapter = !!chaptersOf(doc)
  return [...wrongNumbers(figures), ...wrongNumbers(tables)].map(({ from, to, text, figure: { line } }) => {
    const table = line!.says!.table
    const at = line!.pos + 1
    const node = doc.nodeAt(line!.pos)!
    const [raw, prose] = [node.textContent, proseOf(node.textContent, parseInline(node.textContent, opts))]
    const [a, b] = [raw.search(/[^\s*_~]/), to - at]
    const [before, after] = context(prose, 0, prose.end.findLastIndex((x) => x <= b) + 1)
    return numberIssue({ from: at + a, to, text: raw.slice(a, b), before, after, loose: false }, {
      edits: [{ from, to, text }], now: raw.slice(a, from - at) + text,
      why: byChapter ? tr(`按章数过来，这是${table ? '表' : '图'} ${text}`, `Counted by chapter this is ${table ? 'table' : 'figure'} ${text}`) : tr(`从头数过来，这是第 ${text} 张${table ? '表' : '图'}`, `Counted from the beginning this is ${table ? 'table' : 'figure'} ${text}`)
    })
  })
}

/** With the numbers that the figures have once those are put right, so that links and sentences are compared with these. */
export function righted<T extends Numbered>(list: readonly T[], figures: Figures, tables: Figures): readonly T[] {
  const wrong = new Map([...wrongNumbers(figures), ...wrongNumbers(tables)].map((x) => [x.figure.pos, x.text]))
  return wrong.size ? list.map((x) => { const number = x.kind === 'formula' ? undefined : wrong.get(x.pos); return number ? { ...x, number, written: x.written.replace(/(?:[A-Z][-.])?\d+(?:[-.]\d+)*/i, number) } : x }) : list
}

/** What is not right about them. */
export function mentionIssues(doc: PMNode, opts: InlineOptions, numbered: readonly Numbered[], stale: readonly Stale[] = []): Issue[] {
  return collectMentions(doc, opts).flatMap((m): Issue[] => {
    const old = stale.find((x) => x.from === m.from && x.to === m.to)
    const what = NAMES(m.kind)
    if (old) {
      if (old.now === null) return [numberIssue(m, { edits: [], now: m.text, why: tr(`这里说的那${m.kind === 'figure' ? '张图' : m.kind === 'table' ? '张表' : '个公式'}已经不在了`, `The ${what} it speaks of is gone`) })]
      const [a, b] = [m.digits[0] - m.from, m.digits[1] - m.from]
      // Where the number is written with signs of Markdown around it, its place in the text is another one.
      const at = m.text.search(/\d/)
      return [numberIssue(m, { edits: [{ from: m.digits[0], to: m.digits[1], text: old.now }], now: m.text.slice(0, at) + old.now + m.text.slice(at + b - a), why: tr(`这里说的${what}现在是 ${old.now} 号`, `The ${what} it speaks of has number ${old.now} now`) })]
    }
    if (m.foreign || m.unsure || m.loose || findNumbered(numbered, m)) return []
    const own = numbered.filter((x) => x.kind === m.kind).map((x) => x.number)
    // 图 3-2 is known only where the others are written like that, and may be 3 to 2 elsewhere.
    const form = (s: string) => s.replace(/\d+/g, '0')
    const alike = own.filter((x) => form(x) === form(m.number))
    if (!alike.length || alike.length < 2 && m.number.includes('-')) return []
    const most = Math.max(...alike.map(Number))
    // So far beyond the last one it is hardly a figure that was there once.
    if (Number(m.number) > 2 * most + 2) return []
    return [numberIssue(m, {
      edits: [], now: m.text,
      why: Number(m.number) > most ? tr(`本文的${what}只编到 ${most}`, `The ${what}s here end with ${most}`) : tr(`本文没有${what} ${m.number}`, `There is no ${what} ${m.number} here`)
    })]
  })
}
