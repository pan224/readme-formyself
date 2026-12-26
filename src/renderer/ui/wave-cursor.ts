/**
 * Reads a timing diagram like a waveform viewer: a line goes with the mouse and says which moment it is and what every signal
 * is at then. A click leaves it there, and from then on the way to the mouse is measured. Nothing of it is in the document.
 */
import { between, momentAt, nearest, type Plan, rounded, valueAt } from '../editor/wave-read'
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

interface Reading { svg: SVGSVGElement; plan: Plan; layer: SVGElement; pin: number | null; at: number | null }

export class WaveCursor {
  private known = new WeakMap<SVGSVGElement, Reading | null>()
  private now: Reading | null = null
  private pinned = new Set<Reading>()
  private lib: typeof import('../editor/wave') | null = null

  /** `codeOf`: what a drawing was made of. */
  constructor(private codeOf: (svg: SVGSVGElement) => string | undefined) {}

  private read(svg: SVGSVGElement): Reading | null {
    let r = this.known.get(svg)
    if (r !== undefined) return r
    // It has been loaded already, or there would be no drawing.
    if (!this.lib) { void import('../editor/wave').then((lib) => { this.lib = lib }); return null }
    const code = this.codeOf(svg)
    let plan: Plan | null = null
    try { plan = code ? this.lib.planOf(code) : null } catch { /* Then there is nothing to be read. */ }
    r = plan?.rows.length ? { svg, plan, layer: make('g', { class: 'w-cursor', style: `pointer-events: none; font: 600 ${SIZE}px ${FONT}; font-variant-numeric: tabular-nums` }), pin: null, at: null } : null
    this.known.set(svg, r)
    return r
  }

  /** The mouse is there, or nowhere. True if it is over the signals of a diagram. */
  move(svg: SVGSVGElement | null, x = 0, y = 0): boolean {
    const r = svg && this.read(svg)
    const matrix = r?.svg.getScreenCTM()
    let at: number | null = null
    if (r && matrix) {
      const { plan } = r
      const spot = new DOMPoint(x, y).matrixTransform(matrix.inverse())
      const t = plan.from + (spot.x - plan.x) / plan.cell
      const slack = 5 / matrix.a / plan.cell
      const row = plan.rows.findIndex((middle) => Math.abs(spot.y - middle) <= ROW)
      if (t >= plan.from - slack && t <= plan.to + slack && spot.y >= plan.rows[0] - ROW && spot.y <= plan.rows.at(-1)! + ROW) {
        const grain = 1 / matrix.a / plan.cell
        at = nearest(plan, t, row, REACH * grain) ?? rounded(plan.count, Math.min(plan.to, Math.max(plan.from, t)), grain)
      }
    }
    if (this.now && this.now !== r) { this.now.at = null; this.draw(this.now) }
    this.now = at === null ? null : r
    if (r && (r.at !== at)) { r.at = at; this.draw(r) }
    return at !== null
  }
  /** Over the signals of a diagram. */
  get isOver(): boolean { return this.now !== null }
  /** Leaves the line where it is, or takes away the one that has been left there. */
  press(): void {
    const { now: r } = this
    if (!r || r.at === null) return
    if (r.pin === r.at) { this.drop(r); return }
    r.pin = r.at
    this.pinned.add(r)
    this.draw(r)
  }
  private drop(r: Reading): void { r.pin = null; this.pinned.delete(r); this.draw(r) }
  /** Takes away what has been left. False if nobody can see any. */
  clear(): boolean {
    const seen = [...this.pinned].filter((r) => r.svg.isConnected && r.svg.checkVisibility() && (({ top, bottom }) => bottom > 0 && top < innerHeight)(r.svg.getBoundingClientRect()))
    for (const r of this.pinned) this.drop(r)
    return seen.length > 0
  }

  private draw(r: Reading): void {
    const { svg, plan, layer, pin, at } = r
    const matrix = svg.getScreenCTM()
    const shown = at ?? pin
    if (shown === null || !matrix) { layer.remove(); svg.style.overflow = ''; return }
    if (layer.parentNode !== svg) svg.append(layer)
    svg.style.overflow = 'visible'
    // A diagram that is shown small has words nobody could read. Those of the line can be read all the same, as far as the signals leave room.
    const large = Math.max(1, 1 / matrix.a)
    const k = Math.min(2, large)
    const grain = 1 / matrix.a / plan.cell
    const size = SIZE * k
    const [top, bottom] = [plan.rows[0] - ROW, plan.rows.at(-1)! + ROW]
    const X = (t: number) => plan.x + (t - plan.from) * plan.cell
    const [left, right] = [X(plan.from), X(plan.to)]
    const out: SVGElement[] = []
    const line = (t: number, more: Attrs = {}) => out.push(make('path', { d: `M${X(t).toFixed(2)} ${top - 1}V${bottom}`, style: `fill: none; stroke: ${RED}; stroke-width: ${1.1 * large}`, ...more }))
    const label = (t: number, words: string): [number, number, SVGElement[]] => {
      const w = wide(words, SIZE * large) + 10 * large
      const height = HEIGHT * large
      const x = Math.max(left - 2, Math.min(X(t) - w / 2, Math.max(left, right - w + 2)))
      return [x, x + w, [
        make('rect', { x, y: top - height - 1, width: w, height, rx: 3 * large, style: `fill: ${RED}` }),
        make('text', { x: x + w / 2, y: top - height * 0.27 - 1, 'text-anchor': 'middle', style: `fill: var(--w-paper); font-size: ${SIZE * large}px` }, words)
      ]]
    }
    const measured = pin !== null && at !== null && at !== pin
    if (measured) out.push(make('rect', { x: Math.min(X(pin), X(at)), y: top, width: Math.abs(X(at) - X(pin)), height: bottom - top, style: `fill: ${RED}; opacity: .07` }))
    if (pin !== null) line(pin, at === null ? {} : { 'stroke-dasharray': '4 2.5' })
    if (at !== null && at !== pin) line(at)

    const values = size * matrix.a < 7 ? [] : plan.lanes.map((l) => valueAt(l, shown))
    const room = Math.max(...values.map((v) => (v ? wide(v, size) + 8 * k : 0)))
    const side = X(shown) + 3 * k + room > right + 2 && X(shown) - left > room ? -1 : 1
    values.forEach((v, i) => {
      if (!v) return
      const w = wide(v, size) + 7 * k
      const x = side > 0 ? X(shown) + 3 * k : X(shown) - 3 * k - w
      const h = Math.min(HEIGHT * k, 2 * ROW - 2)
      out.push(make('rect', { x, y: plan.rows[i] - h / 2, width: w, height: h, rx: 2 * k, style: `fill: var(--w-paper); stroke: ${RED}; stroke-width: ${0.6 * k}; opacity: .93` }),
        make('text', { x: x + w / 2, y: plan.rows[i] + size * 0.36, 'text-anchor': 'middle', style: `fill: var(--w-ink); font-size: ${size}px` }, v))
    })

    const says = (t: number) => momentAt(plan.count, t, plan.from, grain)
    const main = label(shown, says(shown) + (measured ? '\u2002' + between(plan, pin, at, grain) : ''))
    if (measured) { const other = label(pin, says(pin)); if (other[1] < main[0] - 2 || other[0] > main[1] + 2) out.push(...other[2]) }
    out.push(...main[2])
    layer.replaceChildren(...out)
  }
}

/** On the pages of documents. `drawnOf`: the code of a drawing; `writing`: a click may mean something else otherwise. */
export function watchWaves(content: HTMLElement, codeOf: (svg: SVGSVGElement) => string | undefined, writing: () => boolean, say: (words: string) => void): WaveCursor {
  const cursor = new WaveCursor(codeOf)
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
    if (e.button || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !writing() || !go(e)) return
    // The second click of two opens the source, as one beside the signals does.
    if (e.detail > 1) { cursor.clear(); cursor.move(null); return }
    e.preventDefault()
    e.stopImmediatePropagation()
    cursor.press()
    if (!told) { told = true; say(tr('已定住，移动鼠标看相差多少。按 Esc 去掉，双击改源码', 'Left there: move the mouse to measure from it. Esc takes it away, a double click opens the source')) }
  }, true)
  return cursor
}
