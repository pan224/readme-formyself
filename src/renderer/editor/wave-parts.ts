/** What both ways to draw a timing diagram have in common (`wave.ts` as WaveDrom has it, `wave-sheet.ts` in real time): elements, colours, letters, arrows. */
import { LETTERS, SMALLEST } from './wave-source'

/** An element as WaveDrom writes it: name, attributes, content. */
export type Attrs = Record<string, unknown>
export type Tag = [string, ...unknown[]]
/** Steps of a path with places for all points. */
export type Step = [sign: string, ...at: number[]]

export const isTag = (x: unknown): x is Tag => Array.isArray(x) && typeof x[0] === 'string'
export const attrsOf = (x: Tag): Attrs => (x[1] && typeof x[1] === 'object' && !Array.isArray(x[1]) ? x[1] as Attrs : {})
export const inside = (x: Tag): unknown[] => x.slice(x[1] && typeof x[1] === 'object' && !Array.isArray(x[1]) ? 2 : 1)
export const tagsIn = (x: Tag): Tag[] => inside(x).filter(isTag)
export const round = (v: number) => Math.round(v * 100) / 100

export function steps(d: unknown): Step[] {
  const parts = (Array.isArray(d) ? d.join(' ') : String(d ?? '')).match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []
  const out: Step[] = []
  let [x, y, startX, startY] = [0, 0, 0, 0]
  let sign = ''
  for (let i = 0; i < parts.length;) {
    if (/[a-z]/i.test(parts[i])) sign = parts[i++]
    const kind = sign.toUpperCase()
    const count = { M: 2, L: 2, C: 6, H: 1, V: 1, Z: 0 }[kind]
    if (count === undefined) throw new Error(`path: ${sign}`)
    if (!count) { out.push(['Z']); [x, y] = [startX, startY]; continue }
    const at = parts.slice(i, i += count).map(Number)
    if (at.length < count || at.some(Number.isNaN)) break
    const [dx, dy] = sign === kind ? [0, 0] : [x, y]
    const points = kind === 'H' ? [at[0] + dx, y] : kind === 'V' ? [x, at[0] + dy] : at.map((v, k) => v + (k % 2 ? dy : dx));
    [x, y] = points.slice(-2)
    if (kind === 'M') { [startX, startY] = [x, y]; sign = sign === kind ? 'L' : 'l' }
    out.push([kind === 'H' || kind === 'V' ? 'L' : kind, ...points])
  }
  return out
}
export const write = (list: Step[], dx = 0, dy = 0) => list.map(([sign, ...at]) => sign + at.map((v, k) => round(v + (k % 2 ? dy : dx))).join(' ')).join('')

const TONES: Record<string, string> = {
  '#000': 'ink', '#000000': 'ink', black: 'ink', '#fff': 'paper', '#ffffff': 'paper', white: 'paper', '#00f': 'accent', blue: 'accent', '#0041c4': 'accent', '#888': 'soft', '#f00': 'red',
  // Boxes with the signs 3 to 9.
  '#ffffb4': 'box3', '#ffe0b9': 'box4', '#b9e0ff': 'box5', '#ccfdfe': 'box6', '#cdfdc5': 'box7', '#f0c1fb': 'box8', '#f5c2c0': 'box9',
  // Lines above and below a signal, 2 to 8.
  '#e90000': 'red', '#3edd00': 'green', '#0074cd': 'blue', '#ff15db': 'pink', '#af9800': 'amber', '#00864f': 'cyan', '#a076ff': 'purple'
}
/** Kinds of fields in a register, 2 to 7. */
const FIELDS: Record<string, string> = { '#ff0000': 'box9', '#aaff00': 'box10', '#00ffd5': 'box6', '#ffbf00': 'box3', '#00ff19': 'box7', '#006aff': 'box5' }
/** For places that do not know our stylesheet. */
const PLAIN: Record<string, string> = { ink: '#000', paper: '#fff', accent: '#0041c4', soft: '#888', blank: '#eee' }

export const tone = (name: string) => `var(--w-${name},${PLAIN[name] ?? Object.keys(TONES).find((k) => TONES[k] === name) ?? '#eee'})`
function colour(value: unknown, table = TONES): string {
  const v = String(value).trim().toLowerCase()
  const rgb = /^rgb\((\d+), ?(\d+), ?(\d+)\)$/.exec(v)
  const hex = rgb ? '#' + rgb.slice(1).map((x) => Number(x).toString(16).padStart(2, '0')).join('') : v
  // An address would be asked for.
  return Object.hasOwn(table, hex) ? tone(table[hex]) : /url|[\\@]/.test(v) ? tone('ink') : String(value)
}
const rulesOf = (css: string) => css.split(';').flatMap((r) => { const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/s.exec(r); return m ? [[m[1].toLowerCase(), m[2]] as const] : [] })

export interface Brick { kind: 'fill' | 'hatch' | 'dash' | 'line' | 'ink'; fill: string; path: Step[] }
const ORDER = ['fill', 'hatch', 'dash', 'line', 'ink']
const bricks = new Map<Tag, Map<string, Brick[]>>()
/** The parts that a skin makes signals of, by name. */
export function partsOf(skin: Tag): Map<string, Brick[]> {
  let parts = bricks.get(skin)
  if (parts) return parts
  const [style, defs] = [skin.find((x) => isTag(x) && x[0] === 'style') as Tag, skin.find((x) => isTag(x) && x[0] === 'defs') as Tag]
  const looks = new Map([...String(inside(style)[0]).matchAll(/\.(s\d+)\{([^}]*)\}/g)].map((m) => [m[1], new Map(rulesOf(m[2]))]))
  bricks.set(skin, parts = new Map(tagsIn(defs).filter((g) => g[0] === 'g').map((g) => [String(attrsOf(g).id), tagsIn(g).filter((p) => p[0] === 'path').map((p): Brick => {
    const look = looks.get(String(attrsOf(p).class))
    const fill = colour(look?.get('fill') ?? 'none')
    const lined = (look?.get('stroke') ?? 'none') !== 'none'
    return { path: steps(attrsOf(p).d), fill, kind: !lined ? (fill === tone('ink') ? 'ink' : 'fill') : parseFloat(look!.get('stroke-width') ?? '1') < 1 ? 'hatch' : (look!.get('stroke-dasharray') ?? 'none') !== 'none' ? 'dash' : 'line' }
  })])))
  return parts
}

const FONT = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
let ruler: CanvasRenderingContext2D | null = null
export const plain = (x: unknown): string => (isTag(x) ? inside(x).map(plain).join('') : typeof x === 'object' ? '' : String(x ?? ''))
export function widthOf(text: string, size = LETTERS, weight = 400): number {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${weight} ${size}px ${FONT}`
  return ruler.measureText(text.replace(/<\/?(?:o|ins|s|sub|sup|b|i|tt)>/g, '').replace(/&(?:amp|lt|gt|quot);/g, '&')).width
}

const TAGS = new Set(['g', 'path', 'line', 'rect', 'text', 'tspan', 'title', 'circle', 'ellipse', 'polygon', 'polyline'])
const KEPT = /^(?:[xy][12]?|d[xy]?|width|height|r[xy]?|c[xy]|points|transform|class|style|fill|stroke|text-anchor|xml:space|(?:fill|stroke|font|text|letter|word|baseline|dominant)-[a-z-]+|opacity)$/

export interface Drawing { parts: Map<string, Brick[]>; step: number; label: number; /** The nodes whose letter is shown. */ named: Set<string> }

/** The same element as it goes on the page: colours by name, no ids, nothing that could lead out of it. */
export function dress(x: Tag, o: Drawing): Tag | null {
  const from = attrsOf(x)
  if (!TAGS.has(x[0])) return null
  const attrs: Attrs = {}
  for (const [k, v] of Object.entries(from)) {
    if (!KEPT.test(k) || v === undefined) continue
    if (k === 'style') {
      const field = x[0] === 'rect' && /fill-opacity:0\.\d+/.test(String(v))
      const rules = rulesOf(String(v)).filter(([p, value]) => KEPT.test(p) && !/url|expression|[\\@]/i.test(value) && !(field && p === 'fill-opacity'))
      if (field && !rules.some(([p]) => p === 'fill')) rules.push(['fill', '#eee'])
      attrs.style = rules.map(([p, value]) => `${p}:${/^(?:fill|stroke)$/.test(p) ? (field && value === '#eee' ? tone('blank') : colour(value, field ? FIELDS : TONES)) : value}`).join(';')
    } else if (k === 'fill' || k === 'stroke') attrs[k] = colour(v)
    else if (k === 'font-family' && v === 'sans-serif') continue
    else attrs[k] = Array.isArray(v) ? v.join(' ') : v
  }
  // As a halo, which is as wide as the words are.
  const label = x[0] === 'g' && tagsIn(x).length === 2 && tagsIn(x)[0][0] === 'rect' && tagsIn(x)[1][0] === 'text' && /^fill:(?:white|#1f1f1f);$/.test(String(attrsOf(tagsIn(x)[0]).style))
  if (label) attrs.class = 'w-label'
  // Only titles have their colour written on them.
  if (x[0] === 'text' && from.fill === '#000' && from['text-anchor'] === 'middle') { delete attrs.fill; attrs.class = Number(from.y) < 0 ? 'w-title' : 'w-foot' }
  // The arrows, each with its words behind it, and at the end the letters of the nodes.
  const marks = /^wavearcs_/.test(String(from.id)) ? tagsIn(x).map((c) => /^gmark_(.)_(.)$/su.exec(String(attrsOf(c).id))) : []
  const tie = tiesOf(marks.flatMap((m) => (m ? [pairOf(m[1], m[2])] : [])))
  const content = inside(x).filter((c, i) => !(label && !i)).flatMap((c, i): unknown[] => {
    if (!isTag(c)) return typeof c === 'object' ? [] : [c]
    const [mark, before] = [marks[i], marks[i - 1]]
    if (mark) return arrow(c, o, tie(pairOf(mark[1], mark[2])))
    const made = c[0] === 'use' ? null : dress(c, o)
    if (made && before && !o.named.has(plain(made).trim())) attrsOf(made).class = `${attrsOf(made).class ?? ''}${tie(pairOf(before[1], before[2]))}`
    return made ? [made] : []
  })
  const uses = tagsIn(x).filter((c) => c[0] === 'use')
  const [name] = content.filter(isTag)
  if (attrs.transform === 'rotate(270)' && name?.[0] === 'text' && HAN.test(plain(name))) return aside(name, 0, 0, Infinity)
  return [x[0], attrs, ...(uses.length ? wavesOf(uses, content.filter(isTag), o) : content)]
}

const HAN = /\p{Script=Han}/u
/** The name of a group beside it, turned on its side. Chinese stands upright, one sign below the other, as on the spine of a book. */
export function aside(name: Tag, x: number, y: number, room: number): Tag {
  const upright = HAN.test(plain(name))
  const word = fitted(name, room)
  if (upright) attrsOf(word).style = [attrsOf(word).style, 'writing-mode:vertical-rl'].filter(Boolean).join(';')
  return ['g', { transform: `translate(${round(upright ? x - 4 : x)},${round(y)})${upright ? '' : ' rotate(270)'}` }, word]
}

/** A text that is no wider than `room`: smaller first, and then cut short rather than over what is beside it. All of it is there when the mouse rests on it. */
export function fitted(word: Tag, room: number): Tag {
  const attrs = attrsOf(word)
  const width = widthOf(plain(word))
  if (width <= room) return word
  const size = Math.max(SMALLEST, LETTERS * room / width)
  attrs.style = `font-size:${round(size)}px`
  if (width * size / LETTERS <= room) return word
  const all = [...plain(word)]
  let end = all.length
  while (end > 1 && widthOf(all.slice(0, end).join('') + '…', size) > room) end--
  return ['text', attrs, ['title', all.join('')], all.slice(0, end).join('') + '…']
}

/** The parts of a signal in a few paths, and its words so that they fit. */
function wavesOf(uses: Tag[], words: Tag[], { parts, step, label }: Drawing): Tag[] {
  const paths = new Map<string, { kind: string; fill: string; d: string }>()
  const boxes: number[] = []
  for (const use of uses) {
    const { transform, 'xlink:href': href } = attrsOf(use)
    const [dx, dy] = (/translate\(([^)]*)/.exec(String(transform))?.[1] ?? '').split(',').map(Number).concat(0)
    const name = String(href).slice(1)
    if (name.startsWith('vvv')) boxes[Math.round(dx / step)] = 1
    for (const { kind, fill, path } of parts.get(name) ?? []) {
      const key = kind === 'fill' ? fill : kind
      let into = paths.get(key)
      if (!into) paths.set(key, into = { kind, fill, d: '' })
      into.d += write(path, dx, dy)
    }
  }
  words = words.map((word) => {
    const attrs = attrsOf(word)
    if (word[0] !== 'text') return word
    let [a, b] = [Math.floor((Number(attrs.x) - label) / step), Math.ceil((Number(attrs.x) - label) / step)]
    while (boxes[a - 1]) a--
    while (boxes[b + 1]) b++
    const room = (b - a + 1) * step + step * 0.4
    return fitted(word, room)
  })
  return [...words.filter((x) => x[0] !== 'text'), ...[...paths.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map(({ kind, fill, d }): Tag => ['path', kind === 'fill' ? { style: `fill:${fill}`, d } : { class: `w-${kind}`, d }]), ...words.filter((x) => x[0] === 'text')]
}

/**
 * What stands at the lines of the cells, or between them, from cell `first` on: a number to count from, `"0 5"` to count in steps
 * of 5, or words. WaveDrom has it in its documentation like this, but adds a number to a text and shows 0 50 100.
 */
export function scaleOf(value: unknown, count: number, first = 0, every = 1): string[] {
  const list = typeof value === 'string' ? value.trim().split(/\s+/).filter(Boolean) : Array.isArray(value) ? value.map((x) => String(x ?? '')) : typeof value === 'number' || value === true ? [String(Number(value))] : []
  const [start, step] = list.map(Number)
  const words = list.length > 2 || Number.isNaN(start) || Number.isNaN(step ?? 0)
  return !list.length ? [] : Array.from({ length: count }, (_v, i) => {
    const at = words ? first + i : start + first + i
    return at % every ? '' : words ? list[at] ?? '' : step === undefined ? String(at) : (step * at).toFixed(list[1].split('.')[1]?.length ?? 0)
  })
}

/** What leads out of the part that is shown ends at its edge. An element of its own does that without an id, of which a page with several diagrams would have the same one twice. */
export const clipped = (x: number, y: number, width: number, height: number, content: Tag[]): Tag => ['svg', { x: round(x), y: round(y), width: round(width), height: round(height), viewBox: [x, y, width, height].map(round).join(' ') }, ...content]
/** Where the words of an arrow stand if one of its ends, or both, are not shown: in the middle of what is, on the way from the one to the other. Null if nothing is. */
export function halfway([x1, y1]: Dot, [x2, y2]: Dot, from: number, to: number): Dot | null {
  const [a, b] = [Math.max(from, Math.min(x1, x2)), Math.min(to, Math.max(x1, x2))]
  if (a > b) return null
  const x = (a + b) / 2
  return [x, x1 === x2 ? (y1 + y2) / 2 : y1 + (y2 - y1) * (x - x1) / (x2 - x1)]
}

/** Colours of the lines above and below a signal, from 1 on. */
const RAILS = ['ink', 'red', 'green', 'blue', 'pink', 'amber', 'cyan', 'purple']
/** Such a line, `y` being the middle of the signal. */
export const railOf = (colour: string, above: boolean, a: number, b: number, y: number): Tag => ['path', { style: `fill:none;stroke:${tone(RAILS[Number(colour) - 1] ?? 'ink')};stroke-width:3`, d: `M${round(a + 3)} ${round(y + (above ? -13 : 13))}H${round(b - 3)}` }]

/** How many colours there are for what belongs together, `w-tie1` and so on in content.css. Red is left out: it says that something is wrong. */
const TIES = 5
/**
 * The class that gives an arrow, and a span between the same two moments, a colour of their own, by what `keys` says of all of them.
 * If there is only one pair, it keeps the colour of the theme.
 */
export function tiesOf(keys: string[]): (key: string) => string {
  const all = [...new Set(keys)]
  return (key) => (all.length > 1 ? ` w-tie${all.indexOf(key) % TIES + 1}` : '')
}
export const pairOf = (a: string, b: string) => [a, b].sort().join(' ')

type Curve = [Dot, Dot, Dot, Dot]
type Dot = [number, number]
const between = (a: Dot, b: Dot, t: number): Dot => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const apart = (a: Dot, b: Dot) => Math.hypot(a[0] - b[0], a[1] - b[1])
const straight = (a: Dot, b: Dot): Curve => [a, between(a, b, 1 / 3), between(a, b, 2 / 3), b]
/** A curve as far as `t`. */
function until([a, b, c, d]: Curve, t: number): Curve {
  const [ab, bc, cd] = [between(a, b, t), between(b, c, t), between(c, d, t)]
  const [abc, bcd] = [between(ab, bc, t), between(bc, cd, t)]
  return [a, ab, abc, between(abc, bcd, t)]
}
/** Where a curve is so far away from a point near its end for the last time. */
function away(c: Curve, from: Dot, distance: number): number {
  const at = (t: number) => apart(until(c, t)[3], from)
  let t = 1
  while (t > 0 && at(t) < distance) t -= 0.02
  if (t <= 0) return 0
  let [near, far] = [Math.min(1, t + 0.02), t]
  for (let i = 0; i < 12; i++) { const middle = (near + far) / 2; if (at(middle) < distance) near = middle; else far = middle }
  return far
}
/**
 * The head at the end of a line, and the line cut off where the head takes over. It points where the last stretch leads, as
 * long as the head itself: a curve that turns only within it would come in from the side.
 */
function headOn(whole: Curve, gap: number): { head: string; line: Curve } {
  const size = Math.max(0.5, Math.min(1, (apart(whole[0], whole[3]) - gap) / 12))
  // Without what lies behind the letter, or that would be taken for the way to the tip.
  const c = gap ? until(whole, away(whole, whole[3], gap)) : whole
  const tip = c[3]
  const back = until(c, away(c, tip, 7 * size))[3]
  const long = apart(tip, back) || 1
  const [ux, uy] = [(tip[0] - back[0]) / long, (tip[1] - back[1]) / long]
  const at = (behind: number, side: number) => `${round(tip[0] - (ux * behind + uy * side) * size)} ${round(tip[1] - (uy * behind - ux * side) * size)}`
  // The line goes on for a little under the head, so that nothing shows between them.
  return { head: `M${at(0, 0)}L${at(8.5, 3.2)}L${at(7, 0)}L${at(8.5, -3.2)}Z`, line: until(c, away(c, tip, 6.2 * size)) }
}
const reversed = ([a, b, c, d]: Curve): Curve => [d, c, b, a]

/**
 * With heads that are drawn, because those of SVG are found by an id, and there may be several diagrams in a document.
 * If there are two, the first is a line straight down at a moment, which may lie behind the signals.
 */
export function arrow(x: Tag, { named }: Pick<Drawing, 'named'>, tie = ''): Tag[] {
  const { d, style, id } = attrsOf(x)
  const kind = String(style)
  const [, from = '', to = ''] = /^gmark_(.)_(.)$/su.exec(String(id)) ?? []
  const [onEnd, onStart, tee] = [/marker-end:url\(#arrowhead/, /marker-start:url\(#arrowtail/, /marker-end:url\(#tee/].map((r) => r.test(kind))
  const line = steps(d)
  const round_ = line.some(([sign]) => sign === 'C')
  let last = line[0]?.slice(1, 3) as Dot
  const parts: Curve[] = []
  for (const [, ...at] of line.slice(1)) {
    const end = at.slice(-2) as Dot
    // Corners of a line that is straight after all.
    if (apart(last, end) > 0.5) parts.push(round_ ? [last, at.slice(0, 2) as Dot, at.slice(2, 4) as Dot, end] : straight(last, end))
    last = end
  }
  if (!parts.length) return []
  let upright: Curve | null = null
  const [dx, dy] = [Math.abs(last[0] - parts[0][0][0]), Math.abs(last[1] - parts[0][0][1])]
  if (round_) {
    // Between two moments that are close to each other but far below one another, a curve would be a slanted scratch across
    // all that is between them, at places that mean nothing. As the way across is time, it goes down at the first moment,
    // where the line of a span is as well, and only then over to the second.
    const [start, end] = [parts[0][0], last]
    const gap = named.has(to) ? 6 : 0
    if (dx >= 5 + gap && dx < 60 && dy > 2 * dx) {
      const [right, down] = [Math.sign(end[0] - start[0]), Math.sign(end[1] - start[1])]
      const turn = Math.max(0, Math.min(8, dx - gap - 10))
      const [before, corner, after]: Dot[] = [[start[0], end[1] - down * turn], [start[0], end[1]], [start[0] + right * turn, end[1]]]
      upright = straight(start, before)
      parts.splice(0, 1, ...(turn ? [[before, between(before, corner, 0.55), between(after, corner, 0.55), after] as Curve] : []), straight(after, end))
    }
  }
  if (round_ && !upright) {
    // Closer still there is no room to turn at all.
    const steep = Math.max(0, Math.min(0.85, (dy / Math.max(1, dx) - 1.2) / 3))
    const [a, b, c, e] = parts[0]
    const direct = straight(a, e)
    parts[0] = [a, between(b, direct[1], steep), between(c, direct[2], steep), e]
  } else if (parts.length === 3 && onEnd && !onStart && apart(parts[2][0], last) < 14) {
    // Down between the two, and then across: the last part has to be longer than the head.
    const x = last[0] - 14 * Math.sign(last[0] - parts[2][0][0])
    const [a, down, up]: Dot[] = [parts[0][0], [x, parts[0][0][1]], [x, last[1]]]
    parts.splice(0, 3, straight(a, down), straight(down, up), straight(up, last))
  }
  // A last stretch that has no room for a head is left out, and the one before leads to the end.
  const short = (c: Curve, node: string) => parts.length > 1 && apart(c[0], c[3]) < 4 + (named.has(node) ? 6 : 0)
  if (onEnd && !upright && short(parts.at(-1)!, to)) parts.splice(-2, 2, straight(parts.at(-2)![0], last))
  if (onStart && !upright && short(parts[0], from)) parts.splice(0, 2, straight(parts[0][0], parts[1][3]))
  // At one and the same moment only the end of it lies in front.
  if (!upright && !tee && parts.length === 1 && dx < 1 && dy > 24) {
    const [start, end] = [parts[0][0], last]
    const near = between(end, start, 12 / apart(start, end))
    upright = straight(start, near)
    parts[0] = straight(near, end)
  }
  const heads: string[] = []
  if (tee) {
    for (const c of [parts.at(-1)!, reversed(parts[0])]) {
      const [[px, py], [ex, ey]] = [c[0], c[3]]
      const long = apart(c[0], c[3])
      const [ux, uy] = [4 * (ex - px) / long, 4 * (ey - py) / long]
      heads.push(`M${round(ex - uy)} ${round(ey + ux)}L${round(ex + uy)} ${round(ey - ux)}`)
    }
  }
  // It ends at the letter of the node if there is one.
  if (onEnd) { const { head, line } = headOn(parts.at(-1)!, named.has(to) ? 6 : 0); heads.push(head); parts.splice(-1, 1, line) }
  if (onStart) {
    const { head, line } = headOn(reversed(upright ?? parts[0]), named.has(from) ? 6 : 0)
    heads.push(head)
    if (upright) upright = reversed(line)
    else parts.splice(0, 1, reversed(line))
  }
  const drawn: Step[] = [['M', ...parts[0][0]], ...parts.map((c): Step => (round_ ? ['C', ...c[1], ...c[2], ...c[3]] : ['L', ...c[3]]))]
  const own = { class: (/#F00/.test(kind) ? 'w-arrow w-wrong' : 'w-arrow') + tie }
  return [...(upright ? [['g', { ...own }, ['path', { class: 'w-line', d: write([['M', ...upright[0]], ['L', ...upright[3]]]) }]] as Tag] : []),
    ['g', own, ['path', { class: 'w-line', d: write(drawn) }], ...(heads.length ? [['path', { class: tee ? 'w-line' : 'w-head', d: heads.join('') }]] : [])]]
}
