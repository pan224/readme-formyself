/**
 * Formatting a part of a text: bold and the like, colour and size. Everything here works on plain strings, for the page
 * as well as for source mode. A result is read again before it is used: signs that would not work where they have
 * to stand (`US**$100**`) are written as tags.
 */
import { holdsMarkup, inlineText, nodesAt, parseInline, rangeForTag, wholeRange, type InlineNode, type InlineOptions, type InlineType } from './inline'
import { styleOf, withoutStyle, withStyle } from './tags'

export type StyleProp = 'color' | 'font-size'
/** What a command puts around a text. */
export interface Sign {
  open: string
  close: string
  /** Whether a piece of markup is this formatting already. */
  is(x: InlineNode): boolean
  /** Tag that does the same where the signs cannot. */
  tag?: string
  /** Its content is no Markdown, as in code. */
  solid?: boolean
}
interface Edit { from: number; to: number; put: string }
export interface Rewritten { text: string; edits: Edit[]; from: number; to: number; /** Where a position of the old text is now. */ at(pos: number): number }
export interface Part { text: string; from: number; to: number }

const blank = (c: string | undefined) => !!c && /\s/.test(c)
export function trimmed(text: string, from: number, to: number): { from: number; to: number } {
  while (from < to && blank(text[from])) from++
  while (to > from && blank(text[to - 1])) to--
  return { from, to }
}

/** What of a selection lies in the part that was changed, or all of that if it was only in its markers. */
function shared(from: number, to: number, a: number, b: number): [number, number] {
  const [p, q] = [Math.max(from, a), Math.min(to, b)]
  return p < q || (from === to && p === q) ? [p, q] : from === to ? [Math.min(Math.max(from, a), b), Math.min(Math.max(from, a), b)] : [a, b]
}

/** `from` and `to` are the part that stays selected. */
function rewrite(text: string, list: Edit[], from: number, to: number): Rewritten {
  const edits = list.filter((e) => e.put || e.to > e.from).sort((a, b) => a.from - b.from || a.to - b.to)
  let out = ''
  let pos = 0
  for (const e of edits) { out += text.slice(pos, e.from) + e.put; pos = e.to }
  /** `inner`: what is put in exactly there comes before the position. */
  const map = (p: number, inner: boolean) => {
    let shift = 0
    for (const e of edits) {
      if (e.from > p || (e.from === p && (e.to > p || !inner))) { if (e.from > p) break; continue }
      if (e.to > p) return e.from + shift + e.put.length
      shift += e.put.length - (e.to - e.from)
    }
    return p + shift
  }
  const start = map(from, true)
  return { text: out + text.slice(pos), edits, from: start, to: Math.max(start, map(to, from === to)), at: (p) => map(p, p < to || from === to) }
}

/** Something put in directly behind a single backslash would be escaped by it. */
const safely = (text: string, at: number, put: string): Edit => ({ from: at, to: at, put: /(?<!\\)(?:\\\\)*\\$/.test(text.slice(0, at)) ? '\\' + put : put })

const DELIMITED = new Set<InlineType>(['strong', 'em', 'del', 'mark', 'sub', 'sup'])
/** Writes a piece as a tag, which works beside any letter. The types are named after the tags. */
const asTag = (x: InlineNode | undefined): Edit[] => (x && DELIMITED.has(x.type) ? [{ from: x.from, to: x.openEnd, put: `<${x.type}>` }, { from: x.closeStart, to: x.to, put: `</${x.type}>` }] : [])
/** Bold and italic, which are written with the same sign. */
const starred = (x: InlineNode) => x.type === 'strong' || x.type === 'em'

/** Two pieces that come to touch: of the same kind they become one, and stars beside other stars become tags. */
function seam(left: InlineNode | undefined, right: InlineNode | undefined, tags: boolean): Edit[] {
  if (left && right && left.type === right.type && DELIMITED.has(left.type)) return [{ from: left.closeStart, to: left.to, put: '' }, { from: right.from, to: right.openEnd, put: '' }]
  if (tags) return [...asTag(left), ...asTag(right)]
  return left && right && starred(left) && starred(right) ? asTag(right) : []
}

/** Takes the markers of a piece away; `siblings` are what it stands among. With `tags`, signs that were beside them become tags, which need no such neighbour. */
function unwrap(x: InlineNode, siblings: InlineNode[], tags: boolean): Edit[] {
  const before = siblings.find((y) => y.to === x.from)
  const after = siblings.find((y) => y.from === x.to)
  const [first, last] = [x.children[0], x.children.at(-1)]
  const inside = first && first.from === x.openEnd ? first : undefined
  const end = last && last.to === x.closeStart ? last : undefined
  const edits = [{ from: x.from, to: x.openEnd, put: '' }, { from: x.closeStart, to: x.to, put: '' }, ...seam(before, inside, tags), ...seam(end, after, tags)]
  // One piece that fills all of it stands at both ends.
  return edits.filter((e, i) => edits.findIndex((y) => y.from === e.from && y.to === e.to) === i)
}

/** The list a piece stands in. */
function siblingsOf(tree: InlineNode[], x: InlineNode): InlineNode[] {
  const holder = nodesAt(tree, x.from, x.to).find((y) => y !== x && y.children.includes(x))
  return holder ? holder.children : tree
}

const visible = (text: string, opts: InlineOptions) => inlineText(text, parseInline(text, opts))

// Signs -----------------------------------------------------------------------------------------

/** The pieces that hold for a whole part, the innermost first: those around it, and those inside it that reach from edge to edge. */
export function holding(tree: InlineNode[], text: string, from: number, to: number): InlineNode[] {
  const out = nodesAt(tree, from, to)
  for (let x = out[0]; x && x.from === from && x.to === to && holdsMarkup(x);) {
    ({ from, to } = trimmed(text, x.openEnd, x.closeStart))
    if (from === to) break
    const inner = nodesAt(x.children, from, to)
    out.unshift(...inner)
    x = inner[0]
  }
  return out
}
const holderOf = (tree: InlineNode[], text: string, from: number, to: number, sign: Sign): InlineNode | undefined => holding(tree, text, from, to).find(sign.is)

function putAround(text: string, tree: InlineNode[], from: number, to: number, sign: Sign, tags = false): Rewritten {
  const range = sign.open.startsWith('<') && !sign.solid ? rangeForTag(tree, text, from, to) : wholeRange(tree, from, to)
  let { from: a, to: b } = range
  let list = tree
  // Signs go inside a tag that is selected as a whole.
  for (;;) {
    const x = list.find((y) => holdsMarkup(y) && ((y.openEnd <= a && b <= y.closeStart) || (y.type === 'html' && y.from === a && y.to === b)))
    if (!x) break
    if (x.from === a && x.to === b) {
      const inner = trimmed(text, x.openEnd, x.closeStart)
      if (inner.from === inner.to) break
      a = inner.from; b = inner.to
    }
    list = x.children
  }
  const edits: Edit[] = []
  const clear = (nodes: InlineNode[]) => {
    for (const x of nodes) {
      if (x.to <= a || x.from >= b) continue
      if (sign.is(x)) edits.push(...unwrap(x, nodes, tags))
      clear(x.children)
    }
  }
  clear(list)
  // What has it already beside the part becomes one with it.
  const before = list.find((x) => sign.is(x) && x.to === a)
  const after = list.find((x) => sign.is(x) && x.from === b)
  for (const x of [before, after]) if (x) edits.push({ from: x.from, to: x.openEnd, put: '' }, { from: x.closeStart, to: x.to, put: '' })
  const [start, end] = [before?.from ?? a, after?.to ?? b]
  let { open, close } = sign
  if (open === '`') {
    // Code that holds backticks needs more of them around it.
    const inside = rewrite(text, edits, start, end).text.slice(start)
    const runs = new Set((inside.match(/`+/g) ?? []).map((r) => r.length))
    let k = 1
    while (runs.has(k)) k++
    open = close = '`'.repeat(k)
    if (text[a] === '`') open += ' '
    if (text[b - 1] === '`') close = ' ' + close
  }
  return rewrite(text, [safely(text, start, open), ...edits, safely(text, end, close)], ...shared(from, to, a, b))
}

/** Gives a part of a text a formatting, or takes it away with `on` false. */
function toggle(text: string, opts: InlineOptions, from: number, to: number, sign: Sign, on: boolean): Rewritten {
  const tree = parseInline(text, opts)
  if (!on) {
    const x = holderOf(tree, text, from, to, sign)!
    const words = visible(text, opts)
    const [bare, safe] = [false, true].map((tags) => rewrite(text, unwrap(x, siblingsOf(tree, x), tags), ...shared(from, to, x.openEnd, x.closeStart)))
    return sign.solid || visible(bare.text, opts) === words || visible(safe.text, opts) !== words ? bare : safe
  }
  const works = (r: Rewritten) => nodesAt(parseInline(r.text, opts), r.from, r.to).some(sign.is) && (sign.solid || visible(r.text, opts) === visible(text, opts))
  const tag = sign.tag && { ...sign, open: `<${sign.tag}>`, close: `</${sign.tag}>` }
  const ways = [() => putAround(text, tree, from, to, sign), ...(tag ? [() => putAround(text, tree, from, to, tag)] : []), () => putAround(text, tree, from, to, tag || sign, true)]
  for (const way of ways) { const r = way(); if (works(r)) return r }
  // Of what is in code and comments nothing is known.
  return sign.solid ? ways[0]() : rewrite(text, [], from, to)
}

/** Whether a whole part has a formatting, not counting blanks at its edges. */
export function hasSign({ text, from, to }: Part, opts: InlineOptions, sign: Sign): boolean {
  const r = trimmed(text, from, to)
  return !!holderOf(parseInline(text, opts), text, r.from, r.to, sign)
}

/** Puts signs around every part, or takes them away if all have them. Blanks at the edges stay outside. */
export function toggleParts(parts: Part[], opts: InlineOptions, sign: Sign): Rewritten[] {
  const list = parts.map((p) => {
    const r = trimmed(p.text, p.from, p.to)
    return { ...p, ...r, has: r.from === r.to || hasSign({ ...p, ...r }, opts, sign) }
  })
  const off = list.every((p) => p.has)
  return list.map((p) => (p.from === p.to || p.has !== off ? rewrite(p.text, [], p.from, p.to) : toggle(p.text, opts, p.from, p.to, sign, !off)))
}

/** The same for a caret: the formatting around it goes, or the word it is in gets it, or what is typed next. */
export function toggleAt(text: string, opts: InlineOptions, at: number, sign: Sign, word: { from: number; to: number } | null): Rewritten {
  const tree = parseInline(text, opts)
  const x = nodesAt(tree, at).find(sign.is)
  const keep = (r: Rewritten): Rewritten => { const p = Math.max(r.from, Math.min(r.to, r.at(at))); return { ...r, from: p, to: p } }
  if (x) return keep(toggle(text, opts, at, at, sign, false))
  const { open, close } = sign
  if (text.slice(at - open.length, at) === open && text.slice(at, at + close.length) === close) return rewrite(text, [{ from: at - open.length, to: at + close.length, put: '' }], at, at)
  if (word && word.from < at && at < word.to) return keep(toggle(text, opts, word.from, word.to, sign, true))
  const first = safely(text, at, open)
  return { ...rewrite(text, [{ ...first, put: first.put + close }], at, at), from: at + first.put.length, to: at + first.put.length }
}

/** The words of a part alone. Pictures, notes, formulas and the like are no formatting and stay. */
export function plainPart({ text, from: a, to: b }: Part, opts: InlineOptions): Rewritten {
  const tree = parseInline(text, opts)
  const outer = nodesAt(tree, a, b).at(-1)
  const { from, to } = outer ?? wholeRange(tree, a, b)
  const plain = inlineText(text, tree.filter((x) => x.from >= from && x.to <= to), from, to, true)
  const r = rewrite(text, plain === text.slice(from, to) ? [] : [{ from, to, put: plain }], from, to)
  return { ...r, from, to: from + plain.length }
}

// Colour and size -------------------------------------------------------------------------------

/** Whether an element of the text says something about a property itself. */
export const isStyled = (text: string, x: InlineNode, prop: StyleProp): boolean => x.type === 'html' && styleOf(text.slice(x.from, x.openEnd), prop) !== null

/** A tag that says only what another one says about a property. */
function tagFor(tag: string, prop: StyleProp): [string, string] {
  const value = styleOf(tag, prop)!
  return styleOf(tag.replace(/^<font\b/i, '<span'), prop) === null ? [`<font ${prop === 'color' ? 'color' : 'size'}="${value}">`, '</font>'] : [`<span style="${prop}:${value}">`, '</span>']
}

/**
 * Gives a part of a text a colour or size, or takes it away with null. Tags that say nothing any more go, and what
 * says the same thing is never put inside one another: sizes would multiply.
 */
export function restyle(text: string, opts: InlineOptions, first: number, last: number, prop: StyleProp, value: string | null): Rewritten {
  const tree = parseInline(text, opts)
  let { from, to } = trimmed(text, first, last)
  const [selFrom, selTo] = [from, to]
  if (from < to) ({ from, to } = rangeForTag(tree, text, from, to))
  for (;;) {
    const [bare, safe] = [false, true].map((tags) => restylePart(text, tree, from, to, prop, value, selFrom, selTo, tags))
    const words = visible(text, opts)
    if (visible(bare.text, opts) === words) return bare
    if (visible(safe.text, opts) === words) return safe
    // A piece of what is bold cannot be split off everywhere; then it is all of it.
    const x = nodesAt(tree, from, to).find((y) => holdsMarkup(y) && y.type !== 'html' && (y.from < from || y.to > to))
    // Rather nothing than a text in pieces.
    if (!x) return rewrite(text, [], selFrom, selTo)
    from = x.from; to = x.to
  }
}

/** The same for a caret, which stays at its letter: the styled words around it, or else the word it is in. */
export function restyleAt(text: string, opts: InlineOptions, at: number, prop: StyleProp, value: string | null, word: { from: number; to: number } | null): Rewritten {
  const own = nodesAt(parseInline(text, opts), at).find((x) => isStyled(text, x, prop))
  const part = own ? { from: own.openEnd, to: own.closeStart } : word ?? { from: at, to: at }
  if (part.from === part.to && value === null && !own) return rewrite(text, [], at, at)
  const r = restyle(text, opts, part.from, part.to, prop, value)
  const p = part.from === part.to && !own ? r.from : Math.max(r.from, Math.min(r.to, r.at(at)))
  return { ...r, from: p, to: p }
}

function restylePart(text: string, tree: InlineNode[], from: number, to: number, prop: StyleProp, value: string | null, selFrom: number, selTo: number, tags: boolean): Rewritten {
  /** Elements around the part, the outermost first, each with what it stands among. One that is exactly the part counts as around it. */
  const around: { x: InlineNode; siblings: InlineNode[] }[] = []
  for (let list = tree; ;) {
    const x = list.find((y) => holdsMarkup(y) && ((y.openEnd <= from && to <= y.closeStart) || (y.type === 'html' && y.value === 'span' && y.from === from && y.to === to)))
    if (!x) break
    if (x.from === from && x.to === to) { from = x.openEnd; to = x.closeStart }
    around.push({ x, siblings: list })
    list = x.children
  }

  const edits: Edit[] = []
  const retag = (x: InlineNode, siblings: InlineNode[], tag: string) => {
    if (/^<(?:span|font)\s*>$/i.test(tag)) edits.push(...unwrap(x, siblings, tags))
    else edits.push({ from: x.from, to: x.openEnd, put: tag })
  }
  const clear = (list: InlineNode[]) => {
    for (const x of list) {
      if (x.from >= from && x.to <= to && isStyled(text, x, prop)) retag(x, list, withoutStyle(text.slice(x.from, x.openEnd), prop))
      if (x.to > from && x.from < to) clear(x.children)
    }
  }
  clear(tree)

  /** The innermost one can take the new value if the part is all it holds. */
  const inner = around.at(-1)?.x
  const takes = value !== null && inner?.type === 'html' && inner.value === 'span' && inner.openEnd === from && inner.closeStart === to
  let again: [string, string] | null = null
  const piece = (a: number, b: number) => {
    const r = trimmed(text, a, b)
    if (again && r.from < r.to) edits.push(safely(text, r.from, again[0]), safely(text, r.to, again[1]))
  }
  around.forEach(({ x, siblings }, k) => {
    const tag = text.slice(x.from, x.openEnd)
    const styled = isStyled(text, x, prop)
    if (styled) again = tagFor(tag, prop)
    const plain = styled ? withoutStyle(tag, prop) : tag
    const next = takes && x === inner ? withStyle(plain, { [prop]: value }) : plain
    if (next !== tag) retag(x, siblings, next)
    // What stands before and after the part on this level keeps what it had.
    piece(x.openEnd, around[k + 1]?.x.from ?? from)
    piece(around[k + 1]?.x.to ?? to, x.closeStart)
  })
  if (value !== null && !takes) {
    const open = safely(text, from, `<span style="${prop}:${value}">`)
    // What is typed next comes between the two tags.
    if (from === to) return { ...rewrite(text, [...edits, { ...open, put: open.put + '</span>' }], from, to), from: from + open.put.length, to: from + open.put.length }
    edits.push(open, safely(text, to, '</span>'))
  }
  return rewrite(text, edits, ...shared(selFrom, selTo, from, to))
}
