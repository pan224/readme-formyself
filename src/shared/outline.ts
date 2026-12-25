/** Headings of a Markdown text, read line by line: thousands of documents are looked through for them, for which the parser is too slow. */
import type { DocOutline } from './types'

/** What a heading is called in an address, as on GitHub. */
export const slug = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-')

/** An address as one reads it. */
export const readable = (address: string): string => { try { return decodeURIComponent(address) } catch { return address } }

/** GitHub makes a dash of every space, so a sign between two leaves two of them: `a--b`. */
const even = (s: string): string => slug(s).replace(/-+/g, '-')

/** The heading that an address leads to, the part of it after `#`: by its name here or elsewhere, or by its words. */
export function headingFor<T extends { id: string; text: string }>(headings: readonly T[], address: string): T | undefined {
  let want = address
  try { want = decodeURIComponent(address) } catch { /* a plain percent sign */ }
  want = want.toLowerCase()
  const like = even(want)
  return headings.find((x) => x.id === want) ?? headings.find((x) => x.text.toLowerCase() === want)
    ?? (like ? headings.find((x) => even(x.id) === like) ?? headings.find((x) => even(x.text) === like) : undefined)
}

/** The headings that something stands below, the outermost first. `index`: the last one before it. */
export function chaptersOf(headings: readonly { level: number; text: string }[], index: number): string[] {
  const out: string[] = []
  let level = 7
  for (let i = index; i >= 0 && level > 1; i--) if (headings[i].level < level) { level = headings[i].level; out.unshift(headings[i].text) }
  return out
}

/** A piece of a line as one reads it: links as their words, without most signs. */
export const words = (s: string): string => s.replace(/!?\[((?:[^[\]\\]|\\.)*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|~~|==|`|<[^>]*>/g, '').replace(/\\(?=[[\]()*_`])/g, '')

/** The lines of a text that are not in a fenced block, with their numbers. */
export function* outsideFences(text: string): Generator<[number, string]> {
  let fence = ''
  for (const [line, raw] of text.split(/\r?\n/).entries()) {
    const f = /^\s*(?:[>*+-]\s+|\d+[.)]\s+)*(`{3,}|~{3,})/.exec(raw)?.[1]
    if (fence) { if (f?.startsWith(fence) && !raw.replace(/^[\s>]*[`~]+/, '').trim()) fence = ''; continue }
    if (f) { fence = f; continue }
    yield [line, raw]
  }
}

export function outlineOf(text: string): Omit<DocOutline, 'path'> {
  const front = /^\uFEFF?---[ \t]*\r?\n(?:[^]*?\r?\n)??(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/.exec(text)?.[0] ?? ''
  const after = front ? front.split('\n').length : 0
  const headings: DocOutline['headings'] = []
  const seen = new Map<string, number>()
  const add = (level: number, raw: string, line: number) => {
    const said = words(raw).replace(/(?<!\\)\*(?=\S)([^*]*?\S)\*/g, '$1').trim()
    const base = slug(said)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    if (said) headings.push({ level, text: said, id: count ? `${base}-${count}` : base, line })
  }
  /** The line before, if a line of `=` or `-` below it would make it a heading. */
  let above: { raw: string; line: number } | null = null
  for (const [line, raw] of outsideFences(text)) {
    if (line < after) continue
    const h = /^(?: {0,3}>)* {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(raw)
    if (h) { add(h[1].length, h[2] ?? '', line); above = null; continue }
    const under = above?.line === line - 1 && /^ {0,3}(=+|-+)[ \t]*$/.exec(raw)?.[1]
    if (under) { add(under[0] === '=' ? 1 : 2, above!.raw, above!.line); above = null; continue }
    above = /^ {0,3}[^\s>|#]/.test(raw) && !/^ {0,3}(?:[*+-]|\d+[.)])(?:\s|$)/.test(raw) ? { raw, line } : null
  }
  const named = /^title:[ \t]*(["']?)(.+?)\1[ \t]*\r?$/im.exec(front)?.[2]
  return { title: named ?? headings[0]?.text ?? '', headings }
}
