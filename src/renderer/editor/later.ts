/**
 * Formulas and code editors make up most of the elements of a page, and in a long document hardly any of them are in
 * view when it opens. While such a document is being built they are left empty; offscreen.ts completes every block just
 * before it is drawn for the first time.
 */
const MARK = 'md-later'
const fills = new WeakMap<Element, () => void>()
let building = false

/** Runs `build`; with `long`, what it hands to `later` waits. */
export function buildLong(long: boolean, build: () => void): void {
  building = long
  try { build() } finally { building = false }
}

/** Puts the content into `el` with `fill`: now, or before its block is drawn. */
export function later(el: Element, fill: () => void): void {
  if (!building) { el.classList.remove(MARK); fill(); return }
  fills.set(el, fill)
  el.classList.add(MARK)
}

/** Completes what waits in a block. False if nothing did. */
export function complete(block: Element): boolean {
  const waiting = [...(block.classList.contains(MARK) ? [block] : []), ...block.getElementsByClassName(MARK)]
  for (const el of waiting) { el.classList.remove(MARK); fills.get(el)?.() }
  return waiting.length > 0
}
