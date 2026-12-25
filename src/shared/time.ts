/** Lengths of time as they are written for people. */
export const UNITS: [string, number][] = [['s', 1], ['ms', 1e-3], ['us', 1e-6], ['ns', 1e-9], ['ps', 1e-12], ['fs', 1e-15]]
/** Without the noise of the last places. */
export const clean = (v: number, places = 7): number => Number(v.toPrecision(places))
/** A length of time in the unit in which it is one or more. */
export function spell(seconds: number, places = 7): { value: number; unit: string } {
  if (!seconds) return { value: 0, unit: 'ns' }
  const [unit, size] = UNITS.find(([, u]) => Math.abs(seconds) >= u * 0.99999) ?? UNITS.at(-1)!
  return { value: clean(seconds / size, places), unit }
}

const SECONDS: Record<string, number> = { ...Object.fromEntries(UNITS), 'µs': 1e-6, 'μs': 1e-6 }
/** In seconds. A number alone is in `unit`. */
export function readTime(text: string, unit: string): number | null {
  const m = /^\s*(\d+\.?\d*|\.\d+)\s*([munpfµμ]?s)?\s*$/i.exec(text)
  return m && Number(m[1]) * SECONDS[(m[2] ?? unit).toLowerCase()]
}

/** How long a sample is in seconds: `100MHz`, `10 ns`, or a number, which is in MHz. Null if it is neither. */
export function readClock(text: string): number | null {
  const m = /^\s*(\d+\.?\d*|\.\d+)\s*(?:([kmg]?)(hz)?|([munpfµμ]?s))\s*$/i.exec(text)
  const value = Number(m?.[1])
  if (!m || !value) return null
  if (m[4]) return value * SECONDS[m[4].toLowerCase()]
  return 1 / (value * (m[2] ? { k: 1e3, m: 1e6, g: 1e9 }[m[2].toLowerCase()]! : m[3] ? 1 : 1e6))
}
