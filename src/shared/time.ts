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
