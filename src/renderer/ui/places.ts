/** Where the reader was in each document, so that it opens there again. Kept by the browser, on this computer only. */
import type { Place } from '../editor/editor'

const KEY = 'places'
const MAX = 300

function read(): Record<string, Place> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return all && typeof all === 'object' ? all : {}
  } catch { return {} }
}

export function placeOf(path: string): Place | null {
  const p = read()[path.toLowerCase()]
  return p && Number.isFinite(p.above) && p.caret >= 0 && p.block >= 0 ? p : null
}

/** `null` stands for the start of the document. The places used last are kept. */
export function keepPlaceOf(path: string, place: Place | null): void {
  const { [path.toLowerCase()]: _old, ...rest } = read()
  const all = Object.entries(rest)
  if (place) all.push([path.toLowerCase(), place])
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all.slice(-MAX))))
}

/** After a file or folder was renamed or moved. */
export function movePlaces(from: string, to: string): void {
  const [a, b] = [from.toLowerCase(), to.toLowerCase()]
  const all = Object.entries(read())
  if (!all.some(([path]) => path === a || path.startsWith(a + '\\'))) return
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all.filter(([path]) => path !== b).map(([path, place]) => [path === a || path.startsWith(a + '\\') ? b + path.slice(a.length) : path, place]))))
}

export const forgetPlaces = (): void => localStorage.removeItem(KEY)
