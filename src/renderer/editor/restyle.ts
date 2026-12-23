/** Colour and size of a part of a text, as `style` of a `<span>` around it. */
import { holdsMarkup, parseInline, rangeForTag, type InlineNode, type InlineOptions } from './inline'
import { styleOf, withoutStyle, withStyle } from './tags'

export type StyleProp = 'color' | 'font-size'

/** Whether an element of the text says something about a property itself. */
export const isStyled = (text: string, x: InlineNode, prop: StyleProp) => x.type === 'html' && (x.value === 'span' || x.value === 'font') && styleOf(text.slice(x.from, x.openEnd), prop) !== null

/** A tag that says only what another one says about a property. */
function tagFor(tag: string, prop: StyleProp): string {
  const value = styleOf(tag, prop)!
  return styleOf(tag.replace(/^<font\b/i, '<span'), prop) === null ? `<font ${prop === 'color' ? 'color' : 'size'}="${value}">` : `<span style="${prop}:${value}">`
}

/**
 * Gives a part of a text a colour or size, or takes it away with null. Returns the new text and where the part is
 * now. Tags that say nothing any more go, and there is never one inside another that says the same thing in vain.
 */
export function restyle(text: string, opts: InlineOptions, from: number, to: number, prop: StyleProp, value: string | null): { text: string; from: number; to: number } {
  const tree = parseInline(text, opts)
  while (from < to && /\s/.test(text[from])) from++
  while (to > from && /\s/.test(text[to - 1])) to--
  if (from < to) ({ from, to } = rangeForTag(tree, text, from, to))

  /** Elements around the part, the outermost first. One that is exactly the part counts as around it. */
  const around: InlineNode[] = []
  for (let list = tree; ;) {
    const x = list.find((y) => holdsMarkup(y) && (y.openEnd <= from && to <= y.closeStart || y.type === 'html' && y.value === 'span' && y.from === from && y.to === to))
    if (!x) break
    if (x.from === from && x.to === to) { from = x.openEnd; to = x.closeStart }
    around.push(x)
    list = x.children
  }

  const edits: { from: number; to: number; put: string }[] = []
  const retag = (x: InlineNode, tag: string) => {
    const bare = /^<(?:span|font)$/i.test(tag.replace(/\s*>$/, ''))
    edits.push({ from: x.from, to: x.openEnd, put: bare ? '' : tag })
    if (bare) edits.push({ from: x.closeStart, to: x.to, put: '' })
  }
  const clear = (list: InlineNode[]) => {
    for (const x of list) {
      if (x.from >= from && x.to <= to && isStyled(text, x, prop)) retag(x, withoutStyle(text.slice(x.from, x.openEnd), prop))
      if (x.to > from && x.from < to) clear(x.children)
    }
  }
  clear(tree)

  const holder = around.findLastIndex((x) => isStyled(text, x, prop))
  /** Whether nothing but markers stands between an element's edges and the part. */
  const fills = (i: number) => around.slice(i).every((x, k, all) => x.openEnd === (all[k + 1]?.from ?? from) && x.closeStart === (all[k + 1]?.to ?? to))
  if (holder >= 0 && fills(holder)) {
    const x = around[holder]
    const plain = withoutStyle(text.slice(x.from, x.openEnd), prop)
    retag(x, value === null ? plain : withStyle(plain, { [prop]: value }))
  } else if (value !== null) {
    const x = around.at(-1)
    if (x?.type === 'html' && x.value === 'span' && fills(around.length - 1)) retag(x, withStyle(text.slice(x.from, x.openEnd), { [prop]: value }))
    else {
      edits.push({ from, to: from, put: `<span style="${prop}:${value}">` })
      edits.push({ from: to, to, put: '</span>' })
    }
  } else if (holder >= 0) {
    // Only a part of what has it: what stands before and after the part gets a tag of its own, on every level between.
    const open = around.slice(holder)
    const tag = text.slice(open[0].from, open[0].openEnd)
    const again = tagFor(tag, prop)
    retag(open[0], withoutStyle(tag, prop))
    const piece = (a: number, b: number) => {
      if (text.slice(a, b).trim()) edits.push({ from: a, to: a, put: again }, { from: b, to: b, put: /^<font/.test(again) ? '</font>' : '</span>' })
    }
    open.forEach((x, k) => {
      piece(x.openEnd, open[k + 1]?.from ?? from)
      piece(open[k + 1]?.to ?? to, x.closeStart)
    })
  }

  edits.sort((a, b) => a.from - b.from || a.to - b.to)
  let out = ''
  let at = 0
  let start = -1
  let stop = -1
  for (const e of edits) {
    if (start < 0 && e.from >= from && e.to > from) start = out.length + from - at
    if (stop < 0 && e.from >= to) stop = out.length + to - at
    out += text.slice(at, e.from) + e.put
    at = e.to
    if (e.to === from) start = out.length
  }
  if (start < 0) start = out.length + from - at
  if (stop < 0) stop = out.length + to - at
  return { text: out + text.slice(at), from: start, to: Math.max(start, stop) }
}
