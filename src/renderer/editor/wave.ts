/**
 * Draws WaveJSON: timing diagrams, registers and logic. WaveDrom reads it and says where everything goes. What it draws has
 * fixed colours, takes 220 parts and as many ids along with every diagram, and knows only Latin letters by width, so it is
 * drawn anew here: a few paths for each signal, in the colours of the page (`--w-…` in content.css), with text that is measured.
 */
import wavedrom from 'wavedrom'
import narrow from 'wavedrom/skins/narrow.js'
import narrower from 'wavedrom/skins/narrower.js'
import narrowerer from 'wavedrom/skins/narrowerer.js'
import { tr } from '../../shared/i18n'
import { LETTERS, lanesOf, readWave, SMALLEST } from './wave-source'

/** An element as WaveDrom writes it: name, attributes, content. */
type Attrs = Record<string, unknown>
type Tag = [string, ...unknown[]]
/** Steps of a path with places for all points. */
type Step = [sign: string, ...at: number[]]

// The others differ in colour only.
const skins: Record<string, Tag> = { ...wavedrom.waveSkin, ...narrow, ...narrower, ...narrowerer }

const isTag = (x: unknown): x is Tag => Array.isArray(x) && typeof x[0] === 'string'
const attrsOf = (x: Tag): Attrs => (x[1] && typeof x[1] === 'object' && !Array.isArray(x[1]) ? x[1] as Attrs : {})
const inside = (x: Tag): unknown[] => x.slice(x[1] && typeof x[1] === 'object' && !Array.isArray(x[1]) ? 2 : 1)
const tagsIn = (x: Tag): Tag[] => inside(x).filter(isTag)
const round = (v: number) => Math.round(v * 100) / 100

function steps(d: unknown): Step[] {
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
const write = (list: Step[], dx = 0, dy = 0) => list.map(([sign, ...at]) => sign + at.map((v, k) => round(v + (k % 2 ? dy : dx))).join(' ')).join('')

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

const tone = (name: string) => `var(--w-${name},${PLAIN[name] ?? Object.keys(TONES).find((k) => TONES[k] === name) ?? '#eee'})`
function colour(value: unknown, table = TONES): string {
  const v = String(value).trim().toLowerCase()
  const rgb = /^rgb\((\d+), ?(\d+), ?(\d+)\)$/.exec(v)
  const hex = rgb ? '#' + rgb.slice(1).map((x) => Number(x).toString(16).padStart(2, '0')).join('') : v
  return Object.hasOwn(table, hex) ? tone(table[hex]) : String(value)
}
const rulesOf = (css: string) => css.split(';').flatMap((r) => { const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/s.exec(r); return m ? [[m[1].toLowerCase(), m[2]] as const] : [] })

interface Brick { kind: 'fill' | 'hatch' | 'dash' | 'line' | 'ink'; fill: string; path: Step[] }
const ORDER = ['fill', 'hatch', 'dash', 'line', 'ink']
const bricks = new Map<Tag, Map<string, Brick[]>>()
/** The parts that a skin makes signals of, by name. */
function partsOf(skin: Tag): Map<string, Brick[]> {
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
const plain = (x: unknown): string => (isTag(x) ? inside(x).map(plain).join('') : typeof x === 'object' ? '' : String(x ?? ''))
function widthOf(text: string, size = LETTERS, weight = 400): number {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${weight} ${size}px ${FONT}`
  return ruler.measureText(text.replace(/<\/?(?:o|ins|s|sub|sup|b|i|tt)>/g, '').replace(/&(?:amp|lt|gt|quot);/g, '&')).width
}

const TAGS = new Set(['g', 'path', 'line', 'rect', 'text', 'tspan', 'title', 'circle', 'ellipse', 'polygon', 'polyline'])
const KEPT = /^(?:[xy][12]?|d[xy]?|width|height|r[xy]?|c[xy]|points|transform|class|style|fill|stroke|text-anchor|xml:space|(?:fill|stroke|font|text|letter|word|baseline|dominant)-[a-z-]+|opacity)$/

interface Drawing { parts: Map<string, Brick[]>; step: number; label: number; /** The nodes whose letter is shown. */ named: Set<string> }

/** The same element as it goes on the page: colours by name, no ids, nothing that could lead out of it. */
function dress(x: Tag, o: Drawing): Tag | null {
  const from = attrsOf(x)
  if (x[0] === 'path' && /marker-|#00F|#F00/.test(String(from.style)) && /^gmark_/.test(String(from.id))) return arrow(x, o)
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
  const content = inside(x).filter((c, i) => !(label && !i)).flatMap((c): unknown[] => {
    if (!isTag(c)) return typeof c === 'object' ? [] : [c]
    const made = c[0] === 'use' ? null : dress(c, o)
    return made ? [made] : []
  })
  const uses = tagsIn(x).filter((c) => c[0] === 'use')
  return [x[0], attrs, ...(uses.length ? wavesOf(uses, content.filter(isTag), o) : content)]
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
    const width = widthOf(plain(word))
    if (width <= room) return word
    const size = Math.max(SMALLEST, LETTERS * room / width)
    attrs.style = `font-size:${round(size)}px`
    if (width * size / LETTERS <= room) return word
    // Rather cut short than over what is beside it. All of it is there when the mouse rests on it.
    const all = [...plain(word)]
    let end = all.length
    while (end > 1 && widthOf(all.slice(0, end).join('') + '…', size) > room) end--
    return ['text', attrs, ['title', all.join('')], all.slice(0, end).join('') + '…']
  })
  return [...words.filter((x) => x[0] !== 'text'), ...[...paths.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map(({ kind, fill, d }): Tag => ['path', kind === 'fill' ? { style: `fill:${fill}`, d } : { class: `w-${kind}`, d }]), ...words.filter((x) => x[0] === 'text')]
}

/** With heads that are drawn, because those of SVG are found by an id, and there may be several diagrams in a document. */
function arrow(x: Tag, { named }: Drawing): Tag {
  const { d, style, id } = attrsOf(x)
  const line = steps(d)
  const [, from, to] = /^gmark_(.)_(.)$/su.exec(String(id)) ?? []
  const points = line.flatMap(([, ...at]) => at.flatMap((v, i) => (i % 2 ? [] : [[v, at[i + 1]]])))
  const heads: string[] = []
  const head = (end: number[], others: number[][], node: string, is: 'arrow' | 'tee') => {
    const before = others.find(([px, py]) => Math.hypot(px - end[0], py - end[1]) > 0.5)
    if (!before) return
    const length = Math.hypot(end[0] - before[0], end[1] - before[1])
    const [ux, uy] = [(end[0] - before[0]) / length, (end[1] - before[1]) / length]
    if (is === 'tee') { heads.push(`M${round(end[0] - uy * 4)} ${round(end[1] + ux * 4)}L${round(end[0] + uy * 4)} ${round(end[1] - ux * 4)}`); return }
    const at = (back: number, side: number) => `${round(end[0] - ux * back - uy * side)} ${round(end[1] - uy * back + ux * side)}`
    // It ends at the letter of the node if there is one. The line stops short of the tip, which would not be sharp otherwise.
    const gap = named.has(node) ? 6 : 0
    heads.push(`M${at(gap, 0)}L${at(gap + 8.5, 3.2)}L${at(gap + 7, 0)}L${at(gap + 8.5, -3.2)}Z`)
    if (!gap) { end[0] -= ux * 3; end[1] -= uy * 3 }
  }
  const [first, last] = [points[0], points.at(-1)!]
  const kind = String(style)
  if (/marker-end:url\(#arrowhead/.test(kind)) head(last, points.slice(0, -1).reverse(), to, 'arrow')
  if (/marker-start:url\(#arrowtail/.test(kind)) head(first, points.slice(1), from, 'arrow')
  if (/marker-end:url\(#tee/.test(kind)) { head(last, points.slice(0, -1).reverse(), to, 'tee'); head(first, points.slice(1), from, 'tee') }
  // The ends may have moved.
  let k = 0
  const drawn = line.map(([sign, ...at]): Step => [sign, ...at.map((_v, i) => points[k + (i >> 1)][i % 2]), ...((k += at.length / 2), [])])
  const wrong = /#F00/.test(kind)
  return ['g', { class: wrong ? 'w-arrow w-wrong' : 'w-arrow' }, ['path', { class: 'w-line', d: write(drawn) }], ...(heads.length ? [['path', { class: /tee/.test(kind) ? 'w-line' : 'w-head', d: heads.join('') }]] : [])]
}

/** Of a title, and of the classes h1 to h6 that words in it can have. */
const SIZES = [14, 30, 25, 20, 16, 14, 11]

export function drawWave(code: string): string {
  const wave = readWave(code)
  const config = wave.config ??= {}
  if (!Object.hasOwn(skins, String(config.skin))) delete config.skin
  const skin = skins[String(config.skin ?? 'default')]
  if (wave.signal) config.arcFontSize ??= 12
  const nodes = wave.signal ? lanesOf(wave.signal).flatMap((x) => (typeof x.lane.node === 'string' ? [...x.lane.node] : [])) : []
  let root: Tag
  try { root = wavedrom.renderAny(0, wave, skins) as Tag } catch (e) { throw new Error(tr('画不出来，请检查写法：', 'This cannot be drawn: ') + (e as Error).message) }
  const { width, height } = attrsOf(root) as { width: number; height: number }
  const socket = attrsOf(tagsIn(tagsIn(skin.find((x) => isTag(x) && x[0] === 'defs') as Tag)[0])[0])
  const o: Drawing = { parts: partsOf(skin), step: Number(socket.width), label: Number(socket.x), named: new Set(nodes.filter((c) => c !== '.' && c === c.toLowerCase())) }
  let [left, right] = [0, width]
  let content: Tag[]
  if (wave.signal) {
    const [, lanes, groups] = tagsIn(root.at(-1) as Tag)
    const start = Number(/translate\((-?[\d.]+)/.exec(String(attrsOf(lanes).transform))![1])
    // As much room on the left as the names need, with what is there for groups.
    const names = Math.max(...lanesOf(wave.signal).map((x) => x.depth + widthOf(plain(x.lane.name))))
    left = Math.min(start - Math.ceil(names) - 12, start - 1)
    const drawn = [dress(lanes, o)!, dress(groups, o)!]
    drawn[1] = ['g', { transform: `translate(${round(left)},0)` }, ...drawn[1].slice(1).filter(isTag)]
    // A title may be wider than what is below it.
    for (const title of [wave.head?.text, wave.foot?.text]) {
      if (!title) continue
      const half = widthOf(plain(title), SIZES[Number(/"h([1-6])\b/.exec(JSON.stringify(title))?.[1] ?? 0)], 600) / 2 + 4
      const middle = Number(attrsOf(tagsIn(tagsIn(lanes)[0]).find((x) => x[0] === 'text') ?? ['']).x ?? 0) + start
      left = Math.min(left, middle - half)
      right = Math.max(right, middle + half)
    }
    content = drawn
  } else content = tagsIn(root).map((x) => dress(x, o)).filter((x) => x !== null)
  const wide = round(right - left)
  const kind = wave.signal ? 'w-signal' : wave.reg ? 'w-reg' : 'w-logic'
  return wavedrom.onml.stringify(['svg', { xmlns: 'http://www.w3.org/2000/svg', class: `md-wave ${kind}`, width: wide, height, viewBox: `${round(left)} 0 ${wide} ${height}` }, ...content])
}
