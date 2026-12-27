/**
 * A drawing as a file of its own. What it looks like comes from stylesheets and variables of the page, its arrows are markers and
 * the words in a flowchart are HTML; Word, PowerPoint and Inkscape know little of that. So every element gets its looks written
 * on it, markers are drawn where they stand, and words become text, each where the page has it.
 */
const SVG = 'http://www.w3.org/2000/svg'

/** What goes on to the elements within, and what it is if nobody says anything. */
const INHERITED: Record<string, string> = {
  fill: 'rgb(0, 0, 0)', 'fill-opacity': '1', 'fill-rule': 'nonzero', stroke: 'none', 'stroke-opacity': '1', 'stroke-width': '1px', 'stroke-dasharray': 'none', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter',
  'font-family': '', 'font-size': '', 'font-weight': '400', 'font-style': 'normal', 'text-anchor': 'start'
}
const OWN: Record<string, string> = { opacity: '1', 'stop-color': 'rgb(0, 0, 0)', 'stop-opacity': '1' }
const LOOKS = [...Object.keys(INHERITED), ...Object.keys(OWN)]
const COLOURS = new Set(['fill', 'stroke', 'stop-color'])
const TEXT = new Set(['text', 'tspan'])
/** White around it. */
const EDGE = 8

type Looks = Record<string, string>
const round = (v: number): string => String(Math.round(v * 1000) / 1000)
const plain = (v: string): string => v.replace(/(-?[\d.]+(?:e-?\d+)?)px/g, (_m, x) => round(Number(x)))

const colours = new Map<string, [hex: string, alpha: number]>()
let ink: CanvasRenderingContext2D | null = null
/** Any colour that a stylesheet can have, as every program reads it. */
function colourOf(v: string): [hex: string, alpha: number] {
  let known = colours.get(v)
  if (!known) {
    ink ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }) as unknown as CanvasRenderingContext2D
    ink.clearRect(0, 0, 1, 1)
    ink.fillStyle = v
    ink.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data
    colours.set(v, known = ['#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join(''), Math.round(a / 2.55) / 100])
  }
  return known
}

const looksOf = (el: Element): Looks => { const s = getComputedStyle(el); return Object.fromEntries(LOOKS.map((k) => [k, s.getPropertyValue(k)])) }
/** Writes what is different from what the element would have anyway. */
function dress(el: Element, own: Looks, outer: Looks): void {
  for (const k of LOOKS) {
    el.removeAttribute(k)
    if (own[k] === (outer[k] ?? OWN[k]) || k.startsWith('font') && !own[k]) continue
    if (!COLOURS.has(k) || /^(?:none|url)/.test(own[k])) { el.setAttribute(k, plain(own[k])); continue }
    const [hex, alpha] = colourOf(own[k])
    el.setAttribute(k, alpha ? hex : 'none')
    if (alpha && alpha < 1) own[`${k.replace(/-color$/, '')}-opacity`] = round(alpha * Number(own[`${k.replace(/-color$/, '')}-opacity`]))
  }
  for (const k of ['fill-opacity', 'stroke-opacity', 'stop-opacity']) if (own[k] !== (outer[k] ?? '1')) el.setAttribute(k, own[k])
}
const inherited = (own: Looks): Looks => Object.fromEntries(Object.keys(INHERITED).map((k) => [k, own[k]]))
const make = (name: string, attrs: Record<string, string>): SVGElement => { const el = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el }

/** Ascent of a font as a share of its height. */
function ascent(style: CSSStyleDeclaration): number {
  colourOf('black')
  ink!.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const { fontBoundingBoxAscent: a, fontBoundingBoxDescent: d } = ink!.measureText('x')
  return a / (a + d)
}
/** HTML within a drawing, as text and boxes where the page has them. */
function wordsOf(frame: Element, outer: Looks): SVGElement {
  const g = make('g', {})
  const back = (frame.parentNode as SVGGraphicsElement).getScreenCTM()!.inverse()
  const at = (r: DOMRect) => { const [p, q] = [new DOMPoint(r.left, r.top), new DOMPoint(r.right, r.bottom)].map((d) => d.matrixTransform(back)); return { x: p.x, y: p.y, width: q.x - p.x, height: q.y - p.y } }
  const box = (r: DOMRect, colour: string, radius = 0) => {
    const [hex, alpha] = colourOf(colour)
    const { x, y, width, height } = at(r)
    if (!alpha || !(width > 0 && height > 0)) return
    g.append(make('rect', { x: round(x), y: round(y), width: round(width), height: round(height), fill: hex, stroke: 'none', ...(alpha < 1 && { 'fill-opacity': round(alpha) }), ...(radius && { rx: round(radius) }) }))
  }
  const doc = frame.ownerDocument
  const range = doc.createRange()
  const look = (node: Node): void => {
    if (node instanceof doc.defaultView!.Element) {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' && !node.children.length) return
      const r = node.getBoundingClientRect()
      box(r, style.backgroundColor, parseFloat(style.borderTopLeftRadius) || 0)
      // The line of a fraction is one.
      const line = parseFloat(style.borderBottomWidth)
      if (line && style.borderBottomStyle !== 'none') box(new DOMRect(r.left, r.bottom - line, r.width, line), style.borderBottomColor)
      node.childNodes.forEach(look)
      return
    }
    const text = node.nodeValue ?? ''
    if (node.nodeType !== Node.TEXT_NODE || !text.trim()) return
    const style = getComputedStyle(node.parentElement!)
    const put = (words: string, first: DOMRect) => {
      if (!words.trim()) return
      const { x, y, height } = at(first)
      const lead = /^\s*/.exec(words)![0].length
      const el = make('text', { x: round(x), y: round(y + height * ascent(style)) })
      dress(el, { ...inherited(outer), stroke: 'none', 'stroke-width': outer['stroke-width'], fill: style.color, 'fill-opacity': '1', 'font-family': style.fontFamily, 'font-size': style.fontSize, 'font-weight': style.fontWeight, 'font-style': style.fontStyle, 'text-anchor': 'start', opacity: '1', 'stop-color': OWN['stop-color'], 'stop-opacity': '1' }, outer)
      el.textContent = words.slice(lead).trimEnd()
      g.append(el)
    }
    let [words, first, last]: [string, DOMRect | null, DOMRect | null] = ['', null, null]
    for (let i = 0; i < text.length; i++) {
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const r = range.getClientRects()[0]
      if (!r) continue
      if (last && Math.abs(r.top - last.top) > last.height / 2) { put(words, first!); words = ''; first = null }
      // Blanks at the beginning say nothing about where the words begin.
      if (!first && /\s/.test(text[i])) continue
      first ??= r
      last = r
      words += text[i]
    }
    if (first) put(words, first)
  }
  frame.childNodes.forEach(look)
  return g
}

/** The arrow heads of a line, drawn. */
function headsOf(line: SVGGeometryElement, style: CSSStyleDeclaration, copyOf: Map<Element, Element>): SVGElement[] {
  const length = line.getTotalLength?.() ?? 0
  if (!length) return []
  return (['start', 'end'] as const).flatMap((where) => {
    const id = /^url\("?#(.+?)"?\)$/.exec(style.getPropertyValue(`marker-${where}`))?.[1]
    const marker = id && [...line.ownerSVGElement!.querySelectorAll('marker')].find((m) => m.id === id)
    if (!marker) return []
    const near = Math.min(length / 2, 0.5)
    const [p, q] = where === 'end' ? [line.getPointAtLength(length), line.getPointAtLength(length - near)] : [line.getPointAtLength(0), line.getPointAtLength(near)]
    const orient = marker.getAttribute('orient') ?? '0'
    const along = Math.atan2(p.y - q.y, p.x - q.x) * 180 / Math.PI
    const angle = !orient.startsWith('auto') ? parseFloat(orient) || 0 : where === 'end' || orient === 'auto-start-reverse' ? along : along + 180
    const view = marker.viewBox.baseVal
    const [w, h] = [marker.markerWidth.baseVal.value, marker.markerHeight.baseVal.value]
    const scale = (view?.width ? Math.min(w / view.width, h / view.height) : 1) * (marker.getAttribute('markerUnits') === 'userSpaceOnUse' ? 1 : parseFloat(style.strokeWidth) || 1)
    const g = make('g', { transform: `translate(${round(p.x)} ${round(p.y)}) rotate(${round(angle)}) scale(${round(scale)}) translate(${round(-marker.refX.baseVal.value)} ${round(-marker.refY.baseVal.value)})` })
    const own = looksOf(marker)
    dress(g, { ...own, opacity: '1' }, {})
    // Of a line that is drawn in dashes the head is whole.
    for (const child of copyOf.get(marker)!.children) g.append(child.cloneNode(true))
    for (const el of [g, ...g.querySelectorAll('*')]) for (const k of ['fill', 'stroke']) if (el.getAttribute(k)?.startsWith('context-')) el.setAttribute(k, colourOf(style.stroke)[0])
    return [g]
  })
}

/** `svg` has to be on a page, where it looks as the file is to look. */
export function flatSvg(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const [all, copies] = [svg, copy].map((x) => [x, ...x.querySelectorAll('*')])
  const copyOf = new Map(all.map((x, i) => [x, copies[i]]))
  const looks = new Map<Element, Looks>()
  const gone: Element[] = []
  const later: (() => void)[] = []
  let clips = 0
  for (const el of all) {
    const to = copyOf.get(el)!
    if (el.namespaceURI !== SVG || el.localName === 'style' || el.localName === 'script') { gone.push(to); continue }
    const parent = el === svg ? null : looks.get(el.parentElement!)
    if (el !== svg && !parent) continue
    const style = getComputedStyle(el)
    if (style.display === 'none' && !el.closest('defs, marker, clipPath, linearGradient, radialGradient, pattern, symbol') && el.localName !== 'title' || style.visibility === 'hidden' && !el.children.length && el.localName !== 'title') { gone.push(to); continue }
    const own = looksOf(el)
    looks.set(el, own)
    if (el.localName === 'foreignObject') { const g = wordsOf(el, inherited(parent!)); later.push(() => to.replaceWith(g)); continue }
    if (el.localName === 'title' || el.localName === 'desc') { for (const { name } of [...to.attributes]) to.removeAttribute(name); continue }
    const [bends, order, space] = [[style.getPropertyValue('rx'), style.getPropertyValue('ry')], style.getPropertyValue('paint-order'), style.whiteSpace]
    dress(to, { ...own }, parent ? inherited(parent) : INHERITED)
    // A shadow is something few programs know.
    if (!style.filter.startsWith('url')) to.removeAttribute('filter')
    if (el.localName === 'rect') ['rx', 'ry'].forEach((k, i) => { if (/^[\d.]+px$/.test(bends[i]) && parseFloat(bends[i])) to.setAttribute(k, plain(bends[i])) })
    if (TEXT.has(el.localName)) {
      if (/^(?:pre|break)/.test(space) && /^\s|\s$|\s{2}/.test(el.textContent)) to.setAttribute('xml:space', 'preserve')
      // Not every program knows where the middle of a letter is.
      if (el.localName === 'text' && el.textContent.trim()) {
        const text = el as SVGTextElement
        const parts = [text, ...text.querySelectorAll<SVGElement>('tspan')]
        const before = text.getBBox().y
        const kept = parts.map((x) => x.getAttribute('style'))
        for (const x of parts) { x.style.setProperty('dominant-baseline', 'auto', 'important'); x.style.setProperty('alignment-baseline', 'auto', 'important') }
        const by = before - text.getBBox().y
        parts.forEach((x, i) => { if (kept[i] === null) x.removeAttribute('style'); else x.setAttribute('style', kept[i]) })
        if (Math.abs(by) > 0.01) to.setAttribute('transform', `${to.getAttribute('transform') ?? ''} translate(0 ${round(by)})`.trim())
        // The ground around the letters lies below them.
        if (order.startsWith('stroke') && own.stroke !== 'none') later.push(() => {
          const ground = to.cloneNode(true) as Element
          for (const x of ground.querySelectorAll('title')) x.remove()
          to.before(ground)
          for (const x of [to, ...to.querySelectorAll('tspan')]) for (const k of ['stroke', 'stroke-width', 'stroke-linejoin', 'stroke-opacity']) x.removeAttribute(k)
          to.setAttribute('stroke', 'none')
        })
      }
    }
    if (el instanceof svg.ownerDocument.defaultView!.SVGGeometryElement && !el.closest('marker')) {
      const heads = headsOf(el, style, copyOf)
      if (heads.length) later.push(() => { const transform = to.getAttribute('transform'); const g = transform ? make('g', { transform }) : null; if (g) { g.append(...heads); to.after(g) } else to.after(...heads) })
    }
    // A drawing within the drawing is only there to cut off what leads out of it.
    if (el !== svg && el.localName === 'svg') {
      const id = `part-${++clips}`
      const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((k) => to.getAttribute(k) ?? '0')
      later.push(() => {
        const [clip, g] = [make('clipPath', { id }), make('g', { 'clip-path': `url(#${id})` })]
        clip.append(make('rect', { x, y, width, height }))
        for (const k of LOOKS) if (to.hasAttribute(k)) g.setAttribute(k, to.getAttribute(k)!)
        g.append(...to.childNodes)
        to.replaceWith(clip, g)
      })
    }
  }
  // Heads are copies of markers that are ready by now.
  for (const f of later) f()
  for (const x of gone) x.remove()
  for (const x of copy.querySelectorAll('marker')) x.remove()
  for (const x of [copy, ...copy.querySelectorAll('*')]) for (const { name } of [...x.attributes]) if (/^(?:class|style|role|tabindex|data-.*|aria-.*|marker-.*|dominant-baseline|alignment-baseline|paint-order|look|name|et)$/.test(name)) x.removeAttribute(name)
  // Nothing points to them any more.
  const used = new Set([...copy.outerHTML.matchAll(/(?:url\(|href=")(?:&quot;)?#([^")&]+)/g)].map((m) => m[1]))
  for (const x of copy.querySelectorAll('[id]')) if (!used.has(x.id)) x.removeAttribute('id')
  for (const x of [...copy.querySelectorAll('defs, g')].reverse()) if (!x.children.length) x.remove()
  copy.removeAttribute('id')
  // To what there is to see: some drawings have wide margins.
  const view = svg.viewBox.baseVal
  const whole = view?.width ? view : { x: 0, y: 0, width: svg.width.baseVal.value, height: svg.height.baseVal.value }
  const seen = svg.getBBox()
  // By whole points, so that a line is as sharp as it was.
  const [x, y] = [Math.floor(Math.max(whole.x, seen.x)) - EDGE, Math.floor(Math.max(whole.y, seen.y)) - EDGE]
  const [right, bottom] = [Math.ceil(Math.min(whole.x + whole.width, seen.x + seen.width)) + EDGE, Math.ceil(Math.min(whole.y + whole.height, seen.y + seen.height)) + EDGE]
  const [width, height] = [right - x, bottom - y]
  copy.setAttribute('xmlns', SVG)
  copy.setAttribute('width', round(width))
  copy.setAttribute('height', round(height))
  copy.setAttribute('viewBox', [x, y, width, height].map(round).join(' '))
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(copy) + '\n'
}
