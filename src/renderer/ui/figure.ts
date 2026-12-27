/** A picture or diagram by itself, as large as the window: the wheel brings it nearer, and it can be pushed about. */
import { tr } from '../../shared/i18n'
import { h } from './dom'
import { Paper } from './paper'
import { type Measured, type Offer, WaveCursor } from './wave-cursor'

const EDGE = 48
/** Of a drawing, which stays sharp, and of a picture made of pixels. */
const [LARGEST, LARGEST_PICTURE] = [3, 1.5]

export class FigureView {
  private place = h('div', { className: 'figure-place' })
  private hint = h('div', { className: 'figure-hint' })
  private el = h('div', { id: 'figure', hidden: true, role: 'dialog', ariaLabel: tr('放大的图', 'Enlarged figure') }, this.place, this.hint)
  private paper = new Paper(this.place, '#write { max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; } #write > * { display: block !important; margin: 0 !important; max-width: none !important; max-height: none !important; }')
  /** Size at 1, how much larger it is shown, and where its corner is. */
  private at = { width: 0, height: 0, scale: 1, x: 0, y: 0 }

  private code = ''
  /** What can be done here with something that has been measured: the source is not at hand. */
  private cursor = new WaveCursor(() => this.code, () => this.offers())

  constructor(private theme: () => string, private offers: () => Offer[]) {
    document.body.append(this.el)
    this.el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX, e.clientY); this.read(e) }, { passive: false })
    this.el.addEventListener('pointermove', (e) => { if (!e.buttons) this.read(e) })
    this.el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (e.button || this.cursor.choose(e.composedPath()[0] as Element)) return
      const [x, y] = [e.clientX, e.clientY]
      const from = { ...this.at }
      let moved = false
      const move = (m: PointerEvent) => {
        moved ||= Math.hypot(m.clientX - x, m.clientY - y) > 4
        if (moved) { this.cursor.move(null); this.at.x = from.x + m.clientX - x; this.at.y = from.y + m.clientY - y; this.draw() }
      }
      this.el.setPointerCapture(e.pointerId)
      this.el.addEventListener('pointermove', move)
      this.el.addEventListener('lostpointercapture', () => { this.el.removeEventListener('pointermove', move); if (!moved) { if (this.cursor.isOver) this.cursor.press(); else this.close() } }, { once: true })
    })
    window.addEventListener('resize', () => this.close())
  }

  get isOpen(): boolean { return !this.el.hidden }

  private read(e: MouseEvent): void {
    const svg = this.code ? (e.composedPath()[0] as Element).closest<SVGSVGElement>('svg.md-wave') : null
    this.el.style.cursor = this.cursor.move(svg, e.clientX, e.clientY) ? 'crosshair' : ''
  }
  get measured(): Measured | null { return this.isOpen ? this.cursor.measured() : null }
  /** One step back: first what has been left on the diagram, then the diagram. */
  back(): void { if (!this.cursor.clear()) this.close() }

  /** `code`: what a diagram was made of. */
  async open(figure: Element, code = ''): Promise<void> {
    const box = figure.getBoundingClientRect()
    if (!box.width || !box.height) return
    const copy = figure.cloneNode(true) as HTMLElement | SVGElement
    const picture = figure instanceof HTMLImageElement
    const view = figure instanceof SVGSVGElement ? figure.viewBox.baseVal : null
    const [width, height] = picture ? [figure.naturalWidth || box.width, figure.naturalHeight || box.height] : view?.width ? [view.width, view.height] : [box.width, box.height]
    for (const x of ['width', 'height', 'title']) copy.removeAttribute(x)
    this.code = figure.matches('svg.md-wave') ? code : ''
    this.hint.textContent = (this.code ? tr('单击定住游标，再移动看相差多少，Ctrl+C 复制；', 'Click to leave the line there and measure from it, Ctrl+C to copy; ') : '') + tr('滚轮缩放，拖动移动，', 'wheel to zoom, drag to move, ') + (this.code ? tr('单击旁边或 Esc 关闭', 'click beside it or Esc to close') : tr('单击或 Esc 关闭', 'click or Esc to close'))
    // Mermaid keeps the colours there as well.
    for (const x of ['max-width', 'max-height', 'margin', 'vertical-align']) copy.style.removeProperty(x)
    copy.querySelector('.w-cursor')?.remove()
    copy.style.cursor = copy.style.overflow = ''
    copy.style.width = copy.style.height = '100%'
    // The frame of a picture says how it lies on the paper.
    const frame = picture ? figure.closest<HTMLElement>('.md-image') : null
    let shown: Node = copy
    if (frame) { const f = shown = frame.cloneNode(false) as HTMLElement; f.removeAttribute('data-caption'); f.removeAttribute('data-word'); f.style.cssText = `width: 100%; height: 100%; ${frame.style.cssText.match(/--lift:[^;]+;?/)?.[0] ?? ''}`; f.append(copy) }
    await this.paper.dress(this.theme())
    this.paper.write.replaceChildren(shown)
    const room = [innerWidth - 2 * EDGE, innerHeight - 2 * EDGE]
    const scale = Math.min(room[0] / width, room[1] / height, picture ? LARGEST_PICTURE : LARGEST)
    this.at = { width, height, scale, x: (innerWidth - width * scale) / 2, y: (innerHeight - height * scale) / 2 }
    this.draw()
    this.el.hidden = false
  }
  close(): void { this.el.hidden = true; this.paper.write.replaceChildren() }

  /** The point of the figure below the pointer stays there. */
  private zoom(by: number, x: number, y: number): void {
    const { at } = this
    const scale = Math.min(12, Math.max(.1, at.scale * by))
    const real = scale / at.scale
    this.at = { ...at, scale, x: x - (x - at.x) * real, y: y - (y - at.y) * real }
    this.draw()
  }
  /** Drawn at its real size and not stretched, or its lines would be blurred. */
  private draw(): void {
    const { width, height, scale, x, y } = this.at
    this.paper.write.style.cssText = `width: ${width * scale}px; height: ${height * scale}px`
    this.place.style.transform = `translate(${x}px, ${y}px)`
  }
}
