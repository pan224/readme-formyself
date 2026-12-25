/** A diagram that was made from what a simulator has written says so in its first line: `// image_md/tb.vcd，从 985 ns 起`. */
import { tr } from './i18n'

/** `from` is a time, or the number of a sample if nobody has said how often there is one. */
export const vcdRemark = (path: string, from: string | number, clock = ''): string =>
  (typeof from === 'number' ? tr(`${path}，从第 ${from} 个采样点起`, `${path}, from sample ${from}`) : tr(`${path}，从 ${from} 起`, `${path}, from ${from}`)) + (clock && tr(`，采样时钟 ${clock}`, `, sampled at ${clock}`))
/** The path in such a line, and where it stands in the code. */
export function vcdIn(code: string): { path: string; at: number } | null {
  const m = /^(\/\/ )([^\r\n]+?\.(?:vcd|ila))(?:，从|, from )/i.exec(code)
  return m && { path: m[2], at: m[1].length }
}
