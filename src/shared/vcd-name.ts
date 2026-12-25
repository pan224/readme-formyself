/** A diagram that was made from what a simulator has written says so in its first line: `// image_md/tb.vcd，从 985 ns 起`. */
import { tr } from './i18n'

export const vcdRemark = (path: string, from: string): string => tr(`${path}，从 ${from} 起`, `${path}, from ${from}`)
/** The path in such a line, and where it stands in the code. */
export function vcdIn(code: string): { path: string; at: number } | null {
  const m = /^(\/\/ )([^\r\n]+?\.vcd)(?:，从 |, from )/i.exec(code)
  return m && { path: m[2], at: m[1].length }
}
