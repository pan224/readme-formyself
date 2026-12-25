/** The seal at the end of an exported document: a name of the author's, cut out of a block of cinnabar. */
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** So many signs are still legible. */
export const MOST = 9
const MOST_LETTERS = 24

/**
 * What stands on the seal: the signs in columns from right to left as they are read, the shorter ones first, so that
 * of a name of three the first has a column to itself. Other scripts stay a line. Null if there is nothing to cut.
 */
export function cutting(text: string): { columns: string[][] } | { line: string } | null {
  const words = text.trim().replace(/\s+/g, ' ')
  if (!words) return null
  if (!HAN.test(words)) return { line: [...words].slice(0, MOST_LETTERS).join('') }
  const signs = [...words].filter((c) => c.trim()).slice(0, MOST)
  const count = signs.length <= 2 ? 1 : signs.length <= 6 ? 2 : 3
  const columns: string[][] = []
  let at = 0
  for (let i = 0; i < count; i++) { const n = Math.floor((signs.length - at) / (count - i)); columns.push(signs.slice(at, at + n)); at += n }
  return { columns }
}

/** Sizes in pixels of the page; it is drawn so many times larger, to be sharp on paper. */
const [SCALE, EDGE, GAP, CELL] = [4, 5.5, 2.5, 25]
const CLERICAL = 'LiSu, STLiti, STXinwei, "Noto Serif SC", STZhongsong, SimSun, "Malgun Gothic", serif'

/** The same numbers for the same name: it is one stone, not a new one for each document. */
function chance(name: string): () => number {
  let s = 7
  for (const c of name) s = (Math.imul(s, 31) + c.codePointAt(0)!) | 0
  return () => { s = (Math.imul(s, 1103515245) + 12345) | 0; return ((s >>> 16) & 0x7fff) / 0x7fff }
}

/** A block of stone with corners that have been knocked off a little, never quite straight. */
function block(p: CanvasRenderingContext2D, w: number, h: number, next: () => number): void {
  const r = 3.2
  const points: [number, number][] = []
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(3, Math.round(Math.hypot(x1 - x0, y1 - y0) / 7))
    for (let i = 0; i <= n; i++) {
      const off = i % n ? (next() - 0.5) * 0.9 : 0
      const t = i / n
      points.push([x0 + (x1 - x0) * t + (y0 === y1 ? 0 : off), y0 + (y1 - y0) * t + (y0 === y1 ? off : 0)])
    }
  }
  side(r, 0.6, w - r, 0.6); side(w - 0.6, r, w - 0.6, h - r); side(w - r, h - 0.6, r, h - 0.6); side(0.6, h - r, 0.6, r)
  p.beginPath()
  points.forEach(([x, y], i) => { if (i) p.lineTo(x, y); else p.moveTo(x, y) })
  p.closePath()
  p.lineJoin = 'round'
  p.fill()
}

interface Seal { canvas: HTMLCanvasElement; width: number; height: number; name: string }

/** Draws it. `across`: in a picture as wide as this with the seal at its right edge, for formats that cannot be told to put it there. */
export function drawSeal(text: string, across = 0): Seal | null {
  const cut = cutting(text)
  if (!cut) return null
  const canvas = document.createElement('canvas')
  const p = canvas.getContext('2d')!
  const letters = '600 22px Constantia, Georgia, serif'
  let [w, h] = [0, 38]
  if ('line' in cut) { p.font = letters; w = Math.ceil(p.measureText(cut.line).width) + 24 } else {
    const { columns } = cut
    const [wide, down] = [columns.length, Math.max(...columns.map((c) => c.length))]
    // One alone would be a stamp for ants.
    const cell = wide * down === 1 ? CELL * 1.5 : CELL
    ;[w, h] = [wide * cell + (wide - 1) * GAP + 2 * EDGE, down * cell + (down - 1) * GAP + 2 * EDGE]
  }
  const width = Math.max(w, across)
  canvas.width = Math.round(width * SCALE)
  canvas.height = Math.round(h * SCALE)
  p.scale(SCALE, SCALE)
  p.translate(width - w, 0)
  // One colour, as seals have, which also keeps the picture small.
  p.fillStyle = '#c13620'
  const next = chance('line' in cut ? cut.line : cut.columns.flat().join(''))
  block(p, w, h, next)

  // What is cut away is the paper, whatever colour that has.
  p.globalCompositeOperation = 'destination-out'
  p.textBaseline = 'alphabetic'
  if ('line' in cut) {
    p.font = letters
    const m = p.measureText(cut.line)
    p.fillText(cut.line, 12, (h + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2)
  } else {
    p.font = `100px ${CLERICAL}`
    p.lineWidth = 3.4
    p.lineJoin = 'round'
    const wide = (w - 2 * EDGE - (cut.columns.length - 1) * GAP) / cut.columns.length
    cut.columns.forEach((column, i) => {
      const x = w - EDGE - (i + 1) * wide - i * GAP
      const high = (h - 2 * EDGE - (column.length - 1) * GAP) / column.length
      column.forEach((sign, k) => {
        const m = p.measureText(sign)
        const [bw, bh] = [m.actualBoundingBoxLeft + m.actualBoundingBoxRight, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent]
        if (!bw || !bh) return
        // A sign fills its field, but 一 stays a stroke.
        const [sx, sy] = [Math.min(wide / bw, wide / 74), Math.min(high / bh, high / 74)]
        p.save()
        p.translate(x + (wide - bw * sx) / 2, EDGE + k * (high + GAP) + (high - bh * sy) / 2)
        p.scale(sx, sy)
        p.fillText(sign, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent)
        p.strokeText(sign, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent)
        p.restore()
      })
    })
  }
  // Here and there the ink did not take.
  for (let i = 0; i < w * h / 190; i++) { p.beginPath(); p.arc(next() * w, next() * h, 0.2 + next() * 0.45, 0, 7); p.fill() }
  return { canvas, width: Math.round(width), height: Math.round(h), name: 'line' in cut ? cut.line : cut.columns.flat().join('') }
}
