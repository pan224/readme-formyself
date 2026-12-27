/** Pictures with a light ground, such as charts and screenshots. On the page they are printed on the paper: what is white in them is the paper. */

export interface Ground {
  /** How much brighter it takes for the ground to be white. */
  lift: number
  /** Made of lines, letters and plain areas, so that at night it can be light on dark. Not so photos and maps of colours. */
  art: boolean
}

/** Looks at the pixels of a small copy. Null if the picture is not on a light ground. */
export function judge(data: Uint8ClampedArray, w: number, h: number): Ground | null {
  if (w < 8 || h < 8) return null
  const size = w * h
  // What is transparent shows the paper, and dark lines in it would not be seen at night.
  const on = (i: number, c: number) => 255 + (data[4 * i + c] - 255) * data[4 * i + 3] / 255
  // Three pixels wide and not quite at the edge, where a window has its border.
  const ring: number[] = []
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (Math.min(x, y, w - 1 - x, h - 1 - y) <= 3) ring.push(y * w + x)
  const median = (c: number) => ring.map((i) => on(i, c)).sort((a, b) => a - b)[ring.length >> 1]
  const ground = [median(0), median(1), median(2)]
  const dark = Math.min(...ground)
  if (dark < 222 || Math.max(...ground) - dark > 14) return null
  const least = Float32Array.from({ length: size }, (_, i) => Math.min(on(i, 0), on(i, 1), on(i, 2)))
  const plain = (i: number) => least[i] >= dark - 10
  /** What is drawn on it. The greys of a window are part of the ground. */
  const deep = (i: number) => least[i] < dark - 40
  let light = 0
  let ink = 0
  for (let i = 0; i < size; i++) if (plain(i)) light++; else if (deep(i)) ink++
  // There has to be something on it, or it is a white area, or white lines for a dark page.
  if (light < .3 * size || ink < .001 * size || ring.filter((i) => least[i] >= dark - 20).length < .72 * ring.length) return null
  let near = 0
  let soft = 0
  const look = (a: number, b: number) => {
    if (!deep(a) || !deep(b)) return
    const d = Math.max(Math.abs(on(a, 0) - on(b, 0)), Math.abs(on(a, 1) - on(b, 1)), Math.abs(on(a, 2) - on(b, 2)))
    near++
    if (d > 2 && d <= 24) soft++
  }
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { look(y * w + x, y * w + x + 1); look(y * w + x, y * w + w + x) }
  // A photo has an area where neighbours differ a little. Lines and letters have no area, and that of a bar has one colour.
  const photo = soft > .09 * size || near > 1.7 * ink && soft > .15 * near
  return { lift: dark >= 254 ? 1 : 255 / dark, art: !photo }
}

/** Large enough to see lines, small enough to cost nothing. */
const SMALL = 160
async function look(url: string): Promise<Ground | null> {
  const r = await fetch(url)
  // Not there: it may have been moved since, see `seen`.
  if (!r.ok) throw new Error(String(r.status))
  const blob = await r.blob()
  if (blob.size > 40_000_000) return null
  let picture: CanvasImageSource & { width: number | SVGAnimatedLength; height: number | SVGAnimatedLength }
  let [w, h] = [0, 0]
  if (/svg/i.test(blob.type) || /\.svg$/i.test(url.replace(/\?.*/, ''))) {
    const img = new Image()
    const own = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'image/svg+xml' }))
    try { img.src = own; await img.decode() } finally { URL.revokeObjectURL(own) }
    picture = img
    ;[w, h] = [img.naturalWidth || 300, img.naturalHeight || 150]
  } else {
    // Decoded beside the page, which goes on meanwhile.
    const small = await createImageBitmap(blob, { resizeWidth: SMALL, resizeQuality: 'medium' })
    picture = small
    ;[w, h] = [small.width, small.height]
  }
  const by = Math.min(1, SMALL / w, 4 * SMALL / h)
  ;[w, h] = [Math.max(1, Math.round(w * by)), Math.max(1, Math.round(h * by))]
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  c.drawImage(picture, 0, 0, w, h)
  return judge(c.getImageData(0, 0, w, h).data, w, h)
}

const known = new Map<string, Ground | null>()
const asked = new Map<string, Promise<Ground | null>>()
const waiting: (() => void)[] = []
let busy = 0
/** Where a file is now that was moved before anybody had looked at it under its old address. */
const movedTo = new Map<string, string>()
const whereNow = (url: string): string => { for (let i = 0; i < 16 && movedTo.has(url); i++) url = movedTo.get(url)!; return url }
/** Looks at a picture where its file is now: that may be another place than when somebody asked, or when the reading began. */
async function seen(url: string): Promise<Ground | null> {
  const at = whereNow(url)
  try { return await look(at) } catch { return whereNow(url) === at ? null : seen(url) }
}

/** What is known about the picture at an address as the page loads it: undefined if nobody has looked yet. */
export const knownGround = (url: string): Ground | null | undefined => (canLook(url) ? known.get(url) : null)
/** Pictures on the web do not let themselves be read. */
const canLook = (url: string) => /^(?:cinnabar:\/\/file\/|data:image\/)/i.test(url)

export function groundOf(url: string): Promise<Ground | null> {
  if (!canLook(url)) return Promise.resolve(null)
  let answer = asked.get(url)
  if (!answer) {
    if (asked.size > 5000) { asked.clear(); known.clear(); movedTo.clear() }
    // Somebody may have asked already where the file is now.
    const there = whereNow(url) === url ? undefined : asked.get(whereNow(url))
    answer = (there ?? (async () => {
      // A few at a time.
      if (busy >= 4) await new Promise<void>((r) => waiting.push(r))
      busy++
      try { return await seen(url) } finally { busy--; waiting.shift()?.() }
    })()).then((g) => { known.set(url, g); return g })
    asked.set(url, answer)
  }
  return answer
}

/** A file that has another name or place now is the same picture: nobody has to load it once more to look at it. */
export function sameGround(from: string, to: string): void {
  if (!canLook(to) || from === to) return
  const ground = known.get(from)
  if (ground !== undefined) { known.set(to, ground); asked.set(to, Promise.resolve(ground)); return }
  // Nobody has looked yet, or somebody is doing so just now. A picture that stays on the page asks under the address it was
  // loaded from, where nothing is any more: the answer is found where the file is, and is the same for both.
  movedTo.delete(to)
  movedTo.set(from, to)
  const answer = asked.get(from)
  if (answer) asked.set(to, answer.then((g) => { known.set(to, g); return g }))
}

/** Whether the author has said how the picture mixes with the page. That is also how a single one is left out. */
export const saysHow = (style: string | undefined): boolean => /(?:^|[;\s])mix-blend-mode\s*:/i.test(style ?? '')

/** Marks the frame of a picture for content.css. */
export function printOn(frame: HTMLElement, ground: Ground | null): void {
  frame.classList.toggle('md-on-paper', !!ground)
  frame.classList.toggle('md-art', !!ground?.art)
  if (ground && ground.lift > 1) frame.style.setProperty('--lift', ground.lift.toFixed(3)); else frame.style.removeProperty('--lift')
}
