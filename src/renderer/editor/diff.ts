/** What two sequences have in common, by the algorithm of Myers. */

/** More differences than this are not looked for one by one: then only the beginning and the end count as common. */
const MOST = 1500

/** Index pairs of the items that stay, in order. Items are the same if they are `===`. */
export function common<T>(a: readonly T[], b: readonly T[]): [number, number][] {
  const out: [number, number][] = []
  let from = 0
  while (from < a.length && from < b.length && a[from] === b[from]) { out.push([from, from]); from++ }
  let end = 0
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const n = a.length - from - end
  const m = b.length - from - end
  if (n && m) out.push(...between(a, b, from, n, m))
  for (let i = end; i > 0; i--) out.push([a.length - i, b.length - i])
  return out
}

function between<T>(a: readonly T[], b: readonly T[], from: number, n: number, m: number): [number, number][] {
  const max = Math.min(n + m, MOST)
  /** For each diagonal how far one gets, after 0, 1, 2, … differences. */
  const steps: Int32Array[] = []
  let v = new Int32Array(2 * max + 3)
  const mid = max + 1
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1
      while (x < n && x - k < m && a[from + x] === b[from + x - k]) x++
      v[mid + k] = x
      if (x >= n && x - k >= m) return back(steps, d, n, m, from)
    }
    steps.push(v.slice(mid - d - 1, mid + d + 2))
  }
  return []
}

function back(steps: Int32Array[], d: number, n: number, m: number, from: number): [number, number][] {
  const out: [number, number][] = []
  let x = n
  let y = m
  for (; d > 0; d--) {
    const v = steps[d - 1]
    /** The step before had the diagonals from -d to d. */
    const at = (k: number) => v[k + d]
    const k = x - y
    const before = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const px = at(before)
    const py = px - before
    while (x > px && y > py + (before > k ? 1 : 0) && x > px + (before < k ? 1 : 0)) out.push([from + --x, from + --y])
    x = px
    y = py
  }
  while (x > 0 && y > 0) out.push([from + --x, from + --y])
  return out.reverse()
}
