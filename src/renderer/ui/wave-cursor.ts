/**
 * Reads a timing diagram like a waveform viewer: a line goes with the mouse and says which moment it is and what every signal
 * is at then. A click leaves it there, and from then on the way to the mouse is measured; a second click ends that, and then
 * there is what one can do with it. What the drawing shows is only pointed at; a value stands beside the line only if it
 * could not be read otherwise. Nothing of it is in the document.
 */
import { between, measured, momentAt, nearest, type Plan, rounded, seenAt, type Spot, spotAt } from '../editor/wave-read'
import { LETTERS } from '../editor/wave-source'
import { realOf } from '../editor/wave-time'
import { h } from './dom'
import { tr } from '../../shared/i18n'

const SVG = 'http://www.w3.org/2000/svg'
const FONT = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
const RED = 'var(--remark, var(--w-red))'
const [SIZE, HEIGHT, ROW] = [11, 15, 15]
/** So near to an edge, on the screen, the line jumps to it. */
const REACH = 7

type Attrs = Record<string, string | number>
const make = (name: string, attrs: Attrs, words?: string): SVGElement => {
  const el = document.createElementNS(SVG, name)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, typeof v === 'number' ? String(Math.round(v * 100) / 100) : v)
  if (words !== undefined) el.textContent = words
  return el
}
let ruler: CanvasRenderingContext2D | null = null
function wide(words: string, size: number): number {
  ruler ??= h('canvas').getContext('2d')!
  ruler.font = `600 ${size}px ${FONT}`
  return ruler.measureText(words).width
}

/** Smaller than this on the screen nobody reads the words of the drawing. */
const READABLE = 8

/** What has been measured on a diagram. */
export interface Measured { svg: SVGSVGElement; plan: Plan; from: Spot; to: Spot | null; /** In words. */ text: string; /** How many cells a point of the screen is. */ grain: number }
/** What can be done with it. */
export interface Offer { id: string; label: string; run(m: Measured): void }

interface Reading { svg: SVGSVGElement; plan: Plan; layer: SVGElement; /** Where the line was left, and where the measuring has ended. */ pin: Spot | null; end: Spot | null; at: Spot | null; grain: number; /** Words that a label could cover. */ words: DOMRect[] | null }

export class WaveCursor {
  private known = new WeakMap<SVGSVGElement, Reading | null>()
  private now: Reading | null = null
  private pinned = new Set<Reading>()
  private lib: typeof import('../editor/wave') | null = null

  /** `codeOf`: what a drawing was made of. */
  constructor(private codeOf: (svg: SVGSVGElement) => string | undefined, private offers: () => Offer[]) {}

  private read(svg: SVGSVGElement): Reading | null {
    let r = this.known.get(svg)
    if (r !== undefined) return r
    // It has been loaded already, or there would be no drawing.
    if (!this.lib) { void import('../editor/wave').then((lib) => { this.lib = lib }); return null }
    const code = this.codeOf(svg)
    let plan: Plan | null = null
    try { plan = code ? this.lib.planOf(code) : null } catch { /* Then there is nothing to be read. */ }
    r = plan?.rows.length ? { svg, plan, layer: make('g', { class: 'w-cursor', style: `pointer-events: none; font: 600 ${SIZE}px ${FONT}; font-variant-numeric: tabular-nums` }), pin: null, end: null, at: null, grain: 0.01, words: null } : null
    this.known.set(svg, r)
    return r
  }

  /** The mouse is there, or nowhere. True if it is over the signals of a diagram. */
  move(svg: SVGSVGElement | null, x = 0, y = 0): boolean {
    const r = svg && this.read(svg)
    const matrix = r?.svg.getScreenCTM()
    let at: Spot | null = null
    if (r && matrix) {
      const spot = new DOMPoint(x, y).matrixTransform(matrix.inverse())
      for (const plan of r.plan.zoom ? [r.plan, r.plan.zoom] : [r.plan]) {
        const t = plan.from + (spot.x - plan.x) / plan.cell
        const slack = 5 / matrix.a / plan.cell
        if (t < plan.from - slack || t > plan.to + slack || spot.y < plan.rows[0] - ROW || spot.y > plan.rows.at(-1)! + ROW) continue
        const row = plan.rows.findIndex((middle) => Math.abs(spot.y - middle) <= ROW)
        const grain = 1 / matrix.a / plan.cell
        at = spotAt(plan, nearest(plan, t, row, REACH * grain) ?? rounded(plan.count, Math.min(plan.to, Math.max(plan.from, t)), grain), row, plan !== r.plan)
      }
    }
    if (this.now && this.now !== r) { this.now.at = null; this.draw(this.now) }
    this.now = at ? r : null
    if (r && (r.at?.t !== at?.t || r.at?.near !== at?.near || r.at?.edge?.name !== at?.edge?.name)) { r.at = at; this.draw(r) }
    return at !== null
  }
  /** Over the signals of a diagram. */
  get isOver(): boolean { return this.now !== null }
  /** Leaves the line where it is, ends the measuring there, or begins anew. */
  press(): void {
    const { now: r } = this
    if (!r || !r.at) return
    if (r.pin && !r.end && r.pin.t === r.at.t) { this.drop(r); return }
    if (r.pin && !r.end) r.end = r.at
    else { r.pin = r.at; r.end = null }
    this.pinned.add(r)
    this.draw(r)
  }
  /** Does what one of the words beside the line says, if it was that. */
  choose(target: Element): boolean {
    const id = target.closest('[data-do]')?.getAttribute('data-do')
    const svg = target.closest<SVGSVGElement>('svg.md-wave')
    const r = id && svg && this.known.get(svg)
    const m = r && this.measuredOn(r)
    if (!m) return false
    this.offers().find((o) => o.id === id)?.run(m)
    return true
  }
  private measuredOn(r: Reading): Measured | null {
    const { svg, plan, pin, end, at, grain } = r
    return pin && { svg, plan, from: pin, to: end ?? at, grain, text: measured(plan, pin, end ?? at, grain) }
  }
  private get seen(): Reading[] { return [...this.pinned].filter((r) => r.svg.isConnected && r.svg.checkVisibility() && (({ top, bottom }) => bottom > 0 && top < innerHeight)(r.svg.getBoundingClientRect())) }
  /** What has been measured, on the diagram `svg` or on one that is in view. */
  measured(svg?: Element | null): Measured | null {
    const r = this.seen.filter((r) => !svg || r.svg === svg).at(-1)
    return r ? this.measuredOn(r) : null
  }
  private drop(r: Reading): void { r.pin = r.end = null; this.pinned.delete(r); this.draw(r) }
  /** Takes away what has been left. False if nobody can see any. */
  clear(): boolean {
    const { seen } = this
    for (const r of this.pinned) this.drop(r)
    return seen.length > 0
  }

  private draw(r: Reading): void {
    const { svg, plan: whole, layer, pin, end } = r
    const matrix = svg.getScreenCTM()
    const at = end ?? r.at
    const main = at ?? pin
    if (!main || !matrix) { layer.remove(); svg.style.overflow = ''; return }
    if (layer.parentNode !== svg) svg.append(layer)
    svg.style.overflow = 'visible'
    // A diagram that is shown small has words nobody could read. Those of the line can be read all the same, as far as the signals leave room.
    const large = Math.max(1, 1 / matrix.a)
    const k = Math.min(2, large)
    const size = SIZE * k
    const out: SVGElement[] = []
    const measuring = pin !== null && at !== null && at.t !== pin.t
    const words = this.wordsOf(r, matrix)

    for (const plan of whole.zoom ? [whole, whole.zoom] : [whole]) {
      const own = (plan !== whole) === main.near
      const [top, bottom] = [plan.rows[0] - ROW, plan.rows.at(-1)! + ROW]
      const X = (t: number) => plan.x + (Math.min(plan.to, Math.max(plan.from, t)) - plan.from) * plan.cell
      const isIn = (t: number) => t >= plan.from - 1e-9 && t <= plan.to + 1e-9
      // Words that it would go through stay whole.
      const way = (x: number) => {
        let d = `M${x.toFixed(2)} ${top - 1}`
        for (const w of words.filter((w) => w.left - 1 < x && w.right + 1 > x && w.top > top - 6 && w.bottom < bottom + 6).sort((a, b) => a.top - b.top)) d += `V${(w.top + 2).toFixed(2)}M${x.toFixed(2)} ${(w.bottom - 2).toFixed(2)}`
        return d + `V${bottom}`
      }
      const line = (t: number, more: Attrs = {}) => { if (isIn(t)) out.push(make('path', { d: way(X(t)), style: `fill: none; stroke: ${RED}; stroke-width: ${1.1 * large}${own ? '' : '; opacity: .55'}`, ...more })) }
      if (measuring) out.push(make('rect', { x: Math.min(X(pin.t), X(at.t)), y: top, width: Math.abs(X(at.t) - X(pin.t)), height: bottom - top, style: `fill: ${RED}; opacity: .07` }))
      if (pin) line(pin.t, measuring ? { 'stroke-dasharray': '4 2.5' } : {})
      if (at && (!pin || measuring)) line(at.t)
      if (own) { this.point(out, r, plan, main.t, X, matrix, k, size); this.label(out, r, plan, main, X, top, large, matrix) }
    }
    layer.replaceChildren(...out)
  }

  /** Where the words of the drawing are, in its own measure. */
  private wordsOf(r: Reading, matrix: DOMMatrix): DOMRect[] {
    const back = matrix.inverse()
    return r.words ??= [...r.svg.querySelectorAll('text')].filter((el) => !r.layer.contains(el)).map((el) => {
      const b = el.getBoundingClientRect()
      const [p, q] = [new DOMPoint(b.left, b.top), new DOMPoint(b.right, b.bottom)].map((d) => d.matrixTransform(back))
      return new DOMRect(p.x, p.y, q.x - p.x, q.y - p.y)
    })
  }

  /** Where each signal is: a dot on its line, a frame around its box, and only what cannot be read there in words. */
  private point(out: SVGElement[], { svg }: Reading, plan: Plan, t: number, X: (t: number) => number, matrix: DOMMatrix, k: number, size: number): void {
    const small = LETTERS * matrix.a < READABLE
    const seen = svg.closest('.md-preview')?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
    const x = X(t)
    const words: { i: number; words: string }[] = []
    plan.lanes.forEach((lane, i) => {
      const what = seenAt(plan, lane, t)
      const y = plan.rows[i]
      if (!what) return
      if ('height' in what) { out.push(make('circle', { cx: x, cy: y + what.height, r: 2.4 * k, style: `fill: ${RED}; stroke: var(--w-paper); stroke-width: ${0.8 * k}` })); return }
      const [a, b] = [X(what.from), X(what.to)]
      out.push(make('rect', { x: a + 1, y: y - 10, width: Math.max(1, b - a - 2), height: 20, rx: 3, style: `fill: none; stroke: ${RED}; stroke-width: ${1.4 * k}` }))
      const middle = new DOMPoint((a + b) / 2, y).matrixTransform(matrix).x
      if (what.words && (what.cut || small || middle < seen.left + 8 || middle > seen.right - 8)) words.push({ i, words: what.words })
    })
    if (size * matrix.a < 7) return
    const room = Math.max(...words.map((v) => wide(v.words, size) + 8 * k))
    const side = x + 3 * k + room > X(plan.to) + 2 && x - X(plan.from) > room ? -1 : 1
    for (const v of words) {
      const w = wide(v.words, size) + 7 * k
      const left = side > 0 ? x + 3 * k : x - 3 * k - w
      const h = Math.min(HEIGHT * k, 2 * ROW - 2)
      out.push(make('rect', { x: left, y: plan.rows[v.i] - h / 2, width: w, height: h, rx: 2 * k, style: `fill: var(--w-paper); stroke: ${RED}; stroke-width: ${0.6 * k}` }),
        make('text', { x: left + w / 2, y: plan.rows[v.i] + size * 0.36, 'text-anchor': 'middle', style: `fill: var(--w-ink); font-size: ${size}px` }, v.words))
    }
  }

  /** The time above the line, with how long it is from where the measuring began, and what can be done with that once it has ended. */
  private label(out: SVGElement[], r: Reading, plan: Plan, main: Spot, X: (t: number) => number, top: number, large: number, matrix: DOMMatrix): void {
    const { pin, end } = r
    const grain = r.grain = 1 / matrix.a / plan.cell
    const [left, right] = [X(plan.from), X(plan.to)]
    const height = HEIGHT * large
    const y = top - height - 1
    const says = (t: number) => momentAt(plan.count, realOf(plan.breaks, t), grain)
    const measuring = pin !== null && pin.t !== main.t
    const piece = (words: string) => ({ words, width: wide(words, SIZE * large) + 10 * large })
    const text = (x: number, w: number, words: string, colour: string) => make('text', { x: x + w / 2, y: top - height * 0.27 - 1, 'text-anchor': 'middle', style: `fill: ${colour}; font-size: ${SIZE * large}px` }, words)
    const offers = end && measuring ? this.offers().map((o) => ({ ...piece(o.label), id: o.id })) : []
    const time = piece(says(main.t) + (measuring ? '\u2002' + between(plan, pin.t, main.t, grain) : ''))
    const gap = 3 * large
    const all = time.width + offers.reduce((sum, o) => sum + o.width + gap, 0)
    const x = Math.max(left - 2, Math.min(X(main.t) - time.width / 2, Math.max(left - 2, right - all + 2)))
    const taken: [number, number][] = [[x, x + all]]
    const shown: SVGElement[] = [make('rect', { x, y, width: time.width, height, rx: 3 * large, style: `fill: ${RED}` }), text(x, time.width, time.words, 'var(--w-paper)')]
    let next = x + time.width + gap
    for (const o of offers) {
      const g = make('g', { 'data-do': o.id, style: 'pointer-events: all; cursor: pointer' })
      g.append(make('rect', { x: next, y, width: o.width, height, rx: 3 * large, style: `fill: var(--w-paper); stroke: ${RED}; stroke-width: ${0.8 * large}` }), text(next, o.width, o.words, RED))
      shown.push(g)
      next += o.width + gap
    }
    if (measuring && pin.near === main.near) {
      const first = piece(says(pin.t))
      const at = Math.max(left - 2, Math.min(X(pin.t) - first.width / 2, Math.max(left, right - first.width + 2)))
      if (at + first.width < x - 2 || at > x + all + 2) { taken.push([at, at + first.width]); shown.push(make('rect', { x: at, y, width: first.width, height, rx: 3 * large, style: `fill: ${RED}` }), text(at, first.width, first.words, 'var(--w-paper)')) }
    }
    // Of a word of which a part would look out from under it nothing is shown.
    for (const w of this.wordsOf(r, matrix)) if (w.bottom - 2 > y && w.top + 2 < top - 1 && taken.some(([a, b]) => w.left < b && w.right > a)) out.push(make('rect', { x: w.left - 1, y: w.top, width: w.width + 2, height: w.height, style: 'fill: var(--w-paper)' }))
    out.push(...shown)
  }
}

/** On the pages of documents. `drawnOf`: the code of a drawing; `writing`: a click may mean something else otherwise. */
export function watchWaves(content: HTMLElement, codeOf: (svg: SVGSVGElement) => string | undefined, writing: () => boolean, say: (words: string) => void, offers: () => Offer[]): WaveCursor {
  const cursor = new WaveCursor(codeOf, offers)
  let told = false
  const waveAt = (e: MouseEvent) => (e.target as Element).closest<SVGSVGElement>('.md-preview svg.md-wave')
  const go = (e: MouseEvent) => {
    const svg = e.buttons & 1 && e.type !== 'mousedown' ? null : waveAt(e)
    const over = cursor.move(svg, e.clientX, e.clientY)
    if (svg) svg.style.cursor = over && writing() ? 'crosshair' : ''
    return over
  }
  content.addEventListener('pointermove', go, { passive: true })
  content.addEventListener('pointerleave', () => cursor.move(null))
  content.addEventListener('mousedown', (e) => {
    if (e.button || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !writing()) return
    if (cursor.choose(e.target as Element)) { e.preventDefault(); e.stopImmediatePropagation(); return }
    if (!go(e)) return
    // The second click of two opens the source, as one beside the signals does.
    if (e.detail > 1) { cursor.clear(); cursor.move(null); return }
    e.preventDefault()
    e.stopImmediatePropagation()
    cursor.press()
    if (!told) { told = true; say(tr('已定住，移动鼠标看相差多少，再点一下圈出这一段。Ctrl+C 复制，Esc 去掉，双击改源码', 'Left there: move the mouse to measure from it, and click again to end that. Ctrl+C copies it, Esc takes it away, a double click opens the source')) }
  }, true)
  return cursor
}
